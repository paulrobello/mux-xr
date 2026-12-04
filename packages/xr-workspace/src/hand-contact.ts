import * as THREE from 'three';
import { ON_TOP_LAYER } from './render-layers';

/** A sphere on the hand's skin, in world space, used to find a surface to grab. `radius` is in metres. */
export interface HandContactProbe {
  point: THREE.Vector3;
  radius: number;
}
/** The result of one `sample` call. The object is reused between calls, so read it before the next. */
export interface HandContactSample {
  /** The hand is within about 14 cm of the keyboard. The state exits at about 20 cm. */
  nearKeyboard: boolean;
  /** The key or raised panel button under the fingertip. Keyborb orbs are never reported. */
  hovered: THREE.Mesh | null;
  /** The key the fingertip pressed this frame. A press needs the fingertip to have withdrawn in front of the keyboard first. */
  pressed: THREE.Mesh | null;
  /** The key released this frame, after the fingertip withdrew. */
  released: THREE.Mesh | null;
}
/** Fingertip typing and contact grabbing for one hand. Make one per hand. */
export interface HandContact {
  /** A key press is currently held. */
  readonly pressed: boolean;
  /**
   * Per-frame fingertip update. `index` and `palm` are world-space positions, `keyboard` the
   * keyboard root (null clears state), and `enabled` false to suspend typing, for example while a
   * grip is held.
   */
  sample(
    index: THREE.Vector3,
    palm: THREE.Vector3,
    keyboard: THREE.Group | null,
    enabled: boolean,
  ): HandContactSample;
  /** Whether the hand is near `keyboard`, without changing press state. */
  near(index: THREE.Vector3, palm: THREE.Vector3, keyboard: THREE.Group | null): boolean;
  /** The first of `roots` whose surface a probe touches, so a grip can capture it. Null when none. */
  grip(probes: readonly HandContactProbe[], roots: readonly THREE.Group[]): THREE.Group | null;
  /** Clears press state. `preserveNear` keeps the near-keyboard flag. */
  reset(preserveNear?: boolean): void;
}

interface Surface {
  mesh: THREE.Mesh | null;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  signed: number;
}
const surface = (): Surface => ({
  mesh: null,
  point: new THREE.Vector3(),
  normal: new THREE.Vector3(),
  distance: Infinity,
  signed: Infinity,
});
const ENTER_NEAR = 0.14;
const EXIT_NEAR = 0.2;
const PRESS_DEPTH = 0.01;
const WITHDRAW = 0.035;
const PAD_RADIUS = 0.006;

function visible(object: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent)
    if (!node.visible || node.userData.focusHidden || node.userData.labelDisposed) return false;
  return true;
}

