import * as THREE from 'three';
import type { WristCapFit } from './standard-hand';

// Both generic-hand meshes use the same UV islands. The glove follows the original joint weights.
export function gloveTexture(): THREE.Texture {
  const map = new THREE.TextureLoader().load(new URL('./yellow-gloves.svg', import.meta.url).href);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 4;
  return map;
}

export function gloveCuff(fit: WristCapFit): THREE.Mesh {
  const dark = 0x222b34;
  const yellow = 0xffbe16;
  // Axial distance in millimetres along the fitted wrist normal.
  const profile = [
    [0.92, -17, dark],
    [1.05, -17, dark],
    [1.11, -14, yellow],
    [1.11, -11, yellow],
    [1.12, -10, dark],
    [1.13, -6, dark],
    [1.14, -5, 0xffecad],
    [1.14, -2, 0xffecad],
    [1.13, -1, dark],
    [1.13, 6, dark],
    [1.1, 8, yellow],
    [1.08, 10, yellow],
    [0.93, 10, dark],
    [0.89, 7, dark],
    [0.92, -17, dark],
  ] as const;
  const geometry = new THREE.LatheGeometry(
    profile.map(([radius, z]) => new THREE.Vector2(radius, z / 1000)),
    32,
  ).rotateX(Math.PI / 2);
  const colors = new THREE.BufferAttribute(
    new Float32Array(geometry.attributes.position.count * 3),
    3,
  );
  const color = new THREE.Color();
  for (let i = 0; i < colors.count; i++) {
    color.setHex(profile[i % profile.length][2]);
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  geometry.setAttribute('color', colors);
  const cuff = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.79 }),
  );
  cuff.name = 'work-glove-cuff';
  cuff.position.copy(fit.position);
  cuff.quaternion.copy(fit.quaternion);
  cuff.scale.set(fit.scale.x, fit.scale.y, 1);
  cuff.raycast = () => undefined;
  return cuff;
}
