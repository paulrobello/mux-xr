import type * as THREE from 'three';

export const FOVEATION_LEVELS = { high: 1, medium: 0.5, low: 0.25, off: 0 } as const;
export type FoveationLevel = keyof typeof FOVEATION_LEVELS;

export interface XrSessionOptions {
  /** Defaults to 'immersive-vr'. */
  mode?: XRSessionMode;
  /** Tried in order until the session accepts one. Defaults to ['local-floor', 'local']. */
  referenceSpaces?: readonly XRReferenceSpaceType[];
  /** The request fails when the device cannot grant every entry. Defaults to none. */
  requiredFeatures?: readonly string[];
  /** Defaults to ['hand-tracking']. Every entry of `referenceSpaces` is added as well. */
  optionalFeatures?: readonly string[];
  /** Passed as the session's `depthSensing` init; adds 'depth-sensing' to the optional features. */
  depthSensing?: XRDepthStateInit;
  /** Root element of a DOM overlay; adds 'dom-overlay' to the optional features. */
  domOverlay?: Element;
  /** Applied with `renderer.xr.setFramebufferScaleFactor` before the session starts. */
  framebufferScale?: number;
  /** Requested after start; the nearest of the session's supported rates is used. */
  targetFrameRate?: number;
  /** Defaults to 'medium'. */
  foveation?: FoveationLevel | number;
  onStart?(session: XRSession): void;
  /** Called once for every session that reached onStart. */
  onEnd?(): void;
  /** The reference space was reset, for example by the headset's recenter. */
  onReset?(): void;
  /** For tests. Defaults to `navigator.xr`. */
  xr?: XRSystem;
}

export interface XrSession {
  readonly mode: XRSessionMode;
  supported(): Promise<boolean>;
  /** Resolves once the session is presenting, or once an exit during the request ends it. Rejects if the request is refused. */
  enter(): Promise<void>;
  /** Ends the active session, or cancels a pending enter. */
  exit(): Promise<void>;
  readonly session: XRSession | null;
  readonly reference: XRReferenceSpace | null;
  readonly presenting: boolean;
  /** Features the active session granted. Empty when not presenting. */
  readonly features: ReadonlySet<string>;
  has(feature: string): boolean;
  readonly blendMode: XREnvironmentBlendMode | null;
  /** True when the real world shows through: 'alpha-blend' or 'additive'. */
  readonly passthrough: boolean;
  /** The active session's display frame rate, when the device reports one. */
  readonly frameRate: number | null;
  /** 0 to 1. */
  readonly foveation: number;
  setFoveation(level: FoveationLevel | number): void;
  /** Call once per frame. Asserts the foveation level and returns the viewer pose, if any. */
  update(frame?: XRFrame): XRViewerPose | null;
  /** Ends an active session (firing onEnd), cancels a pending one and detaches every listener. */
  dispose(): void;
}

const NO_FEATURES: ReadonlySet<string> = new Set();

function resolveFoveation(level: FoveationLevel | number): number {
  const value = typeof level === 'number' ? level : FOVEATION_LEVELS[level];
  return Math.min(1, Math.max(0, value));
}

/** The supported rate nearest `target`, or null when the list is empty. */
export function nearestFrameRate(target: number, supported: ArrayLike<number>): number | null {
  let best: number | null = null;
  for (let index = 0; index < supported.length; index++) {
    const rate = supported[index];
    if (best === null || Math.abs(rate - target) < Math.abs(best - target)) best = rate;
  }
  return best;
}

