import * as THREE from 'three';

export type DepthOcclusionMode = 'auto' | 'gpu' | 'cpu' | 'off';
export type DepthSource = 'gpu' | 'cpu' | 'none';

export interface DepthOcclusionOptions {
  /** 'auto' prefers the GPU texture and falls back to CPU data. Defaults to 'auto'. */
  mode?: DepthOcclusionMode;
  /** Width in metres of the fade where virtual and real depth cross. 0 gives a hard edge. Defaults to 0.03. */
  softness?: number;
  /**
   * With gpu-optimized depth, three draws its own hard-edged depth mesh from the first view before the
   * scene. Defaults to false, which hides that mesh while this module has depth for any view, so only
   * patched materials occlude, and shows it again when this module has none.
   */
  keepThreeDepthMesh?: boolean;
  /** Defaults to `renderer.xr.getBinding()`. */
  binding?: XRWebGLBinding;
}

/**
 * The depth acquired for one eye. Valid from an `update()` until the next one: `uv` and `meters` are the
 * module's own objects, so copy them to keep them.
 */
export interface DepthViewState {
  readonly source: DepthSource;
  /**
   * The texture the patched shader binds: an `ExternalTexture` for 'gpu', a `DataTexture` of decoded metres
   * for 'cpu', null for 'none'.
   */
  readonly texture: THREE.Texture | null;
  /** True when `texture` is a texture array; sample `layer`. */
  readonly array: boolean;
  readonly layer: number;
  /** Normalized view UV to normalized depth UV, both with a top-left origin. */
  readonly uv: THREE.Matrix4;
  /** 'gpu': raw texel to metres when `near` is 0. 'cpu': 1, because the data is already in metres. */
  readonly rawToMeters: number;
  /** 'gpu': above 0, metres come from a near and far unprojection of the raw value instead. 'cpu': 0. */
  readonly near: number;
  readonly far: number;
  /** 'gpu': the raw value is packed into the red and alpha channels (luminance-alpha). */
  readonly packed: boolean;
  readonly width: number;
  readonly height: number;
  /** 'cpu': decoded metres, row-major from the top left. Empty for the other sources. */
  readonly meters: Float32Array;
}

export interface DepthOcclusion {
  /** Call once per XR frame before rendering. Returns the depth source the views now use. */
  update(frame: XRFrame, referenceSpace: XRReferenceSpace): DepthSource;
  /**
   * The depth acquired by the last update, indexed like the frame's views. An entry whose source is 'none'
   * has no depth. Empty without a viewer pose. No patched material is needed.
   */
  readonly views: readonly DepthViewState[];
  /** Changes the requested mode. Acquisition stops or resumes at the next update. */
  setMode(mode: DepthOcclusionMode): void;
  /** An occlusion-patched clone, cached per original. Passing a patched material returns it unchanged. */
  material<T extends THREE.Material>(material: T): T;
  /** Replace every mesh, line and points material under `root` with its patched clone. */
  mask(root: THREE.Object3D): void;
  /** CPU depth in metres at normalized view coordinates with a top-left origin, or null without data. */
  depthAt(viewIndex: number, u: number, v: number): number | null;
  /** The source the last update produced. */
  readonly mode: DepthSource;
  softness: number;
  dispose(): void;
}

const MAX_VIEWS = 4;

interface DepthView {
  source: DepthSource;
  width: number;
  height: number;
  rawToMeters: number;
  near: number;
  far: number;
  packed: boolean;
  layer: number;
  array: boolean;
  readonly uv: THREE.Matrix4;
  external: THREE.ExternalTexture | null;
  meters: Float32Array;
  texture: THREE.DataTexture | null;
}

type WindowDepthInformation = XRWebGLDepthInformation & {
  isValid?: boolean;
  depthNear?: number;
  depthFar?: number;
};

const VERTEX_DECLARATIONS = 'varying vec4 depthOcclusionClip;';