/** Creates the contact tracker for one hand. Its state is private to the returned object. */
export function createHandContact(): HandContact {
  const inverse = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const local = new THREE.Vector3();
  const closest = new THREE.Vector3();
  const world = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const triangle = new THREE.Triangle();
  const delta = new THREE.Vector3();
  const previous = new THREE.Vector3();
  const sweep = new THREE.Raycaster();
  sweep.layers.enable(ON_TOP_LAYER);
  const sweepHits: THREE.Intersection[] = [];
  const keyHit = surface();
  const bodyHit = surface();
  const palmHit = surface();
  const gripHit = surface();
  const keys: THREE.Mesh[] = [];
  const bodies: THREE.Mesh[] = [];
  const ids = new WeakMap<THREE.Mesh, string>();
  const result: HandContactSample = {
    nearKeyboard: false,
    hovered: null,
    pressed: null,
    released: null,
  };
  let cachedKeyboard: THREE.Group | null = null;
  const cachedChildren: THREE.Object3D[] = [];
  let bodiesAreKeys = false;
  let wasNear = false;
  let hasPrevious = false;
  let armed = false;
  let latched = false;
  let active: THREE.Mesh | null = null;
  let activeId: string | undefined;

  const prepare = (keyboard: THREE.Group | null): void => {
    if (cachedKeyboard !== keyboard || childrenChanged(keyboard)) collect(keyboard);
    if (!keyboard) return;
    // Contact reads only these direct children, so refreshing the keyboard's whole subtree (over
    // 160 nodes with the Keyborb) on every call is wasted; it ran several times a frame per hand.
    keyboard.updateWorldMatrix(true, false);
    for (const mesh of keys) mesh.updateWorldMatrix(false, false);
    if (!bodiesAreKeys) for (const mesh of bodies) mesh.updateWorldMatrix(false, false);
  };
  // Keyboards rebuild their keys under the same root, so the cache follows the child list too.
  const childrenChanged = (keyboard: THREE.Group | null): boolean => {
    if (!keyboard) return false;
    const children = keyboard.children;
    if (children.length !== cachedChildren.length) return true;
    for (let index = 0; index < children.length; index++)
      if (children[index] !== cachedChildren[index]) return true;
    return false;
  };
  // Panel buttons carry the app's typed action object; widget keys carry only the
  // inputAction string, so read the type the same way the app's actionOf does.
  const actionTypeOf = (mesh: THREE.Mesh): string | undefined => {
    const typed = (mesh.userData as { action?: { type?: unknown } }).action;
    if (typed && typeof typed.type === 'string') return typed.type;
    const mirrored = mesh.userData.inputAction;
    return typeof mirrored === 'string' ? mirrored : undefined;
  };
  const collect = (keyboard: THREE.Group | null): void => {
    cachedKeyboard = keyboard;
    keys.length = 0;
    bodies.length = 0;
    cachedChildren.length = 0;
    bodiesAreKeys = false;
    if (!keyboard) return;
    cachedChildren.push(...keyboard.children);
    for (const object of keyboard.children) {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) continue;
      if (mesh.name === 'input-backdrop') bodies.push(mesh);
      const action = actionTypeOf(mesh);
      // Keyborb orbs type by pinch only, so a fingertip can poke just the panel buttons.
      if (!action || action === 'noop' || action === 'grabInput' || mesh.userData.keyborb) continue;
      ids.set(mesh, `${keyboard.name}:${mesh.position.x.toFixed(4)}:${mesh.position.y.toFixed(4)}`);
      keys.push(mesh);
    }
    if (!bodies.length) {
      bodies.push(...keys);
      bodiesAreKeys = true;
    }
  };
  const checkMesh = (mesh: THREE.Mesh, point: THREE.Vector3, hit: Surface): void => {
    if (!visible(mesh)) return;
    const geometry = mesh.geometry as THREE.BufferGeometry & {
      isInstancedBufferGeometry?: boolean;
    };
    if (geometry.isInstancedBufferGeometry || mesh.parent?.userData.labelTextObject === mesh)
      return;
    const positions = geometry.getAttribute('position');
    if (!positions) return;
    if (Math.abs(mesh.matrixWorld.determinant()) < 1e-12) return;
    inverse.copy(mesh.matrixWorld).invert();
    local.copy(point).applyMatrix4(inverse);
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    geometry.boundingBox?.clampPoint(local, closest);
    world.copy(closest).applyMatrix4(mesh.matrixWorld);
    if (world.distanceTo(point) > hit.distance) return;
    normalMatrix.getNormalMatrix(mesh.matrixWorld);
    const indices = geometry.index;
    const count = indices?.count ?? positions.count;
    for (let offset = 0; offset + 2 < count; offset += 3) {
      triangle.a.fromBufferAttribute(positions, indices ? indices.getX(offset) : offset);
      triangle.b.fromBufferAttribute(positions, indices ? indices.getX(offset + 1) : offset + 1);
      triangle.c.fromBufferAttribute(positions, indices ? indices.getX(offset + 2) : offset + 2);
      triangle.closestPointToPoint(local, closest);
      world.copy(closest).applyMatrix4(mesh.matrixWorld);
      const distance = world.distanceTo(point);
      if (distance >= hit.distance) continue;
      triangle.getNormal(normal).applyNormalMatrix(normalMatrix);
      hit.mesh = mesh;
      hit.distance = distance;
      hit.point.copy(world);
      hit.normal.copy(normal);
      hit.signed = delta.copy(point).sub(world).dot(normal);
    }
  };
  const nearest = (
    meshes: readonly THREE.Mesh[],
    point: THREE.Vector3,
    hit: Surface,
    limit = EXIT_NEAR,
  ): void => {
    hit.mesh = null;
    hit.distance = limit;
    hit.signed = Infinity;
    for (const mesh of meshes) if (mesh.parent === cachedKeyboard) checkMesh(mesh, point, hit);
  };
  const near = (
    index: THREE.Vector3,
    palm: THREE.Vector3,
    keyboard: THREE.Group | null,
  ): boolean => {
    prepare(keyboard);
    if (!keyboard || !visible(keyboard)) return false;
    nearest(bodies, index, bodyHit);
    nearest(bodies, palm, palmHit);
    return Math.min(bodyHit.distance, palmHit.distance) < (wasNear ? EXIT_NEAR : ENTER_NEAR);
  };
  const reset = (preserveNear = false): void => {
    cachedKeyboard = null;
    keys.length = 0;
    bodies.length = 0;
    cachedChildren.length = 0;
    bodiesAreKeys = false;
    if (!preserveNear) wasNear = false;
    hasPrevious = false;
    armed = false;
    latched = false;
    active = null;
    activeId = undefined;
    result.nearKeyboard = wasNear;
    result.hovered = result.pressed = result.released = null;
  };
  const sample = (
    index: THREE.Vector3,
    palm: THREE.Vector3,
    keyboard: THREE.Group | null,
    enabled: boolean,
  ): HandContactSample => {
    result.pressed = result.released = result.hovered = null;
    result.nearKeyboard = near(index, palm, keyboard);
    wasNear = result.nearKeyboard;
    if (!wasNear) {
      result.released = active;
      active = null;
      activeId = undefined;
      armed = latched = false;
      previous.copy(index);
      hasPrevious = Boolean(keyboard);
      return result;
    }
    nearest(keys, index, keyHit);
    if (keyHit.mesh && keyHit.distance < 0.035) result.hovered = keyHit.mesh;
    if (!enabled) {
      result.released = active;
      active = null;
      activeId = undefined;
      armed = false;
      latched = true;
      previous.copy(index);
      hasPrevious = true;
      return result;
    }
    if (active) {
      const lateral = keyHit.distance ** 2 - keyHit.signed ** 2;
      if (
        !keyHit.mesh ||
        ids.get(keyHit.mesh) !== activeId ||
        keyHit.distance > 0.045 ||
        keyHit.signed > 0.024 ||
        lateral > 0.012 ** 2
      ) {
        result.released = active;
        active = null;
        activeId = undefined;
      } else active = keyHit.mesh;
    }
    if (bodyHit.mesh && bodyHit.signed >= WITHDRAW) {
      armed = true;
      latched = false;
    }
    if (
      !latched &&
      keyHit.mesh &&
      hasPrevious &&
      delta.copy(previous).sub(keyHit.point).dot(keyHit.normal) >= WITHDRAW
    )
      armed = true;
    if (!active && !latched && armed && hasPrevious) {
      const movement = delta.copy(index).sub(previous);
      const length = movement.length();
      let pressed: THREE.Mesh | null = null;
      if (
        keyHit.mesh &&
        keyHit.signed <= PRESS_DEPTH &&
        keyHit.signed >= -0.045 &&
        keyHit.distance ** 2 - keyHit.signed ** 2 <= PAD_RADIUS ** 2 &&
        movement.dot(keyHit.normal) < -0.0005
      )
        pressed = keyHit.mesh;
      if (length > 0.001) {
        world.copy(previous);
        if (keyHit.mesh) world.addScaledVector(keyHit.normal, -PRESS_DEPTH);
        else if (bodyHit.mesh) world.addScaledVector(bodyHit.normal, -PRESS_DEPTH);
        sweep.set(world, movement.divideScalar(length));
        sweep.far = length;
        sweepHits.length = 0;
        sweep.intersectObjects(keys, false, sweepHits);
        for (const hit of sweepHits) {
          if (!visible(hit.object) || !hit.face) continue;
          normalMatrix.getNormalMatrix(hit.object.matrixWorld);
          normal.copy(hit.face.normal).applyNormalMatrix(normalMatrix);
          if (normal.dot(movement) >= 0) continue;
          pressed = hit.object as THREE.Mesh;
          break;
        }
      }
      if (pressed) {
        active = pressed;
        activeId = ids.get(pressed);
        result.pressed = pressed;
        latched = true;
        armed = false;
      }
    }
    previous.copy(index);
    hasPrevious = true;
    return result;
  };
  return {
    get pressed() {
      return active !== null;
    },
    sample,
    near,
    reset,
    grip(probes, roots) {
      let owner: THREE.Group | null = null;
      let distance = Infinity;
      for (const root of roots) {
        if (!visible(root)) continue;
        root.updateWorldMatrix(true, true);
        for (const probe of probes) {
          gripHit.mesh = null;
          gripHit.distance = Math.min(probe.radius, distance);
          root.traverse((object) => {
            const mesh = object as THREE.Mesh;
            if (mesh.isMesh && !mesh.userData.excludeFromContactGrip)
              checkMesh(mesh, probe.point, gripHit);
          });
          if (gripHit.mesh && gripHit.distance < distance) {
            owner = root;
            distance = gripHit.distance;
          }
        }
      }
      return owner;
    },
  };
}
