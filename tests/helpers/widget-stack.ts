import * as THREE from 'three';

const isMesh = (object: THREE.Object3D): object is THREE.Mesh =>
  Boolean((object as unknown as { isMesh?: boolean }).isMesh);

/** What a host does to a widget it draws as a spatial overlay: no depth test or depth write. */
export function drawAsOverlay(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (!isMesh(object)) return;
    if (object.userData.labelTextObject) object.renderOrder = Math.max(object.renderOrder, 1);
    const text = object.userData.labelTextObject;
    if (text) text.renderOrder = Math.max(text.renderOrder, 2);
    for (const material of Array.isArray(object.material)
      ? object.material
      : [object.material as THREE.Material]) {
      material.depthTest = false;
      material.depthWrite = false;
      material.transparent = true;
    }
  });
}

/**
 * The order three.js draws one group's transparent objects in: ascending renderOrder, then the
 * farthest bounding-sphere centre first, then scene order (`reversePainterSortStable`). Only the
 * visible meshes whose name `keep` accepts are listed.
 */
export function overlayDrawOrder(
  root: THREE.Object3D,
  camera: THREE.Camera,
  keep: (name: string) => boolean = () => true,
): string[] {
  const projScreen = new THREE.Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  const centre = new THREE.Vector3();
  const entries: { name: string; renderOrder: number; z: number; id: number }[] = [];
  root.traverse((object) => {
    if (!isMesh(object) || !keep(object.name)) return;
    if (!object.visible || !(object.material as THREE.Material).visible) return;
    if (object.geometry.boundingSphere === null) object.geometry.computeBoundingSphere();
    const bounding = object.geometry.boundingSphere;
    entries.push({
      name: object.name,
      renderOrder: object.renderOrder,
      z: bounding
        ? centre.copy(bounding.center).applyMatrix4(object.matrixWorld).applyMatrix4(projScreen).z
        : 0,
      id: object.id,
    });
  });
  return entries
    .sort((a, b) => a.renderOrder - b.renderOrder || b.z - a.z || a.id - b.id)
    .map((entry) => entry.name);
}

/**
 * Where a viewer's eye can be relative to `root`: on a sphere around it for every pitch and yaw
 * in the sweep, each aimed at the root, plus a grid of eyes that look straight ahead from beside
 * and above or below it. `root` must already be placed and updated.
 */
export function viewpoints(root: THREE.Object3D): THREE.PerspectiveCamera[] {
  const target = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
  const place = (position: THREE.Vector3, aim: THREE.Vector3): THREE.PerspectiveCamera => {
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
    camera.position.copy(position);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    return camera;
  };
  const cameras: THREE.PerspectiveCamera[] = [];
  const offset = new THREE.Vector3();
  for (const radius of [0.6, 1.5, 4]) {
    for (let pitch = -85; pitch <= 85; pitch += 5) {
      for (let yaw = -85; yaw <= 85; yaw += 5) {
        const a = THREE.MathUtils.degToRad(pitch);
        const b = THREE.MathUtils.degToRad(yaw);
        offset
          .set(
            radius * Math.cos(a) * Math.sin(b),
            radius * Math.sin(a),
            radius * Math.cos(a) * Math.cos(b),
          )
          .add(target);
        cameras.push(place(offset.clone(), target.clone()));
      }
    }
  }
  for (const dx of [-1.5, -0.75, 0, 0.75, 1.5])
    for (const dy of [-1.5, -0.75, -0.25, 0, 0.25, 0.75, 1.5]) {
      const position = new THREE.Vector3(dx, dy, 0);
      cameras.push(place(position, position.clone().setZ(-1)));
    }
  return cameras;
}
