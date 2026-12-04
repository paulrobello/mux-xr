import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A deterministic LCG in [0, 1); each world seeds its own so its layout never drifts. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

/** GLSL argument order, unlike `THREE.MathUtils.smoothstep(x, min, max)`; reversed edges invert. */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Bakes `base` scaled by `shade` into a non-indexed copy's vertex colors and drops its UVs. The
 * input is consumed: an indexed geometry is disposed in favour of the returned copy.
 */
export function bakeShade(
  geometry: THREE.BufferGeometry,
  base: THREE.Color,
  shade: (normal: THREE.Vector3, position: THREE.Vector3) => number,
): THREE.BufferGeometry {
  const prepared = geometry.index ? geometry.toNonIndexed() : geometry;
  if (prepared !== geometry) geometry.dispose();
  prepared.deleteAttribute('uv');
  const position = prepared.getAttribute('position');
  const normal = prepared.getAttribute('normal');
  const colors = new Float32Array(position.count * 3);
  const n = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    n.fromBufferAttribute(normal, index);
    p.fromBufferAttribute(position, index);
    const value = shade(n, p);
    colors[index * 3] = base.r * value;
    colors[index * 3 + 1] = base.g * value;
    colors[index * 3 + 2] = base.b * value;
  }
  prepared.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return prepared;
}

/** Merges `parts` into one geometry and disposes them; `name` labels a merge failure. */
export function mergeOwned(parts: THREE.BufferGeometry[], name: string): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error(`Unable to merge ${name}`);
  merged.computeBoundingSphere();
  return merged;
}