const FRAGMENT_DECLARATIONS = `varying vec4 depthOcclusionClip;
uniform int depthOcclusionSource;
uniform sampler2D depthOcclusionTexture;
uniform highp sampler2DArray depthOcclusionArray;
uniform int depthOcclusionLayer;
uniform mat4 depthOcclusionUv;
uniform float depthOcclusionRawToMeters;
uniform vec2 depthOcclusionNearFar;
uniform bool depthOcclusionPacked;
uniform float depthOcclusionSoftness;
uniform bool depthOcclusionBlend;
float depthOcclusionVisibility() {
  if (depthOcclusionSource == 0 || depthOcclusionClip.w <= 0.0) return 1.0;
  vec2 viewUv = depthOcclusionClip.xy / depthOcclusionClip.w * 0.5 + 0.5;
  // WebXR normalized view coordinates start at the top left, clip space at the bottom left.
  viewUv.y = 1.0 - viewUv.y;
  vec2 uv = (depthOcclusionUv * vec4(viewUv, 0.0, 1.0)).xy;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 1.0;
  vec4 texel = depthOcclusionSource == 2
    ? textureLod(depthOcclusionArray, vec3(uv, float(depthOcclusionLayer)), 0.0)
    : textureLod(depthOcclusionTexture, uv, 0.0);
  float raw = depthOcclusionPacked ? dot(texel.ra, vec2(255.0, 65280.0)) : texel.r;
  float meters;
  if (depthOcclusionNearFar.x > 0.0) {
    if (raw >= 1.0) return 1.0;
    float near = depthOcclusionNearFar.x;
    float far = depthOcclusionNearFar.y;
    meters = far > near ? near * far / (far - raw * (far - near)) : near / (1.0 - raw);
  } else {
    meters = raw * depthOcclusionRawToMeters;
  }
  if (meters <= 0.0) return 1.0;
  float gap = meters - depthOcclusionClip.w;
  return depthOcclusionSoftness > 0.0
    ? smoothstep(-0.5 * depthOcclusionSoftness, 0.5 * depthOcclusionSoftness, gap)
    : step(0.0, gap);
}`;

