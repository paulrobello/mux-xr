import { createHitTest } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

class FakeSource {
  cancel = vi.fn();
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakeSession extends EventTarget {
  readonly viewer = { kind: 'viewer-space' } as unknown as XRReferenceSpace;
  requestReferenceSpace = vi.fn(async (_type: string) => this.viewer);
  requestHitTestSource?: ReturnType<typeof vi.fn> = vi.fn(async () => new FakeSource());
  requestHitTestSourceForTransientInput?: ReturnType<typeof vi.fn> = vi.fn(
    async () => new FakeSource(),
  );
  end(): void {
    this.dispatchEvent(new Event('end'));
  }
  removeInput(source: XRInputSource): void {
    const event = new Event('inputsourceschange') as Event & { removed: XRInputSource[] };
    event.removed = [source];
    this.dispatchEvent(event);
  }
}

const asSession = (session: FakeSession) => session as unknown as XRSession;
const reference = {} as XRReferenceSpace;

function poseMatrix(position: THREE.Vector3, rotation = new THREE.Quaternion()): Float32Array {
  const matrix = new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(1, 1, 1));
  return new Float32Array(matrix.elements);
}

function hitResult(matrix: Float32Array | null): XRHitTestResult {
  return {
    getPose: vi.fn(() => (matrix ? { transform: { matrix } } : undefined)),
  } as unknown as XRHitTestResult;
}

function frameFor(
  session: FakeSession,
  results: Map<unknown, XRHitTestResult[]>,
  transient: Map<unknown, { inputSource: XRInputSource; results: XRHitTestResult[] }[]> = new Map(),
): XRFrame {
  return {
    session,
    getHitTestResults: vi.fn((source: unknown) => results.get(source) ?? []),
    getHitTestResultsForTransientInput: vi.fn((source: unknown) => transient.get(source) ?? []),
  } as unknown as XRFrame;
}

const inputSource = (handedness: string) =>
  ({ handedness, targetRaySpace: { kind: `ray-${handedness}` } }) as unknown as XRInputSource;