export function createXrSession(
  renderer: THREE.WebGLRenderer,
  options: XrSessionOptions = {},
): XrSession {
  const {
    mode = 'immersive-vr',
    referenceSpaces = ['local-floor', 'local'],
    requiredFeatures = [],
    optionalFeatures = ['hand-tracking'],
  } = options;
  let foveation = resolveFoveation(options.foveation ?? 'medium');
  let active: XRSession | null = null;
  let reference: XRReferenceSpace | null = null;
  let features: ReadonlySet<string> = NO_FEATURES;
  let pending: Promise<void> | null = null;
  let exitRequested = false;
  let disposed = false;
  let onResetListener: (() => void) | null = null;
  let detachEnd: (() => void) | null = null;

  const system = (): XRSystem | undefined =>
    options.xr ?? (typeof navigator === 'undefined' ? undefined : navigator.xr);

  function sessionInit(): XRSessionInit {
    const optional = [...referenceSpaces, ...optionalFeatures];
    const extra = (feature: string): void => {
      if (!requiredFeatures.includes(feature) && !optional.includes(feature))
        optional.push(feature);
    };
    const init: XRSessionInit = {};
    if (requiredFeatures.length) init.requiredFeatures = [...requiredFeatures];
    if (options.depthSensing) {
      extra('depth-sensing');
      init.depthSensing = options.depthSensing;
    }
    if (options.domOverlay) {
      extra('dom-overlay');
      init.domOverlay = { root: options.domOverlay };
    }
    init.optionalFeatures = [...new Set(optional)];
    return init;
  }

  function release(): void {
    if (reference && onResetListener) reference.removeEventListener('reset', onResetListener);
    onResetListener = null;
    active = null;
    reference = null;
    features = NO_FEATURES;
  }

  function requestFrameRate(session: XRSession): void {
    const target = options.targetFrameRate;
    if (target === undefined || typeof session.updateTargetFrameRate !== 'function') return;
    const rate = nearestFrameRate(target, session.supportedFrameRates ?? []);
    if (rate === null || rate === session.frameRate) return;
    try {
      session.updateTargetFrameRate(rate).catch(() => {});
    } catch {}
  }

  async function start(xr: XRSystem): Promise<void> {
    const session = await xr.requestSession(mode, sessionInit());
    let ended = false;
    const onEnd = (): void => {
      ended = true;
      detachEnd = null;
      if (active !== session) return;
      release();
      options.onEnd?.();
    };
    session.addEventListener('end', onEnd, { once: true });
    detachEnd = () => session.removeEventListener('end', onEnd);
    const abandon = async (): Promise<void> => {
      detachEnd?.();
      detachEnd = null;
      if (!ended) await session.end().catch(() => {});
    };
    if (exitRequested || disposed) return abandon();
    try {
      let chosen: XRReferenceSpaceType | null = null;
      for (const type of referenceSpaces) {
        try {
          await session.requestReferenceSpace(type);
          chosen = type;
          break;
        } catch {}
      }
      if (!chosen) throw new Error('No supported XR reference space');
      renderer.xr.setReferenceSpaceType(chosen);
      if (options.framebufferScale !== undefined)
        renderer.xr.setFramebufferScaleFactor(options.framebufferScale);
      renderer.xr.enabled = true;
      await renderer.xr.setSession(session);
    } catch (error) {
      await abandon();
      throw error;
    }
    if (ended || exitRequested || disposed) return abandon();
    active = session;
    features = new Set(session.enabledFeatures ?? requiredFeatures);
    reference = renderer.xr.getReferenceSpace();
    if (reference) {
      onResetListener = () => options.onReset?.();
      reference.addEventListener('reset', onResetListener);
    }
    renderer.xr.setFoveation(foveation);
    requestFrameRate(session);
    options.onStart?.(session);
  }

  return {
    mode,
    async supported() {
      const xr = system();
      if (!xr) return false;
      try {
        return await xr.isSessionSupported(mode);
      } catch {
        return false;
      }
    },
    enter() {
      if (disposed || active) return Promise.resolve();
      if (pending) return pending;
      const xr = system();
      if (!xr) return Promise.reject(new Error('WebXR is unavailable'));
      exitRequested = false;
      pending = start(xr).finally(() => {
        pending = null;
      });
      return pending;
    },
    async exit() {
      if (pending) {
        exitRequested = true;
        await pending.catch(() => {});
      }
      try {
        await active?.end();
      } catch {}
    },
    get session() {
      return active;
    },
    get reference() {
      return reference;
    },
    get presenting() {
      return active !== null;
    },
    get features() {
      return features;
    },
    has(feature) {
      return features.has(feature);
    },
    get blendMode() {
      return active?.environmentBlendMode ?? null;
    },
    get passthrough() {
      const blend = active?.environmentBlendMode;
      return blend === 'alpha-blend' || blend === 'additive';
    },
    get frameRate() {
      return active?.frameRate ?? null;
    },
    get foveation() {
      return foveation;
    },
    setFoveation(level) {
      if (disposed) return;
      foveation = resolveFoveation(level);
      if (active) renderer.xr.setFoveation(foveation);
    },
    update(frame) {
      if (disposed || !active || !frame || !reference) return null;
      renderer.xr.setFoveation(foveation);
      return frame.getViewerPose(reference) ?? null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      exitRequested = true;
      const session = active;
      detachEnd?.();
      detachEnd = null;
      release();
      if (!session) return;
      session.end().catch(() => {});
      options.onEnd?.();
    },
  };
}

/** `createXrSession` for mixed reality: 'immersive-ar' with hand tracking and passthrough. */
export function createArSession(
  renderer: THREE.WebGLRenderer,
  options: Omit<XrSessionOptions, 'mode'> = {},
): XrSession {
  return createXrSession(renderer, { ...options, mode: 'immersive-ar' });
}
