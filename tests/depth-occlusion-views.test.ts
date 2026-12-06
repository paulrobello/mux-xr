import { createDepthOcclusion, type DepthOcclusion } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

const identity = { matrix: new THREE.Matrix4().toArray() } as unknown as XRRigidTransform;
const reference = {} as XRReferenceSpace;
const views = [{ eye: 'left' }, { eye: 'right' }] as unknown as XRView[];

function cpuInfo(
  values: number[],
  format: 'float32' | 'uint16',
  rawValueToMeters = 1,
  normDepthBufferFromNormView = identity,
): XRCPUDepthInformation {
  const data = format === 'float32' ? new Float32Array(values) : new Uint16Array(values);
  return {
    width: 2,
    height: 2,
    data: data.buffer,
    rawValueToMeters,
    normDepthBufferFromNormView,
  } as unknown as XRCPUDepthInformation;
}

function gpuBinding(texture: unknown): XRWebGLBinding {
  return {
    getDepthInformation: vi.fn((view: XRView) => ({
      width: 4,
      height: 4,
      texture,
      textureType: 'texture-array',
      imageIndex: view === views[0] ? 0 : 1,
      rawValueToMeters: 0.001,
      depthNear: 0.1,
      depthFar: 0.5,
      normDepthBufferFromNormView: identity,
    })),
  } as unknown as XRWebGLBinding;
}

function setup(options: Parameters<typeof createDepthOcclusion>[1] = {}) {
  const cameras = [new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()];
  cameras.forEach((camera, index) => {
    (camera as unknown as { index: number }).index = index;
  });
  const threeMesh = new THREE.Mesh();
  const renderer = {
    xr: {
      isPresenting: true,
      getCamera: () => ({ cameras }),
      getDepthSensingMesh: vi.fn(() => threeMesh),
    },
  } as unknown as THREE.WebGLRenderer;
  return { renderer, occlusion: createDepthOcclusion(renderer, options), cameras, threeMesh };
}

function frame(
  depth: (view: XRView) => XRCPUDepthInformation | null,
  session: Partial<XRSession> = {},
  poseViews: XRView[] | null = views,
): XRFrame {
  return {
    session: {
      enabledFeatures: ['depth-sensing'],
      depthUsage: 'cpu-optimized',
      depthDataFormat: 'float32',
      ...session,
    },
    getViewerPose: vi.fn(() => (poseViews ? { views: poseViews } : null)),
    getDepthInformation: vi.fn(depth),
  } as unknown as XRFrame;
}

/** A consumer shader with its own depth sampling. It is given the occlusion only: no binding, no frame reads. */
function createConsumerMaterial(occlusion: DepthOcclusion) {
  const uniforms = {
    consumerDepth: { value: null as THREE.Texture | null },
    consumerDepthArray: { value: null as THREE.Texture | null },
    consumerDepthLayer: { value: 0 },
    consumerDepthUv: { value: new THREE.Matrix4() },
  };
  const material = new THREE.MeshBasicMaterial();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = `uniform sampler2D consumerDepth;
      uniform highp sampler2DArray consumerDepthArray;
      uniform int consumerDepthLayer;
      uniform mat4 consumerDepthUv;
      void main() {
        vec2 consumerUv = (consumerDepthUv * vec4(0.5, 0.5, 0.0, 1.0)).xy;
        float consumerMetres = texture2D(consumerDepth, consumerUv).r
          + textureLod(consumerDepthArray, vec3(consumerUv, float(consumerDepthLayer)), 0.0).r;
        gl_FragColor = vec4(vec3(consumerMetres), 1.0);
      }`;
  };
  material.onBeforeRender = (_target, _scene, camera) => {
    const view = occlusion.views[(camera as unknown as { index: number }).index];
    const texture = view?.texture ?? null;
    uniforms.consumerDepth.value = view?.array ? null : texture;
    uniforms.consumerDepthArray.value = view?.array ? texture : null;
    uniforms.consumerDepthLayer.value = view?.layer ?? 0;
    uniforms.consumerDepthUv.value.copy(view?.uv ?? new THREE.Matrix4());
  };
  return { material, uniforms };
}

