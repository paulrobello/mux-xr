import * as THREE from 'three';

/**
 * Disposes every geometry, material and texture under `root`, including textures held in
 * ShaderMaterial uniforms, plus `extraTextures`. Each resource is disposed once however many
 * objects share it. The caller detaches `root`.
 */
export function disposeObjectTree(
  root: THREE.Object3D,
  extraTextures: Iterable<THREE.Texture> = [],
): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>(extraTextures);
  const instanced: THREE.InstancedMesh[] = [];
  root.traverse((object) => {
    if (
      !(object instanceof THREE.Mesh) &&
      !(object instanceof THREE.Line) &&
      !(object instanceof THREE.Points)
    )
      return;
    if (object instanceof THREE.InstancedMesh) instanced.push(object);
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material])
      materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material))
      if (value instanceof THREE.Texture) textures.add(value);
    if (material instanceof THREE.ShaderMaterial)
      for (const uniform of Object.values(material.uniforms))
        if (uniform.value instanceof THREE.Texture) textures.add(uniform.value);
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const mesh of instanced) mesh.dispose();
}
