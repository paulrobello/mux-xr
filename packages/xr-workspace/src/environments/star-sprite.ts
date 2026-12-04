import * as THREE from 'three';

export interface StarSpriteOptions {
  /** Texture edge in pixels. */
  size?: number;
  /** Falloff exponent of the `1 - d²` core; higher is tighter. */
  exponent?: number;
  /** Alpha multiplier before clamping to 1. */
  gain?: number;
}

/** The soft round star point the procedural skies share. */
export function createStarSpriteTexture({
  size = 32,
  exponent = 1.6,
  gain = 1,
}: StarSpriteOptions = {}): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const center = (size - 1) / 2;
  const radius = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x - center, y - center) / radius;
      const core = Math.max(0, 1 - distance * distance);
      const alpha = distance >= 0.94 ? 0 : Math.min(1, core ** exponent * gain);
      const offset = (y * size + x) * 4;
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
      data[offset + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