const compile = (material: THREE.Material, renderer: THREE.WebGLRenderer) => {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.basic.vertexShader,
    fragmentShader: THREE.ShaderLib.basic.fragmentShader,
  } as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, renderer);
  return shader;
};

describe('acquired depth views', () => {
  it('exposes CPU depth for one eye as decoded metres', () => {
    const flip = new THREE.Matrix4().makeScale(1, -1, 1).setPosition(0, 1, 0);
    const info = cpuInfo([1000, 2000, 3000, 4000], 'uint16', 0.001, {
      matrix: flip.toArray(),
    } as unknown as XRRigidTransform);
    const { occlusion } = setup();
    occlusion.update(
      frame((view) => (view === views[0] ? info : null), { depthDataFormat: 'unsigned-short' }),
      reference,
    );
    expect(occlusion.views).toHaveLength(2);
    const left = occlusion.views[0];
    expect(left.source).toBe('cpu');
    expect(left.texture).toBeInstanceOf(THREE.DataTexture);
    const texture = left.texture as THREE.DataTexture;
    expect(texture.format).toBe(THREE.RedFormat);
    expect(texture.image.data).toBe(left.meters);
    expect([...left.meters]).toEqual([1, 2, 3, 4]);
    expect(left.rawToMeters).toBe(1);
    expect(left.near).toBe(0);
    expect(left.far).toBe(0);
    expect(left.packed).toBe(false);
    expect(left.array).toBe(false);
    expect(left.layer).toBe(0);
    expect(left.width).toBe(2);
    expect(left.height).toBe(2);
    expect(left.uv.toArray()).toEqual(flip.toArray());
    expect(occlusion.views[1].source).toBe('none');
    expect(occlusion.views[1].texture).toBeNull();
    expect(occlusion.views[1].meters).toHaveLength(0);
  });

  it('exposes GPU depth for one eye with its array layer and depth range', () => {
    const texture = {} as WebGLTexture;
    const { occlusion } = setup({ binding: gpuBinding(texture) });
    occlusion.update(
      frame(() => null, { depthUsage: 'gpu-optimized', depthDataFormat: 'luminance-alpha' }),
      reference,
    );
    const right = occlusion.views[1];
    expect(right.source).toBe('gpu');
    expect(right.texture).toBeInstanceOf(THREE.ExternalTexture);
    expect((right.texture as THREE.ExternalTexture).sourceTexture).toBe(texture);
    expect(right.array).toBe(true);
    expect(right.layer).toBe(1);
    expect(occlusion.views[0].layer).toBe(0);
    expect(right.packed).toBe(true);
    expect(right.rawToMeters).toBe(0.001);
    expect(right.near).toBe(0.1);
    expect(right.far).toBe(0.5);
    expect(right.width).toBe(4);
    expect(right.height).toBe(4);
    expect(right.uv.toArray()).toEqual(identity.matrix);
    expect(right.meters).toHaveLength(0);
  });

  it('keeps the same view objects and stays valid until the next update', () => {
    const { occlusion } = setup();
    occlusion.update(
      frame(() => cpuInfo([1, 1, 1, 1], 'float32')),
      reference,
    );
    const exposed = occlusion.views;
    const left = exposed[0];
    occlusion.update(
      frame(() => cpuInfo([5, 6, 7, 8], 'float32')),
      reference,
    );
    expect(occlusion.views).toBe(exposed);
    expect(occlusion.views[0]).toBe(left);
    expect([...left.meters]).toEqual([5, 6, 7, 8]);
    occlusion.update(
      frame(() => null),
      reference,
    );
    expect(occlusion.views[0].source).toBe('none');
    expect(occlusion.views[0].texture).toBeNull();
    expect(occlusion.views[0].meters).toHaveLength(0);
    occlusion.update(
      frame(() => null, {}, [views[0]]),
      reference,
    );
    expect(occlusion.views).toHaveLength(1);
    occlusion.update(
      frame(() => null, {}, null),
      reference,
    );
    expect(occlusion.views).toHaveLength(0);
  });

  it('acquires depth and hides the depth mesh without any patched material', () => {
    const { occlusion, threeMesh } = setup();
    occlusion.update(
      frame(() => cpuInfo([1, 1, 1, 1], 'float32')),
      reference,
    );
    expect(occlusion.views[0].source).toBe('cpu');
    expect(threeMesh.visible).toBe(false);
  });

  it('changes the requested mode at runtime', () => {
    const info = cpuInfo([1, 1, 1, 1], 'float32');
    const { occlusion, threeMesh } = setup();
    occlusion.update(
      frame(() => info),
      reference,
    );
    occlusion.setMode('off');
    expect(
      occlusion.update(
        frame(() => info),
        reference,
      ),
    ).toBe('none');
    expect(occlusion.views).toHaveLength(0);
    expect(threeMesh.visible).toBe(true);
    occlusion.setMode('auto');
    expect(
      occlusion.update(
        frame(() => info),
        reference,
      ),
    ).toBe('cpu');
    expect(occlusion.views[0].source).toBe('cpu');
    occlusion.setMode('gpu');
    expect(
      occlusion.update(
        frame(() => info),
        reference,
      ),
    ).toBe('none');
  });

  it('keeps the CPU fallback for unsigned-short GPU depth', () => {
    const binding = gpuBinding({} as WebGLTexture);
    const info = cpuInfo([1000, 1000, 1000, 1000], 'uint16', 0.001);
    const { occlusion } = setup({ binding });
    const source = occlusion.update(
      frame(() => info, { depthUsage: undefined, depthDataFormat: 'unsigned-short' }),
      reference,
    );
    expect(source).toBe('cpu');
    expect(binding.getDepthInformation).not.toHaveBeenCalled();
    expect([...occlusion.views[0].meters]).toEqual([1, 1, 1, 1]);
  });
});

