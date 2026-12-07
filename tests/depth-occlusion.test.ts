import {
  createDepthOcclusion,
  PortalOcclusion,
  patchDepthOcclusionShader,
} from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

const identity = { matrix: new THREE.Matrix4().toArray() } as unknown as XRRigidTransform;

function cpuInfo(
  values: number[],
  width: number,
  height: number,
  format: 'float32' | 'uint16',
  rawValueToMeters = 1,
) {
  const data = format === 'float32' ? new Float32Array(values) : new Uint16Array(values);
  return {
    width,
    height,
    data: data.buffer,
    rawValueToMeters,
    normDepthBufferFromNormView: identity,
  } as unknown as XRCPUDepthInformation;
}

function setup(options: Parameters<typeof createDepthOcclusion>[1] = {}) {
  const cameras = [new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()];
  const threeMesh = new THREE.Mesh();
  const renderer = {
    xr: {
      isPresenting: true,
      getCamera: () => ({ cameras }),
      getDepthSensingMesh: vi.fn(() => threeMesh),
      getBinding: vi.fn(() => {
        throw new ReferenceError('XRWebGLBinding is not defined');
      }),
    },
  } as unknown as THREE.WebGLRenderer;
  const occlusion = createDepthOcclusion(renderer, options);
  return { renderer, occlusion, cameras, threeMesh };
}

const views = [{ eye: 'left' }, { eye: 'right' }] as unknown as XRView[];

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

const reference = {} as XRReferenceSpace;

function compiled(material: THREE.Material, renderer: THREE.WebGLRenderer) {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.basic.vertexShader,
    fragmentShader: THREE.ShaderLib.basic.fragmentShader,
  } as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, renderer);
  return shader;
}

/** A 2x2 depth image followed by unrelated data in the same buffer. */
function paddedCpuInfo(
  values: number[],
  tail: number[],
  format: 'float32' | 'uint16',
): XRCPUDepthInformation {
  const data =
    format === 'float32'
      ? new Float32Array(values.length + tail.length)
      : new Uint16Array(values.length + tail.length);
  data.set(values);
  data.set(tail, values.length);
  return {
    width: 2,
    height: 2,
    data: data.buffer,
    rawValueToMeters: 1,
    normDepthBufferFromNormView: identity,
  } as unknown as XRCPUDepthInformation;
}

/**
 * Byte sizes of the Float32Array and Uint16Array values built while `run` executes over a
 * buffer of their own. A view over one of `foreign` is not an allocation.
 */
function typedArraysBuiltDuring(run: () => unknown, foreign: ArrayBuffer[]): number[] {
  const sizes: number[] = [];
  const globals = globalThis as unknown as Record<string, unknown>;
  const swapped = [Float32Array, Uint16Array].map((Real) => {
    const proxy = new Proxy(Real, {
      construct(target, args, newTarget) {
        const built = Reflect.construct(target, args, newTarget) as ArrayBufferView;
        if (!foreign.includes(built.buffer as ArrayBuffer)) sizes.push(built.byteLength);
        return built;
      },
    });
    return { name: Real.name, Real, proxy };
  });
  try {
    for (const { name, proxy } of swapped) globals[name] = proxy;
    run();
  } finally {
    for (const { name, Real } of swapped) globals[name] = Real;
  }
  return sizes;
}

