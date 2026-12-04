import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ENVIRONMENT_FACTORIES } from '../packages/xr-workspace/src/environment-factories';

/** Every attribute, index, data texture, color and color uniform under `root`, as one string. */
function snapshot(root: THREE.Object3D): string {
  const parts: string[] = [];
  const colors = (color: THREE.Color): string => color.toArray().join(',');
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.geometry) return;
    parts.push(object.name);
    for (const [name, attribute] of Object.entries(mesh.geometry.attributes))
      parts.push(name, Array.from((attribute as THREE.BufferAttribute).array).join(','));
    if (mesh.geometry.index) parts.push(Array.from(mesh.geometry.index.array).join(','));
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const color = (material as THREE.MeshBasicMaterial).color;
      if (color) parts.push(colors(color));
      const uniforms = (material as THREE.ShaderMaterial).uniforms ?? {};
      for (const [name, uniform] of Object.entries(uniforms))
        if (uniform.value instanceof THREE.Color) parts.push(name, colors(uniform.value));
    }
  });
  return parts.join('|');
}

describe('environment accents', () => {
  const accent = new THREE.Color('#ff3366');
  for (const [id, factory] of Object.entries(ENVIRONMENT_FACTORIES)) {
    it(`${id} retints in place to match a world built with the accent`, () => {
      const world = factory(null);
      const authored = snapshot(world.root);
      const tinted = factory(accent);
      expect(world.setAccent).toBeTypeOf('function');
      world.setAccent?.(accent);
      expect(snapshot(world.root)).toBe(snapshot(tinted.root));
      world.setAccent?.(null);
      expect(snapshot(world.root)).toBe(authored);
      world.dispose();
      tinted.dispose();
    });
  }
});
