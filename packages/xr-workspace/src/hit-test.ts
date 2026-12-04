import * as THREE from 'three';
import { OVERLAY_RENDER_ORDER } from './overlay-order';

export type HitTestTarget = XRInputSource | 'viewer';

export interface HitTestHit {
  /** In the reference space passed to `update`. */
  readonly position: THREE.Vector3;
  /** Unit surface normal: the hit pose's +Y axis. */
  readonly normal: THREE.Vector3;
  readonly matrix: THREE.Matrix4;
  raw: XRHitTestResult;
}

export interface HitTestOptions {
  /** Defaults to the UA default (`['plane']`). */
  entityTypes?: XRHitTestTrackableType[];
  /**
   * `true` (default) builds a flat ring, an Object3D is driven as the reticle, and `false`
   * leaves `reticle` an empty group that is never shown.
   */
  reticle?: boolean | THREE.Object3D;
}

export interface HitTest {
  /**
   * Starts a hit-test source for the viewer or an input source's target ray, replacing any source
   * already running for it. Resolves false when the session lacks the hit-test feature or the
   * source was stopped, replaced, disposed or its session ended before the request settled.
   */
  start(session: XRSession, source: HitTestTarget, offsetRay?: XRRay): Promise<boolean>;
  /** Hit tests for transient input such as screen touches, keyed by input profile. */
  startTransient(session: XRSession, profile?: string): Promise<boolean>;
  /** Without an argument stops every source, transient ones included. */
  stop(source?: HitTestTarget): void;
  stopTransient(profile?: string): void;
  update(frame: XRFrame, referenceSpace: XRReferenceSpace): void;
  /**
   * The nearest hit of the last `update`. Without an argument returns the reticle's hit: the
   * first started source with a hit, then any transient input with a hit. The object is reused.
   */
  result(source?: HitTestTarget): HitTestHit | null;
  /** Add it to the scene root; `update` poses it in reference-space coordinates. */
  readonly reticle: THREE.Object3D;
  dispose(): void;
}

const DEFAULT_PROFILE = 'generic-touchscreen';

interface SourceEntry {
  session: XRSession;
  source: XRHitTestSource | null;
  hit: HitTestHit;
  has: boolean;
}

interface TransientEntry {
  session: XRSession;
  source: XRTransientInputHitTestSource | null;
}

function createHit(): HitTestHit {
  return {
    position: new THREE.Vector3(),
    normal: new THREE.Vector3(0, 1, 0),
    matrix: new THREE.Matrix4(),
    raw: null as unknown as XRHitTestResult,
  };
}

function createRing(): THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> {
  const geometry = new THREE.RingGeometry(0.06, 0.08, 40);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(geometry, material);
  ring.name = 'hit-test-reticle';
  ring.renderOrder = OVERLAY_RENDER_ORDER;
  return ring;
}

function cancel(source: { cancel(): void } | null): void {
  try {
    source?.cancel();
  } catch {}
}