describe('CPU depth', () => {
  it('reads float32 depth per view with a top-left origin', () => {
    const { occlusion } = setup();
    const left = cpuInfo([1, 2, 3, 4], 2, 2, 'float32');
    const right = cpuInfo([5, 6, 7, 8], 2, 2, 'float32');
    expect(
      occlusion.update(
        frame((view) => (view === views[0] ? left : right)),
        reference,
      ),
    ).toBe('cpu');
    expect(occlusion.mode).toBe('cpu');
    expect(occlusion.depthAt(0, 0.1, 0.1)).toBe(1);
    expect(occlusion.depthAt(0, 0.9, 0.1)).toBe(2);
    expect(occlusion.depthAt(0, 0.1, 0.9)).toBe(3);
    expect(occlusion.depthAt(1, 0.9, 0.9)).toBe(8);
    expect(occlusion.depthAt(0, 1.5, 0.5)).toBeNull();
    expect(occlusion.depthAt(3, 0.5, 0.5)).toBeNull();
  });

  it('reads only the image from a buffer that holds more than the depth image', () => {
    const float = setup().occlusion;
    const left = paddedCpuInfo([1, 2, 3, 4], [90, 91, 92, 93], 'float32');
    const right = paddedCpuInfo([5, 6, 7, 8], [94, 95, 96, 97], 'float32');
    expect(
      float.update(
        frame((view) => (view === views[0] ? left : right)),
        reference,
      ),
    ).toBe('cpu');
    expect(Array.from(float.views[0].meters)).toEqual([1, 2, 3, 4]);
    expect(Array.from(float.views[1].meters)).toEqual([5, 6, 7, 8]);

    const short = setup().occlusion;
    const values = paddedCpuInfo([1000, 2000, 3000, 0], [94, 95, 96, 97], 'uint16');
    expect(
      short.update(
        frame(() => values, { depthDataFormat: 'luminance-alpha' }),
        reference,
      ),
    ).toBe('cpu');
    expect(Array.from(short.views[1].meters)).toEqual([1000, 2000, 3000, 0]);
  });

  it('treats a buffer smaller than the depth image as missing depth', () => {
    const { occlusion } = setup();
    const float = cpuInfo([1, 2, 3], 2, 2, 'float32');
    expect(() =>
      occlusion.update(
        frame(() => float),
        reference,
      ),
    ).not.toThrow();
    const odd = {
      width: 2,
      height: 2,
      data: new ArrayBuffer(7),
      rawValueToMeters: 1,
      normDepthBufferFromNormView: identity,
    } as unknown as XRCPUDepthInformation;
    expect(
      occlusion.update(
        frame(() => odd, { depthDataFormat: 'luminance-alpha' }),
        reference,
      ),
    ).toBe('none');
    expect(occlusion.views.map((view) => view.source)).toEqual(['none', 'none']);
  });

  it('allocates nothing the size of the depth image on a stereo CPU-depth update', () => {
    const { occlusion } = setup();
    const width = 160;
    const height = 160;
    const infos = views.map((view) =>
      cpuInfo(
        new Array<number>(width * height).fill(views.indexOf(view) + 1),
        width,
        height,
        'uint16',
      ),
    );
    const update = () =>
      occlusion.update(
        frame((view) => (view === views[0] ? infos[0] : infos[1]), {
          depthDataFormat: 'luminance-alpha',
        }),
        reference,
      );
    // The first update sizes the metres buffers the later ones reuse.
    expect(update()).toBe('cpu');
    const allocated = typedArraysBuiltDuring(
      update,
      infos.map((info) => info.data),
    );
    expect(allocated.filter((bytes) => bytes >= width * height * 2)).toEqual([]);
  });

  it('scales 16-bit depth by rawValueToMeters and applies normDepthBufferFromNormView', () => {
    const { occlusion } = setup();
    const flip = new THREE.Matrix4().makeScale(1, -1, 1).setPosition(0, 1, 0);
    const info = {
      ...cpuInfo([1000, 2000, 3000, 0], 2, 2, 'uint16', 0.001),
      normDepthBufferFromNormView: { matrix: flip.toArray() },
    } as unknown as XRCPUDepthInformation;
    occlusion.update(
      frame(() => info, { depthDataFormat: 'luminance-alpha' }),
      reference,
    );
    expect(occlusion.depthAt(0, 0.1, 0.9)).toBeCloseTo(1);
    expect(occlusion.depthAt(0, 0.1, 0.1)).toBeCloseTo(3);
    expect(occlusion.depthAt(0, 0.9, 0.1)).toBeNull();
  });

  it('clears a view whose depth goes missing instead of keeping stale data', () => {
    const { occlusion } = setup();
    const info = cpuInfo([1, 1, 1, 1], 2, 2, 'float32');
    occlusion.update(
      frame(() => info),
      reference,
    );
    expect(occlusion.depthAt(1, 0.5, 0.5)).toBe(1);
    expect(
      occlusion.update(
        frame((view) => (view === views[0] ? info : null)),
        reference,
      ),
    ).toBe('cpu');
    expect(occlusion.depthAt(0, 0.5, 0.5)).toBe(1);
    expect(occlusion.depthAt(1, 0.5, 0.5)).toBeNull();
    expect(
      occlusion.update(
        frame(() => info, {}, [views[0]]),
        reference,
      ),
    ).toBe('cpu');
    expect(occlusion.depthAt(1, 0.5, 0.5)).toBeNull();
    expect(
      occlusion.update(
        frame(() => info, {}, null),
        reference,
      ),
    ).toBe('none');
    expect(occlusion.depthAt(0, 0.5, 0.5)).toBeNull();
  });

  it('treats throwing depth reads as missing', () => {
    const { occlusion } = setup();
    const result = occlusion.update(
      frame(() => {
        throw new DOMException('not active', 'InvalidStateError');
      }),
      reference,
    );
    expect(result).toBe('none');
  });

  it('respects the requested mode and the enabled features', () => {
    const info = cpuInfo([1, 1, 1, 1], 2, 2, 'float32');
    expect(
      setup({ mode: 'off' }).occlusion.update(
        frame(() => info),
        reference,
      ),
    ).toBe('none');
    expect(
      setup({ mode: 'gpu' }).occlusion.update(
        frame(() => info),
        reference,
      ),
    ).toBe('none');
    expect(
      setup().occlusion.update(
        frame(() => info, { enabledFeatures: ['local'] }),
        reference,
      ),
    ).toBe('none');
    const gpuSession = frame(() => info, { depthUsage: 'gpu-optimized' });
    expect(setup().occlusion.update(gpuSession, reference)).toBe('none');
    expect(gpuSession.getDepthInformation).not.toHaveBeenCalled();
  });
});