describe('consumer shader', () => {
  const render = (
    material: THREE.Material,
    renderer: THREE.WebGLRenderer,
    camera: THREE.Camera,
  ) => {
    const mesh = new THREE.Mesh();
    material.onBeforeRender(
      renderer,
      new THREE.Scene(),
      camera,
      mesh.geometry,
      mesh,
      new THREE.Group(),
    );
  };

  it('binds toolkit-acquired GPU depth from its own onBeforeCompile shader', () => {
    const texture = {} as WebGLTexture;
    const binding = gpuBinding(texture);
    const { occlusion, renderer, cameras } = setup({ binding });
    occlusion.update(
      frame(() => null, { depthUsage: 'gpu-optimized' }),
      reference,
    );
    const consumer = createConsumerMaterial(occlusion);
    const shader = compile(consumer.material, renderer);
    render(consumer.material, renderer, cameras[1]);
    expect(consumer.uniforms.consumerDepthArray.value).toBe(occlusion.views[1].texture);
    expect(consumer.uniforms.consumerDepth.value).toBeNull();
    expect(consumer.uniforms.consumerDepthLayer.value).toBe(1);
    expect(consumer.uniforms.consumerDepthUv.value.toArray()).toEqual(identity.matrix);
    expect(shader.fragmentShader).toContain(
      'textureLod(consumerDepthArray, vec3(consumerUv, float(consumerDepthLayer)), 0.0).r',
    );
    // Every depth read came from the toolkit's update.
    expect(binding.getDepthInformation).toHaveBeenCalledTimes(2);
  });

  it('binds toolkit-acquired CPU depth from its own onBeforeCompile shader', () => {
    const shared = frame(() => cpuInfo([2, 2, 2, 2], 'float32'));
    const { occlusion, renderer, cameras } = setup();
    occlusion.update(shared, reference);
    const consumer = createConsumerMaterial(occlusion);
    const shader = compile(consumer.material, renderer);
    render(consumer.material, renderer, cameras[0]);
    const bound = consumer.uniforms.consumerDepth.value as THREE.DataTexture;
    expect(bound).toBe(occlusion.views[0].texture);
    expect([...(bound.image.data as Float32Array)]).toEqual([2, 2, 2, 2]);
    expect(consumer.uniforms.consumerDepthArray.value).toBeNull();
    expect(shader.fragmentShader).toContain('texture2D(consumerDepth, consumerUv).r');
    // Every depth read came from the toolkit's update.
    expect(shared.getDepthInformation).toHaveBeenCalledTimes(2);
  });
});
