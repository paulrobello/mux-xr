import { createComfortVignette } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

describe('comfort vignette', () => {
  it('fades in while moving and returns hidden at rest', () => {
    const scene = new THREE.Scene();
    const vignette = createComfortVignette(scene);
    expect(vignette.opacity).toBe(0);
    expect(vignette.mesh.visible).toBe(false);
    vignette.update(1 / 60, true);
    expect(vignette.opacity).toBeGreaterThan(0);
    expect(vignette.mesh.visible).toBe(true);
    vignette.update(1, false);
    expect(vignette.opacity).toBeGreaterThan(0);
    vignette.reset();
    expect(vignette.opacity).toBe(0);
    expect(vignette.mesh.visible).toBe(false);
    vignette.dispose();
  });

  it('selects the outer temple side per stereo eye on every draw', () => {
    const scene = new THREE.Scene();
    const vignette = createComfortVignette(scene);
    const left = new THREE.PerspectiveCamera();
    const right = new THREE.PerspectiveCamera();
    const xrCamera = { cameras: [left, right] };
    const renderer = {
      xr: { isPresenting: true, getCamera: () => xrCamera },
    } as unknown as THREE.WebGLRenderer;
    const material = vignette.mesh.material;
    const group = new THREE.Group();
    const draw = (eye: THREE.Camera): number => {
      material.uniformsNeedUpdate = false;
      vignette.mesh.onBeforeRender(renderer, scene, eye, vignette.mesh.geometry, material, group);
      expect(material.uniformsNeedUpdate).toBe(true);
      return material.uniforms.outerSide.value;
    };
    expect(draw(right)).toBe(1);
    expect(draw(left)).toBe(-1);
    expect(draw(right)).toBe(1);
    expect(draw(new THREE.PerspectiveCamera())).toBe(0);
    xrCamera.cameras = [left];
    expect(draw(left)).toBe(0);
    vignette.reset();
    vignette.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('accepts an external motion curve and hides the mesh at zero', () => {
    const vignette = createComfortVignette(new THREE.Scene());
    vignette.setOpacity(0.5);
    expect(vignette.opacity).toBe(0.5);
    expect(vignette.mesh.visible).toBe(true);
    vignette.setOpacity(2);
    expect(vignette.opacity).toBe(1);
    vignette.setOpacity(-1);
    expect(vignette.mesh.visible).toBe(false);
    vignette.dispose();
  });
});
