import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PortalOcclusion } from '../packages/xr-workspace/src/portal-occlusion';

type CompileShader = Parameters<THREE.Material['onBeforeCompile']>[0];

function compile(material: THREE.Material, vertexShader: string): CompileShader {
  const shader = {
    vertexShader,
    fragmentShader: 'void main() {\n  gl_FragColor = vec4(1.0);\n}',
    uniforms: {},
  } as unknown as CompileShader;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

describe('portal occlusion', () => {
  it('ignores a mouth whose ancestor is hidden', () => {
    const occlusion = new PortalOcclusion();
    const parent = new THREE.Group();
    const mouth = new THREE.Object3D();
    parent.add(mouth);
    const material = occlusion.material(new THREE.MeshBasicMaterial());
    const shader = compile(material, 'void main() {\n#include <project_vertex>\n}');
    const count = shader.uniforms.occlusionDiskCount as { value: number };
    occlusion.update([{ mouth, radius: 1 }]);
    expect(count.value).toBe(1);
    parent.visible = false;
    occlusion.update([{ mouth, radius: 1 }]);
    expect(count.value).toBe(0);
  });

  it('builds fresh variants after dispose instead of returning released ones', () => {
    const occlusion = new PortalOcclusion();
    const original = new THREE.MeshBasicMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), original);
    occlusion.mask(mesh);
    const first = mesh.material;
    occlusion.dispose();
    expect(occlusion.material(original)).not.toBe(first);
    occlusion.mask(mesh);
    const second = mesh.material;
    expect(second).not.toBe(first);
    const shader = compile(second, 'void main() {\n#include <project_vertex>\n}');
    expect(shader.vertexShader.match(/#define USE_PORTAL_OCCLUSION/g)).toHaveLength(1);
  });

  it('writes the world position through project_vertex or a shader-owned hook', () => {
    const occlusion = new PortalOcclusion();
    const builtIn = compile(
      occlusion.material(new THREE.MeshBasicMaterial()),
      'void main() {\n#include <project_vertex>\n}',
    );
    expect(builtIn.vertexShader).toContain('portalOcclusionWorldPosition = cameraPosition');
    const hooked = compile(
      occlusion.material(new THREE.ShaderMaterial()),
      'varying vec3 portalOcclusionWorldPosition;\nvoid main() {\n#ifdef USE_PORTAL_OCCLUSION\nportalOcclusionWorldPosition = vec3(0.0);\n#endif\n}',
    );
    expect(hooked.vertexShader.match(/varying vec3 portalOcclusionWorldPosition/g)).toHaveLength(1);
    expect(hooked.fragmentShader).toContain('discard');
  });

  it('leaves a custom shader that never writes the world position unoccluded', () => {
    const occlusion = new PortalOcclusion();
    const source = 'void main() {\n  gl_Position = vec4(0.0);\n}';
    const shader = compile(occlusion.material(new THREE.ShaderMaterial()), source);
    expect(shader.vertexShader).toBe(source);
    expect(shader.fragmentShader).not.toContain('discard');
  });
});