describe('GPU depth', () => {
  it('binds the per-eye texture array layer and depth range through onBeforeRender', () => {
    const texture = {} as WebGLTexture;
    const binding = {
      getDepthInformation: vi.fn((view: XRView) => ({
        width: 4,
        height: 4,
        texture,
        textureType: 'texture-array',
        imageIndex: view === views[0] ? 0 : 1,
        rawValueToMeters: 1,
        depthNear: 0.1,
        depthFar: Infinity,
        normDepthBufferFromNormView: identity,
      })),
    } as unknown as XRWebGLBinding;
    const { occlusion, renderer, cameras } = setup({ binding });
    expect(
      occlusion.update(
        frame(() => null, { depthUsage: 'gpu-optimized' }),
        reference,
      ),
    ).toBe('gpu');
    expect(occlusion.depthAt(0, 0.5, 0.5)).toBeNull();
    const material = occlusion.material(new THREE.MeshBasicMaterial({ transparent: true }));
    const shader = compiled(material, renderer);
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh();
    material.onBeforeRender(renderer, scene, cameras[1], mesh.geometry, mesh, new THREE.Group());
    expect(shader.uniforms.depthOcclusionSource.value).toBe(2);
    expect(shader.uniforms.depthOcclusionLayer.value).toBe(1);
    expect((shader.uniforms.depthOcclusionArray.value as THREE.ExternalTexture).sourceTexture).toBe(
      texture,
    );
    expect(shader.uniforms.depthOcclusionNearFar.value.toArray()).toEqual([0.1, 0]);
    expect(shader.uniforms.depthOcclusionBlend.value).toBe(true);
    material.onBeforeRender(
      renderer,
      scene,
      new THREE.PerspectiveCamera(),
      mesh.geometry,
      mesh,
      new THREE.Group(),
    );
    expect(shader.uniforms.depthOcclusionSource.value).toBe(0);
  });

  it('falls back to CPU depth when the binding is unavailable', () => {
    const { occlusion, renderer } = setup();
    const info = cpuInfo([2, 2, 2, 2], 2, 2, 'float32');
    const shared = frame(() => info, { depthUsage: undefined });
    expect(occlusion.update(shared, reference)).toBe('cpu');
    expect(renderer.xr.getBinding).toHaveBeenCalledTimes(1);
    occlusion.update(shared, reference);
    expect(renderer.xr.getBinding).toHaveBeenCalledTimes(1);
  });

  it("hides three's depth mesh unless asked to keep it, and restores it on dispose", () => {
    const info = cpuInfo([1, 1, 1, 1], 2, 2, 'float32');
    const hidden = setup();
    hidden.occlusion.update(
      frame(() => info),
      reference,
    );
    expect(hidden.threeMesh.visible).toBe(false);
    hidden.occlusion.dispose();
    expect(hidden.threeMesh.visible).toBe(true);
    const idle = setup({ mode: 'off' });
    idle.threeMesh.visible = true;
    idle.occlusion.update(
      frame(() => info),
      reference,
    );
    expect(idle.threeMesh.visible).toBe(true);
    const lost = setup();
    lost.occlusion.update(
      frame(() => info),
      reference,
    );
    expect(lost.threeMesh.visible).toBe(false);
    lost.occlusion.update(
      frame(() => null),
      reference,
    );
    expect(lost.threeMesh.visible).toBe(true);
    const kept = setup({ keepThreeDepthMesh: true });
    kept.occlusion.update(
      frame(() => info),
      reference,
    );
    expect(kept.threeMesh.visible).toBe(true);
  });
});

