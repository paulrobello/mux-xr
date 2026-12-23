import * as THREE from 'three';

const VISIBLE_AT = 0.001;

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform float opacity;
uniform float outerSide;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  // The inner half stays clear in stereo. The temple side and top/bottom fade remain shaded.
  if (outerSide != 0.0) p.x = max(0.0, p.x * outerSide);
  float edge = smoothstep(0.48, 0.9, length(p));
  float shade = edge * opacity;
  if (shade < 0.003) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, shade);
}`;

export interface ComfortVignette {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly opacity: number;
  setOpacity(value: number): void;
  update(dtSeconds: number, moving: boolean): void;
  reset(): void;
  dispose(): void;
}

export function createComfortVignette(scene: THREE.Scene): ComfortVignette {
  const opacity = new THREE.Uniform(0);
  const outerSide = new THREE.Uniform(0);
  const material = new THREE.ShaderMaterial({
    uniforms: { opacity, outerSide },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.name = 'XR Workspace · comfort vignette';
  mesh.frustumCulled = false;
  mesh.renderOrder = 10_000;
  mesh.visible = false;
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const eyes = renderer.xr.isPresenting ? renderer.xr.getCamera().cameras : undefined;
    outerSide.value =
      eyes?.length === 2 ? (camera === eyes[0] ? -1 : camera === eyes[1] ? 1 : 0) : 0;
    material.uniformsNeedUpdate = true;
  };
  scene.add(mesh);

  const setOpacity = (next: number): void => {
    opacity.value = Math.max(0, Math.min(1, next));
    mesh.visible = opacity.value > VISIBLE_AT;
    if (!mesh.visible) opacity.value = 0;
  };

  return {
    mesh,
    get opacity(): number {
      return opacity.value;
    },
    setOpacity,
    update(dtSeconds: number, moving: boolean): void {
      const target = moving ? 0.78 : 0;
      setOpacity(
        THREE.MathUtils.damp(opacity.value, target, moving ? 12 : 16, Math.min(dtSeconds, 0.1)),
      );
    },
    reset(): void {
      setOpacity(0);
    },
    dispose(): void {
      scene.remove(mesh);
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