export function createHitTest(options: HitTestOptions = {}): HitTest {
  const { entityTypes } = options;
  const entries = new Map<HitTestTarget, SourceEntry>();
  const transients = new Map<string, TransientEntry>();
  const transientHits = new Map<XRInputSource, HitTestHit>();
  const hitPool: HitTestHit[] = [];
  const sessions = new Map<XRSession, () => void>();
  const ownedReticle =
    options.reticle === undefined || options.reticle === true ? createRing() : null;
  const reticle: THREE.Object3D =
    options.reticle instanceof THREE.Object3D
      ? options.reticle
      : (ownedReticle ?? new THREE.Group());
  reticle.visible = false;
  const scratchScale = new THREE.Vector3();
  let disposed = false;

  function forgetSession(session: XRSession): void {
    sessions.get(session)?.();
    sessions.delete(session);
    for (const [key, entry] of entries) if (entry.session === session) entries.delete(key);
    for (const [key, entry] of transients) if (entry.session === session) transients.delete(key);
    releaseTransientHits();
  }

  function watch(session: XRSession): void {
    if (sessions.has(session)) return;
    const onEnd = (): void => forgetSession(session);
    const onInputSources = (event: Event): void => {
      for (const source of (event as XRInputSourcesChangeEvent).removed ?? []) {
        const entry = entries.get(source);
        if (entry?.session === session) stopEntry(source);
      }
    };
    session.addEventListener('end', onEnd);
    session.addEventListener('inputsourceschange', onInputSources);
    sessions.set(session, () => {
      session.removeEventListener('end', onEnd);
      session.removeEventListener('inputsourceschange', onInputSources);
    });
  }

  function stopEntry(key: HitTestTarget): void {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    cancel(entry.source);
  }

  function stopTransientEntry(profile: string): void {
    const entry = transients.get(profile);
    if (!entry) return;
    transients.delete(profile);
    cancel(entry.source);
  }

  function releaseTransientHits(): void {
    for (const hit of transientHits.values()) hitPool.push(hit);
    transientHits.clear();
  }

  function fill(
    hit: HitTestHit,
    result: XRHitTestResult,
    referenceSpace: XRReferenceSpace,
  ): boolean {
    const pose = result.getPose(referenceSpace);
    if (!pose) return false;
    hit.matrix.fromArray(pose.transform.matrix);
    hit.position.setFromMatrixPosition(hit.matrix);
    hit.normal.setFromMatrixColumn(hit.matrix, 1).normalize();
    hit.raw = result;
    return true;
  }

  async function request<T>(make: () => Promise<T> | undefined): Promise<T | null> {
    try {
      return (await make()) ?? null;
    } catch {
      return null;
    }
  }

  return {
    async start(session, target, offsetRay) {
      if (disposed || typeof session.requestHitTestSource !== 'function') return false;
      stopEntry(target);
      watch(session);
      const entry: SourceEntry = { session, source: null, hit: createHit(), has: false };
      entries.set(target, entry);
      const space =
        target === 'viewer'
          ? await request(() => session.requestReferenceSpace('viewer'))
          : target.targetRaySpace;
      const source =
        space && entries.get(target) === entry
          ? await request(() =>
              session.requestHitTestSource?.({
                space,
                ...(entityTypes ? { entityTypes } : {}),
                ...(offsetRay ? { offsetRay } : {}),
              }),
            )
          : null;
      if (entries.get(target) !== entry || !source) {
        cancel(source);
        if (entries.get(target) === entry) entries.delete(target);
        return false;
      }
      entry.source = source;
      return true;
    },
    async startTransient(session, profile = DEFAULT_PROFILE) {
      if (disposed || typeof session.requestHitTestSourceForTransientInput !== 'function')
        return false;
      stopTransientEntry(profile);
      watch(session);
      const entry: TransientEntry = { session, source: null };
      transients.set(profile, entry);
      const source = await request(() =>
        session.requestHitTestSourceForTransientInput?.({
          profile,
          ...(entityTypes ? { entityTypes } : {}),
        }),
      );
      if (transients.get(profile) !== entry || !source) {
        cancel(source);
        if (transients.get(profile) === entry) transients.delete(profile);
        return false;
      }
      entry.source = source;
      return true;
    },
    stop(target) {
      if (target !== undefined) {
        stopEntry(target);
        return;
      }
      for (const key of [...entries.keys()]) stopEntry(key);
      for (const key of [...transients.keys()]) stopTransientEntry(key);
      releaseTransientHits();
    },
    stopTransient(profile) {
      if (profile !== undefined) stopTransientEntry(profile);
      else for (const key of [...transients.keys()]) stopTransientEntry(key);
      if (transients.size === 0) releaseTransientHits();
    },
    update(frame, referenceSpace) {
      if (disposed) return;
      let shown: HitTestHit | null = null;
      for (const entry of entries.values()) {
        entry.has = false;
        if (!entry.source || entry.session !== frame.session) continue;
        const results = frame.getHitTestResults(entry.source);
        const first = results[0];
        entry.has = first !== undefined && fill(entry.hit, first, referenceSpace);
        if (entry.has && !shown) shown = entry.hit;
      }
      releaseTransientHits();
      for (const entry of transients.values()) {
        if (!entry.source || entry.session !== frame.session) continue;
        for (const transient of frame.getHitTestResultsForTransientInput(entry.source)) {
          const first = transient.results[0];
          if (!first || transientHits.has(transient.inputSource)) continue;
          const hit = hitPool.pop() ?? createHit();
          if (!fill(hit, first, referenceSpace)) {
            hitPool.push(hit);
            continue;
          }
          transientHits.set(transient.inputSource, hit);
          shown ??= hit;
        }
      }
      reticle.visible = shown !== null;
      if (shown) shown.matrix.decompose(reticle.position, reticle.quaternion, scratchScale);
    },
    result(target) {
      if (target === undefined) {
        for (const entry of entries.values()) if (entry.has) return entry.hit;
        for (const hit of transientHits.values()) return hit;
        return null;
      }
      const entry = entries.get(target);
      if (entry?.has) return entry.hit;
      return target === 'viewer' ? null : (transientHits.get(target) ?? null);
    },
    reticle,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const key of [...entries.keys()]) stopEntry(key);
      for (const key of [...transients.keys()]) stopTransientEntry(key);
      releaseTransientHits();
      for (const detach of sessions.values()) detach();
      sessions.clear();
      reticle.visible = false;
      if (ownedReticle) {
        ownedReticle.removeFromParent();
        ownedReticle.geometry.dispose();
        ownedReticle.material.dispose();
      }
    },
  };
}