describe('material patch', () => {
  it('caches one clone per original and disposes owned clones', () => {
    const { occlusion } = setup();
    const original = new THREE.MeshStandardMaterial();
    const copy = occlusion.material(original);
    expect(copy).not.toBe(original);
    expect(copy).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(occlusion.material(original)).toBe(copy);
    expect(occlusion.material(copy)).toBe(copy);
    expect(copy.customProgramCacheKey()).toContain('depth-occlusion');
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [original, new THREE.MeshBasicMaterial()]);
    root.add(mesh, new THREE.Line(new THREE.BufferGeometry(), original));
    occlusion.mask(root);
    expect((mesh.material as THREE.Material[])[0]).toBe(copy);
    expect((root.children[1] as THREE.Line).material).toBe(copy);
    const dispose = vi.spyOn(copy, 'dispose');
    const originalDispose = vi.spyOn(original, 'dispose');
    occlusion.dispose();
    expect(dispose).toHaveBeenCalled();
    expect(originalDispose).not.toHaveBeenCalled();
  });

  it('chains the original compile and render hooks', () => {
    const { occlusion, renderer, cameras } = setup();
    const original = new THREE.MeshBasicMaterial();
    original.onBeforeCompile = vi.fn();
    original.onBeforeRender = vi.fn();
    const copy = occlusion.material(original);
    compiled(copy, renderer);
    const mesh = new THREE.Mesh();
    copy.onBeforeRender(
      renderer,
      new THREE.Scene(),
      cameras[0],
      mesh.geometry,
      mesh,
      new THREE.Group(),
    );
    expect(original.onBeforeCompile).toHaveBeenCalled();
    expect(original.onBeforeRender).toHaveBeenCalled();
  });

  it('patches alpha hash, transparent blending and the clip-space flip', () => {
    const shader = {
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    patchDepthOcclusionShader(shader);
    expect(shader.vertexShader).toMatch(/depthOcclusionClip = gl_Position;\s*\}\s*$/);
    expect(shader.fragmentShader).toContain('viewUv.y = 1.0 - viewUv.y;');
    expect(shader.fragmentShader).toContain('smoothstep(-0.5 * depthOcclusionSoftness');
    expect(shader.fragmentShader).toMatch(
      /#ifdef USE_ALPHAHASH\s*diffuseColor\.a \*= depthOcclusionAlpha;\s*#endif\s*#include <alphahash_fragment>/,
    );
    expect(shader.fragmentShader).toMatch(
      /if \(depthOcclusionBlend\) gl_FragColor\.a \*= depthOcclusionAlpha;\s*#endif\s*#include <premultiplied_alpha_fragment>/,
    );
    expect(shader.fragmentShader).toMatch(
      /void main\(\) \{\s*float depthOcclusionAlpha = depthOcclusionVisibility\(\);\s*#ifndef USE_ALPHAHASH\s*if \(!depthOcclusionBlend && depthOcclusionAlpha < 0\.5\) discard;/,
    );
  });

  it('falls back to the end of main for shaders without the standard chunks', () => {
    const shader = {
      vertexShader: 'void main() { gl_Position = vec4(0.0); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    };
    patchDepthOcclusionShader(shader);
    expect(shader.fragmentShader).toMatch(
      /gl_FragColor = vec4\(1\.0\);[\s\S]*gl_FragColor\.a \*= depthOcclusionAlpha;[\s\S]*\}$/,
    );
    expect(shader.fragmentShader).not.toContain('USE_ALPHAHASH\n  if (!depthOcclusionBlend');
  });

  it('composes over a portal-occluded material when applied last', () => {
    const { occlusion, renderer, cameras } = setup();
    const info = cpuInfo([1, 1, 1, 1], 2, 2, 'float32');
    occlusion.update(
      frame(() => info),
      reference,
    );
    const portal = new PortalOcclusion();
    const material = occlusion.material(portal.material(new THREE.MeshBasicMaterial()));
    const shader = compiled(material, renderer);
    expect(shader.vertexShader).toContain('USE_PORTAL_OCCLUSION');
    expect(shader.fragmentShader).toContain('depthOcclusionVisibility');
    const mesh = new THREE.Mesh();
    material.onBeforeRender(
      renderer,
      new THREE.Scene(),
      cameras[1],
      mesh.geometry,
      mesh,
      new THREE.Group(),
    );
    expect(shader.uniforms.depthOcclusionSource.value).toBe(1);
    expect(shader.uniforms.depthOcclusionTexture.value).toBeInstanceOf(THREE.DataTexture);
  });

  it('updates softness for every patched material', () => {
    const { occlusion, renderer } = setup({ softness: 0.05 });
    const shader = compiled(occlusion.material(new THREE.MeshBasicMaterial()), renderer);
    expect(shader.uniforms.depthOcclusionSoftness.value).toBe(0.05);
    occlusion.softness = 0.1;
    expect(shader.uniforms.depthOcclusionSoftness.value).toBe(0.1);
    occlusion.softness = -1;
    expect(occlusion.softness).toBe(0);
  });
});