describe('createHitTest', () => {
  it('requests a viewer-space source with entity types and offset ray', async () => {
    const session = new FakeSession();
    const hits = createHitTest({ entityTypes: ['plane', 'mesh'] });
    const ray = {} as XRRay;
    expect(await hits.start(asSession(session), 'viewer', ray)).toBe(true);
    expect(session.requestReferenceSpace).toHaveBeenCalledWith('viewer');
    expect(session.requestHitTestSource).toHaveBeenCalledWith({
      space: session.viewer,
      entityTypes: ['plane', 'mesh'],
      offsetRay: ray,
    });
  });

  it('uses the input source target ray space', async () => {
    const session = new FakeSession();
    const left = inputSource('left');
    const hits = createHitTest();
    expect(await hits.start(asSession(session), left)).toBe(true);
    expect(session.requestHitTestSource).toHaveBeenCalledWith({ space: left.targetRaySpace });
  });

  it('reports position, normal and matrix, reuses the hit, and aligns the reticle', async () => {
    const session = new FakeSession();
    const hits = createHitTest();
    await hits.start(asSession(session), 'viewer');
    const source = await session.requestHitTestSource?.mock.results[0]?.value;
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const raw = hitResult(poseMatrix(new THREE.Vector3(1, 0, -2), tilt));
    hits.update(frameFor(session, new Map([[source, [raw]]])), reference);
    const hit = hits.result('viewer');
    expect(hit?.raw).toBe(raw);
    expect(hit?.position.toArray()).toEqual([1, 0, -2]);
    expect(hit?.normal.x).toBeCloseTo(0);
    expect(hit?.normal.y).toBeCloseTo(0);
    expect(hit?.normal.z).toBeCloseTo(1);
    expect(hits.result()).toBe(hit);
    expect(hits.reticle.visible).toBe(true);
    expect(hits.reticle.position.toArray()).toEqual([1, 0, -2]);
    expect(hits.reticle.quaternion.angleTo(tilt)).toBeCloseTo(0);
    const raw2 = hitResult(poseMatrix(new THREE.Vector3(0, 1, 0)));
    hits.update(frameFor(session, new Map([[source, [raw2]]])), reference);
    expect(hits.result('viewer')).toBe(hit);
    expect(hit?.position.toArray()).toEqual([0, 1, 0]);
  });

  it('hides the reticle and returns null without a hit', async () => {
    const session = new FakeSession();
    const hits = createHitTest();
    await hits.start(asSession(session), 'viewer');
    const source = await session.requestHitTestSource?.mock.results[0]?.value;
    hits.update(
      frameFor(session, new Map([[source, [hitResult(poseMatrix(new THREE.Vector3()))]]])),
      reference,
    );
    expect(hits.reticle.visible).toBe(true);
    hits.update(frameFor(session, new Map()), reference);
    expect(hits.result('viewer')).toBeNull();
    expect(hits.result()).toBeNull();
    expect(hits.reticle.visible).toBe(false);
    hits.update(frameFor(session, new Map([[source, [hitResult(null)]]])), reference);
    expect(hits.result('viewer')).toBeNull();
  });

  it('builds an on-top ring reticle, drives a custom one, or exposes a hidden group', () => {
    const ring = createHitTest().reticle as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshBasicMaterial
    >;
    expect(ring.material.depthTest).toBe(false);
    expect(ring.material.depthWrite).toBe(false);
    expect(ring.material.transparent).toBe(true);
    ring.geometry.computeBoundingBox();
    expect(ring.geometry.boundingBox?.max.y).toBeCloseTo(0);
    const custom = new THREE.Object3D();
    expect(createHitTest({ reticle: custom }).reticle).toBe(custom);
    const none = createHitTest({ reticle: false }).reticle;
    expect(none).toBeInstanceOf(THREE.Group);
    expect(none.visible).toBe(false);
  });

  it('resolves false without the hit-test feature', async () => {
    const missing = new FakeSession();
    missing.requestHitTestSource = undefined;
    expect(await createHitTest().start(asSession(missing), 'viewer')).toBe(false);
    const rejecting = new FakeSession();
    rejecting.requestHitTestSource = vi.fn(async () => {
      throw new DOMException('feature not enabled', 'NotSupportedError');
    });
    expect(await createHitTest().start(asSession(rejecting), 'viewer')).toBe(false);
    const throwing = new FakeSession();
    throwing.requestHitTestSource = vi.fn(() => {
      throw new Error('sync');
    });
    expect(await createHitTest().start(asSession(throwing), 'viewer')).toBe(false);
    const empty = new FakeSession();
    empty.requestHitTestSource = vi.fn(() => undefined);
    expect(await createHitTest().start(asSession(empty), 'viewer')).toBe(false);
    const noViewer = new FakeSession();
    noViewer.requestReferenceSpace = vi.fn(async () => {
      throw new Error('no viewer');
    });
    expect(await createHitTest().start(asSession(noViewer), 'viewer')).toBe(false);
  });

  it.each([
    ['stop()', (hits: ReturnType<typeof createHitTest>) => hits.stop()],
    ['stop(source)', (hits: ReturnType<typeof createHitTest>) => hits.stop('viewer')],
    ['dispose()', (hits: ReturnType<typeof createHitTest>) => hits.dispose()],
  ])('cancels a source that resolves after %s', async (_name, interrupt) => {
    const session = new FakeSession();
    const pending = deferred<FakeSource>();
    session.requestHitTestSource = vi.fn(() => pending.promise);
    const hits = createHitTest();
    const started = hits.start(asSession(session), 'viewer');
    await vi.waitFor(() => expect(session.requestHitTestSource).toHaveBeenCalled());
    interrupt(hits);
    const late = new FakeSource();
    pending.resolve(late);
    expect(await started).toBe(false);
    expect(late.cancel).toHaveBeenCalled();
    expect(hits.result('viewer')).toBeNull();
  });

  it('cancels a late source when the session ends first', async () => {
    const session = new FakeSession();
    const pending = deferred<FakeSource>();
    session.requestHitTestSource = vi.fn(() => pending.promise);
    const hits = createHitTest();
    const started = hits.start(asSession(session), 'viewer');
    await vi.waitFor(() => expect(session.requestHitTestSource).toHaveBeenCalled());
    session.end();
    const late = new FakeSource();
    pending.resolve(late);
    expect(await started).toBe(false);
    expect(late.cancel).toHaveBeenCalled();
  });

  it('replaces a running source and cancels a superseded pending one', async () => {
    const session = new FakeSession();
    const first = deferred<FakeSource>();
    const second = new FakeSource();
    session.requestHitTestSource = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async () => second);
    const hits = createHitTest();
    const a = hits.start(asSession(session), 'viewer');
    await vi.waitFor(() => expect(session.requestHitTestSource).toHaveBeenCalledTimes(1));
    const b = hits.start(asSession(session), 'viewer');
    const stale = new FakeSource();
    first.resolve(stale);
    expect(await a).toBe(false);
    expect(await b).toBe(true);
    expect(stale.cancel).toHaveBeenCalled();
    expect(second.cancel).not.toHaveBeenCalled();
    session.requestHitTestSource = vi.fn(async () => new FakeSource());
    await hits.start(asSession(session), 'viewer');
    expect(second.cancel).toHaveBeenCalled();
  });

  it('forgets sources when the session ends and stops reporting hits', async () => {
    const session = new FakeSession();
    const hits = createHitTest();
    await hits.start(asSession(session), 'viewer');
    const source = await session.requestHitTestSource?.mock.results[0]?.value;
    const frame = frameFor(
      session,
      new Map([[source, [hitResult(poseMatrix(new THREE.Vector3()))]]]),
    );
    hits.update(frame, reference);
    expect(hits.result('viewer')).not.toBeNull();
    session.end();
    hits.update(frame, reference);
    expect(hits.result('viewer')).toBeNull();
    expect(hits.reticle.visible).toBe(false);
    expect(frame.getHitTestResults).toHaveBeenCalledTimes(1);
  });

  it('stops the source of an input that is removed', async () => {
    const session = new FakeSession();
    const left = inputSource('left');
    const right = inputSource('right');
    const hits = createHitTest();
    await hits.start(asSession(session), left);
    await hits.start(asSession(session), right);
    const [leftSource, rightSource] = await Promise.all(
      (session.requestHitTestSource?.mock.results ?? []).map((r) => r.value),
    );
    session.removeInput(left);
    expect(leftSource.cancel).toHaveBeenCalled();
    expect(rightSource.cancel).not.toHaveBeenCalled();
  });

  it('ignores frames from another session', async () => {
    const session = new FakeSession();
    const hits = createHitTest();
    await hits.start(asSession(session), 'viewer');
    const source = await session.requestHitTestSource?.mock.results[0]?.value;
    const other = new FakeSession();
    const frame = frameFor(
      other,
      new Map([[source, [hitResult(poseMatrix(new THREE.Vector3()))]]]),
    );
    hits.update(frame, reference);
    expect(frame.getHitTestResults).not.toHaveBeenCalled();
  });

  it('reports transient input hits per input source and pools them', async () => {
    const session = new FakeSession();
    const hits = createHitTest({ entityTypes: ['plane'] });
    expect(await hits.startTransient(asSession(session))).toBe(true);
    expect(session.requestHitTestSourceForTransientInput).toHaveBeenCalledWith({
      profile: 'generic-touchscreen',
      entityTypes: ['plane'],
    });
    const source = await session.requestHitTestSourceForTransientInput?.mock.results[0]?.value;
    const touch = inputSource('none');
    const raw = hitResult(poseMatrix(new THREE.Vector3(0, 0, -1)));
    const frame = frameFor(
      session,
      new Map(),
      new Map([[source, [{ inputSource: touch, results: [raw] }]]]),
    );
    hits.update(frame, reference);
    const hit = hits.result(touch);
    expect(hit?.raw).toBe(raw);
    expect(hits.result()).toBe(hit);
    expect(hits.reticle.visible).toBe(true);
    hits.update(frame, reference);
    expect(hits.result(touch)).toBe(hit);
    hits.update(frameFor(session, new Map()), reference);
    expect(hits.result(touch)).toBeNull();
    hits.stopTransient();
    expect(source.cancel).toHaveBeenCalled();
  });

  it('resolves transient requests false without the feature or after stop', async () => {
    const missing = new FakeSession();
    missing.requestHitTestSourceForTransientInput = undefined;
    expect(await createHitTest().startTransient(asSession(missing))).toBe(false);
    const session = new FakeSession();
    const pending = deferred<FakeSource>();
    session.requestHitTestSourceForTransientInput = vi.fn(() => pending.promise);
    const hits = createHitTest();
    const started = hits.startTransient(asSession(session), 'touch');
    hits.stop();
    const late = new FakeSource();
    pending.resolve(late);
    expect(await started).toBe(false);
    expect(late.cancel).toHaveBeenCalled();
  });

  it('dispose cancels every source, detaches listeners and frees the reticle', async () => {
    const session = new FakeSession();
    const remove = vi.spyOn(session, 'removeEventListener');
    const hits = createHitTest();
    const scene = new THREE.Scene();
    scene.add(hits.reticle);
    await hits.start(asSession(session), 'viewer');
    await hits.startTransient(asSession(session));
    const source = await session.requestHitTestSource?.mock.results[0]?.value;
    const transient = await session.requestHitTestSourceForTransientInput?.mock.results[0]?.value;
    hits.dispose();
    expect(source.cancel).toHaveBeenCalled();
    expect(transient.cancel).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('end', expect.any(Function));
    expect(remove).toHaveBeenCalledWith('inputsourceschange', expect.any(Function));
    expect(scene.children).toHaveLength(0);
    expect(await hits.start(asSession(session), 'viewer')).toBe(false);
  });
});