const MAIN = /void\s+main\s*\(\s*\)\s*\{/;

function beforeLastBrace(source: string, insert: string): string {
  const index = source.lastIndexOf('}');
  return `${source.slice(0, index)}${insert}\n${source.slice(index)}`;
}

/** Patch a compiled-material shader for depth occlusion. Exposed for tests and custom shader pipelines. */
export function patchDepthOcclusionShader(shader: {
  vertexShader: string;
  fragmentShader: string;
}): void {
  shader.vertexShader = beforeLastBrace(
    `${VERTEX_DECLARATIONS}\n${shader.vertexShader}`,
    'depthOcclusionClip = gl_Position;',
  );
  const hashed = shader.fragmentShader.includes('#include <alphahash_fragment>');
  const premultiplied = shader.fragmentShader.includes('#include <premultiplied_alpha_fragment>');
  const blend = `
  #ifndef USE_ALPHAHASH
  if (depthOcclusionBlend) gl_FragColor.a *= depthOcclusionAlpha;
  #endif`;
  let fragment = shader.fragmentShader.replace(
    MAIN,
    `void main() {
  float depthOcclusionAlpha = depthOcclusionVisibility();
  ${hashed ? '#ifndef USE_ALPHAHASH\n  ' : ''}if (!depthOcclusionBlend && depthOcclusionAlpha < 0.5) discard;${hashed ? '\n  #endif' : ''}`,
  );
  if (hashed)
    fragment = fragment.replace(
      '#include <alphahash_fragment>',
      `#ifdef USE_ALPHAHASH
  diffuseColor.a *= depthOcclusionAlpha;
  #endif
  #include <alphahash_fragment>`,
    );
  fragment = premultiplied
    ? fragment.replace(
        '#include <premultiplied_alpha_fragment>',
        `${blend}
  #include <premultiplied_alpha_fragment>`,
      )
    : beforeLastBrace(fragment, blend);
  shader.fragmentShader = `${FRAGMENT_DECLARATIONS}\n${fragment}`;
}

function createView(): DepthView {
  return {
    source: 'none',
    width: 0,
    height: 0,
    rawToMeters: 1,
    near: 0,
    far: 0,
    packed: false,
    layer: 0,
    array: false,
    uv: new THREE.Matrix4(),
    external: null,
    meters: new Float32Array(0),
    texture: null,
  };
}

type MutableDepthViewState = { -readonly [Key in keyof DepthViewState]: DepthViewState[Key] };

const NO_VIEWS: readonly DepthViewState[] = [];
const NO_METERS = new Float32Array(0);

function createState(): MutableDepthViewState {
  return {
    source: 'none',
    texture: null,
    array: false,
    layer: 0,
    uv: new THREE.Matrix4(),
    rawToMeters: 1,
    near: 0,
    far: 0,
    packed: false,
    width: 0,
    height: 0,
    meters: NO_METERS,
  };
}

const _uv = new THREE.Vector3();

export function createDepthOcclusion(
  renderer: THREE.WebGLRenderer,
  options: DepthOcclusionOptions = {},
): DepthOcclusion {
  let requested = options.mode ?? 'auto';
  const views = Array.from({ length: MAX_VIEWS }, createView);
  const states = Array.from({ length: MAX_VIEWS }, createState);
  let exposed: readonly DepthViewState[] = NO_VIEWS;
  const uniforms = {
    depthOcclusionSource: { value: 0 },
    depthOcclusionTexture: { value: null as THREE.Texture | null },
    depthOcclusionArray: { value: null as THREE.Texture | null },
    depthOcclusionLayer: { value: 0 },
    depthOcclusionUv: { value: new THREE.Matrix4() },
    depthOcclusionRawToMeters: { value: 1 },
    depthOcclusionNearFar: { value: new THREE.Vector2() },
    depthOcclusionPacked: { value: false },
    depthOcclusionSoftness: { value: options.softness ?? 0.03 },
  };
  const materials = new WeakMap<THREE.Material, THREE.Material>();
  const owned = new Set<THREE.Material>();
  let active: DepthSource = 'none';
  let hiddenMesh: THREE.Mesh | null = null;
  let bindingSession: XRSession | null = null;
  let binding: XRWebGLBinding | null = null;
  let disposed = false;

  function clear(view: DepthView): void {
    view.source = 'none';
    if (view.external) view.external.sourceTexture = null;
  }

  /** Mirrors each acquired view into its public state. */
  function publish(count: number): void {
    for (let i = 0; i < count; i++) {
      const view = views[i];
      const state = states[i];
      state.source = view.source;
      state.texture =
        view.source === 'none' ? null : view.source === 'cpu' ? view.texture : view.external;
      state.array = view.array;
      state.layer = view.layer;
      state.uv.copy(view.uv);
      state.rawToMeters = view.rawToMeters;
      state.near = view.near;
      state.far = view.far;
      state.packed = view.packed;
      state.width = view.width;
      state.height = view.height;
      state.meters = view.source === 'cpu' ? view.meters : NO_METERS;
    }
    if (exposed.length !== count) exposed = count === 0 ? NO_VIEWS : states.slice(0, count);
  }

  function bindingFor(session: XRSession): XRWebGLBinding | null {
    if (options.binding) return options.binding;
    if (bindingSession !== session) {
      bindingSession = session;
      try {
        binding = renderer.xr.getBinding();
      } catch {
        binding = null;
      }
    }
    return binding;
  }

  function readGpu(
    view: DepthView,
    source: XRWebGLBinding,
    xrView: XRView,
    index: number,
    session: XRSession,
  ): boolean {
    if (session.depthDataFormat === 'unsigned-short') return false;
    let info: WindowDepthInformation | null | undefined;
    try {
      info = source.getDepthInformation(xrView);
    } catch {
      return false;
    }
    if (!info?.texture || info.isValid === false) return false;
    view.source = 'gpu';
    view.external ??= new THREE.ExternalTexture();
    view.external.sourceTexture = info.texture;
    view.array = info.textureType === 'texture-array';
    view.layer = view.array ? (info.imageIndex ?? index) : 0;
    view.packed = session.depthDataFormat === 'luminance-alpha';
    view.rawToMeters = info.rawValueToMeters;
    view.near = info.depthNear !== undefined && info.depthNear > 0 ? info.depthNear : 0;
    view.far = view.near > 0 && Number.isFinite(info.depthFar) ? (info.depthFar as number) : 0;
    view.width = info.width;
    view.height = info.height;
    view.uv.fromArray(info.normDepthBufferFromNormView.matrix);
    return true;
  }

  function readCpu(view: DepthView, frame: XRFrame, xrView: XRView, session: XRSession): boolean {
    let info: XRCPUDepthInformation | null | undefined;
    try {
      info = frame.getDepthInformation(xrView);
    } catch {
      return false;
    }
    if (!info) return false;
    const { width, height } = info;
    const count = width * height;
    const float = session.depthDataFormat === 'float32';
    // The size must be checked first: the view constructor throws on a buffer that holds fewer
    // than `count` elements, or not a whole number of them.
    if (count === 0 || info.data.byteLength < count * (float ? 4 : 2)) return false;
    const raw = float
      ? new Float32Array(info.data, 0, count)
      : new Uint16Array(info.data, 0, count);
    if (view.meters.length !== count || view.width !== width || view.height !== height) {
      view.texture?.dispose();
      view.meters = new Float32Array(count);
      view.texture = new THREE.DataTexture(
        view.meters,
        width,
        height,
        THREE.RedFormat,
        THREE.FloatType,
      );
      view.texture.minFilter = THREE.NearestFilter;
      view.texture.magFilter = THREE.NearestFilter;
      view.texture.flipY = false;
      view.texture.generateMipmaps = false;
    }
    const scale = info.rawValueToMeters;
    for (let i = 0; i < count; i++) view.meters[i] = raw[i] * scale;
    (view.texture as THREE.DataTexture).needsUpdate = true;
    view.source = 'cpu';
    view.width = width;
    view.height = height;
    view.array = false;
    view.layer = 0;
    view.packed = false;
    view.rawToMeters = 1;
    view.near = 0;
    view.far = 0;
    view.uv.fromArray(info.normDepthBufferFromNormView.matrix);
    if (view.external) view.external.sourceTexture = null;
    return true;
  }

  function hideThreeMesh(hide: boolean): void {
    if (options.keepThreeDepthMesh) return;
    const mesh = renderer.xr.getDepthSensingMesh?.() ?? null;
    if (hiddenMesh && hiddenMesh !== mesh) hiddenMesh.visible = true;
    hiddenMesh = mesh;
    if (mesh) mesh.visible = !hide;
  }

  function bind(camera: THREE.Camera): void {
    let index = -1;
    if (renderer.xr.isPresenting)
      index = renderer.xr.getCamera().cameras.indexOf(camera as THREE.WebXRCamera);
    const view = index >= 0 && index < MAX_VIEWS ? views[index] : undefined;
    if (!view || view.source === 'none') {
      uniforms.depthOcclusionSource.value = 0;
      uniforms.depthOcclusionTexture.value = null;
      uniforms.depthOcclusionArray.value = null;
      return;
    }
    const texture = view.source === 'cpu' ? view.texture : view.external;
    uniforms.depthOcclusionSource.value = view.array ? 2 : 1;
    uniforms.depthOcclusionTexture.value = view.array ? null : texture;
    uniforms.depthOcclusionArray.value = view.array ? texture : null;
    uniforms.depthOcclusionLayer.value = view.layer;
    uniforms.depthOcclusionUv.value.copy(view.uv);
    uniforms.depthOcclusionRawToMeters.value = view.rawToMeters;
    uniforms.depthOcclusionNearFar.value.set(view.near, view.far);
    uniforms.depthOcclusionPacked.value = view.packed;
  }

  function patch<T extends THREE.Material>(original: T): T {
    const cached = materials.get(original);
    if (cached) return cached as T;
    const copy = original.clone() as T;
    const blend = { value: copy.transparent };
    copy.onBeforeCompile = (shader, compiler) => {
      original.onBeforeCompile.call(copy, shader, compiler);
      Object.assign(shader.uniforms, uniforms);
      shader.uniforms.depthOcclusionBlend = blend;
      patchDepthOcclusionShader(shader);
    };
    copy.customProgramCacheKey = () => `${original.customProgramCacheKey()}:depth-occlusion`;
    copy.onBeforeRender = (target, scene, camera, geometry, object, group) => {
      original.onBeforeRender.call(copy, target, scene, camera, geometry, object, group);
      blend.value = copy.transparent;
      bind(camera);
    };
    owned.add(copy);
    materials.set(original, copy);
    materials.set(copy, copy);
    return copy;
  }

  return {
    update(frame, referenceSpace) {
      if (disposed) return 'none';
      const session = frame.session;
      const features = session.enabledFeatures;
      let pose: XRViewerPose | undefined | null = null;
      if (requested !== 'off' && (!features || features.includes('depth-sensing'))) {
        try {
          pose = frame.getViewerPose(referenceSpace);
        } catch {
          pose = null;
        }
      }
      const usage = session.depthUsage;
      const gpu = requested !== 'cpu' && usage !== 'cpu-optimized' ? bindingFor(session) : null;
      const cpu =
        requested !== 'gpu' &&
        usage !== 'gpu-optimized' &&
        typeof frame.getDepthInformation === 'function';
      let found: DepthSource = 'none';
      for (let i = 0; i < MAX_VIEWS; i++) {
        const view = views[i];
        const xrView = pose?.views[i];
        const read =
          xrView !== undefined &&
          ((gpu !== null && readGpu(view, gpu, xrView, i, session)) ||
            (cpu && readCpu(view, frame, xrView, session)));
        if (!read) clear(view);
        else if (found !== 'gpu') found = view.source;
      }
      active = found;
      publish(Math.min(pose?.views.length ?? 0, MAX_VIEWS));
      hideThreeMesh(active !== 'none');
      return active;
    },
    get views() {
      return exposed;
    },
    setMode(mode) {
      requested = mode;
    },
    material: patch,
    mask(root) {
      root.traverse((node) => {
        if (
          node instanceof THREE.Mesh ||
          node instanceof THREE.Line ||
          node instanceof THREE.Points
        ) {
          node.material = Array.isArray(node.material)
            ? node.material.map((material: THREE.Material) => patch(material))
            : patch(node.material as THREE.Material);
        }
      });
    },
    depthAt(viewIndex, u, v) {
      const view = views[viewIndex];
      if (view?.source !== 'cpu') return null;
      _uv.set(u, v, 0).applyMatrix4(view.uv);
      if (!(_uv.x >= 0 && _uv.x <= 1 && _uv.y >= 0 && _uv.y <= 1)) return null;
      const column = Math.min(view.width - 1, Math.floor(_uv.x * view.width));
      const row = Math.min(view.height - 1, Math.floor(_uv.y * view.height));
      const meters = view.meters[row * view.width + column];
      return meters > 0 ? meters : null;
    },
    get mode() {
      return active;
    },
    get softness() {
      return uniforms.depthOcclusionSoftness.value;
    },
    set softness(value: number) {
      uniforms.depthOcclusionSoftness.value = Math.max(0, value);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const material of owned) material.dispose();
      owned.clear();
      for (const view of views) {
        view.texture?.dispose();
        view.texture = null;
        clear(view);
      }
      if (hiddenMesh) hiddenMesh.visible = true;
      hiddenMesh = null;
      active = 'none';
      exposed = NO_VIEWS;
    },
  };
}
