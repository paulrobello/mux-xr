import { createAnchors } from '@par/xr-workspace';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeRigidTransform {
  constructor(
    readonly position: DOMPointInit,
    readonly orientation: DOMPointInit,
  ) {}
}

class FakeAnchor {
  readonly anchorSpace = {} as XRSpace;
  delete = vi.fn();
  requestPersistentHandle?: ReturnType<typeof vi.fn>;
  constructor(uuid?: string) {
    if (uuid) this.requestPersistentHandle = vi.fn(async () => uuid);
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

class FakeSession extends EventTarget {
  persistentAnchors?: string[];
  restorePersistentAnchor?: ReturnType<typeof vi.fn>;
  deletePersistentAnchor?: ReturnType<typeof vi.fn>;
  constructor(persistent: string[] | null = null) {
    super();
    if (persistent) {
      this.persistentAnchors = persistent;
      this.restorePersistentAnchor = vi.fn(async (uuid: string) => {
        if (!this.persistentAnchors?.includes(uuid))
          throw new DOMException('unknown', 'InvalidStateError');
        return new FakeAnchor();
      });
      this.deletePersistentAnchor = vi.fn(async () => {});
    }
  }
  end(): void {
    this.dispatchEvent(new Event('end'));
  }
}

const asSession = (session: FakeSession) => session as unknown as XRSession;
const reference = {} as XRReferenceSpace;
const space = {} as XRSpace;

function poses(map: Map<XRSpace, THREE.Matrix4>) {
  return vi.fn((target: XRSpace) => {
    const matrix = map.get(target);
    return matrix ? { transform: { matrix: new Float32Array(matrix.elements) } } : undefined;
  });
}

function makeFrame(
  session: FakeSession,
  options: {
    anchor?: FakeAnchor | Promise<FakeAnchor>;
    tracked?: Set<unknown>;
    poses?: Map<XRSpace, THREE.Matrix4>;
  } = {},
) {
  return {
    session,
    trackedAnchors: options.tracked,
    createAnchor: vi.fn(() =>
      options.anchor instanceof Promise
        ? options.anchor
        : Promise.resolve(options.anchor ?? new FakeAnchor()),
    ),
    getPose: poses(options.poses ?? new Map()),
  } as unknown as XRFrame & {
    createAnchor: ReturnType<typeof vi.fn>;
    getPose: ReturnType<typeof vi.fn>;
  };
}

function memoryStorage(initial: string[] = []) {
  let saved = [...initial];
  return {
    load: vi.fn(() => saved),
    save: vi.fn((uuids: string[]) => {
      saved = uuids;
    }),
    get saved() {
      return saved;
    },
  };
}

const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);

beforeEach(() => {
  vi.stubGlobal('XRRigidTransform', FakeRigidTransform);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createAnchors attach', () => {
  it('creates the anchor synchronously from a matrix pose in the given space', async () => {
    const session = new FakeSession();
    const frame = makeFrame(session);
    const anchors = createAnchors();
    const object = new THREE.Object3D();
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5);
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(1, 2, 3),
      rotation,
      new THREE.Vector3(1, 1, 1),
    );
    const attaching = anchors.attach(object, frame, { matrix }, space);
    expect(frame.createAnchor).toHaveBeenCalledTimes(1);
    const [transform, passedSpace] = frame.createAnchor.mock.calls[0] as [
      FakeRigidTransform,
      XRSpace,
    ];
    expect(passedSpace).toBe(space);
    expect(transform.position).toEqual({ x: 1, y: 2, z: 3 });
    expect(transform.orientation.y).toBeCloseTo(rotation.y);
    expect(transform.orientation.w).toBeCloseTo(rotation.w);
    const handle = await attaching;
    expect(handle?.object).toBe(object);
    expect(handle?.uuid).toBeNull();
    expect(handle?.tracked).toBe(false);
    expect(anchors.handle(object)).toBe(handle);
  });

  it('anchors to a hit-test result', async () => {
    const session = new FakeSession();
    const frame = makeFrame(session);
    const anchor = new FakeAnchor();
    const hit = {
      getPose: vi.fn(),
      createAnchor: vi.fn(async () => anchor),
    } as unknown as XRHitTestResult;
    const handle = await createAnchors().attach(new THREE.Object3D(), frame, hit, space);
    expect(hit.createAnchor).toHaveBeenCalled();
    expect(frame.createAnchor).not.toHaveBeenCalled();
    expect(handle?.anchor).toBe(anchor);
  });

  it('resolves null when anchors are unavailable', async () => {
    const session = new FakeSession();
    const object = new THREE.Object3D();
    const matrix = new THREE.Matrix4();
    const anchors = createAnchors();
    const noCreate = { session, getPose: vi.fn() } as unknown as XRFrame;
    expect(await anchors.attach(object, noCreate, { matrix }, space)).toBeNull();
    const rejecting = makeFrame(session);
    rejecting.createAnchor.mockImplementation(() =>
      Promise.reject(new DOMException('no', 'NotSupportedError')),
    );
    expect(await anchors.attach(object, rejecting, { matrix }, space)).toBeNull();
    const throwing = makeFrame(session);
    throwing.createAnchor.mockImplementation(() => {
      throw new Error('inactive frame');
    });
    expect(await anchors.attach(object, throwing, { matrix }, space)).toBeNull();
    const hit = { getPose: vi.fn() } as unknown as XRHitTestResult;
    expect(await anchors.attach(object, makeFrame(session), hit, space)).toBeNull();
    vi.stubGlobal('XRRigidTransform', undefined);
    expect(await anchors.attach(object, makeFrame(session), { matrix }, space)).toBeNull();
  });

  it.each([
    [
      'dispose',
      (anchors: ReturnType<typeof createAnchors>, _o: THREE.Object3D, _s: FakeSession) =>
        anchors.dispose(),
    ],
    [
      'detach',
      (anchors: ReturnType<typeof createAnchors>, o: THREE.Object3D) => void anchors.detach(o),
    ],
    [
      'session end',
      (_a: ReturnType<typeof createAnchors>, _o: THREE.Object3D, s: FakeSession) => s.end(),
    ],
  ])('deletes an anchor that resolves after %s', async (_name, interrupt) => {
    const session = new FakeSession();
    const pending = deferred<FakeAnchor>();
    const anchors = createAnchors();
    const object = new THREE.Object3D();
    const attaching = anchors.attach(
      object,
      makeFrame(session, { anchor: pending.promise }),
      { matrix: at(0, 0, 0) },
      space,
    );
    interrupt(anchors, object, session);
    const late = new FakeAnchor();
    pending.resolve(late);
    expect(await attaching).toBeNull();
    expect(late.delete).toHaveBeenCalled();
    expect(anchors.handle(object)).toBeNull();
  });

  it('keeps only the latest of two overlapping attaches', async () => {
    const session = new FakeSession();
    const first = deferred<FakeAnchor>();
    const anchors = createAnchors();
    const object = new THREE.Object3D();
    const a = anchors.attach(
      object,
      makeFrame(session, { anchor: first.promise }),
      { matrix: at(0, 0, 0) },
      space,
    );
    const second = new FakeAnchor();
    const b = anchors.attach(
      object,
      makeFrame(session, { anchor: second }),
      { matrix: at(1, 0, 0) },
      space,
    );
    const stale = new FakeAnchor();
    first.resolve(stale);
    expect(await a).toBeNull();
    expect((await b)?.anchor).toBe(second);
    expect(stale.delete).toHaveBeenCalled();
  });

  it('releases the previous anchor when an object is re-anchored', async () => {
    const session = new FakeSession(['old']);
    const storage = memoryStorage();
    const anchors = createAnchors({ storage });
    const object = new THREE.Object3D();
    const first = new FakeAnchor('old');
    await anchors.attach(
      object,
      makeFrame(session, { anchor: first }),
      { matrix: at(0, 0, 0) },
      space,
      { persist: true },
    );
    expect(storage.saved).toEqual(['old']);
    await anchors.attach(object, makeFrame(session), { matrix: at(1, 0, 0) }, space);
    expect(first.delete).toHaveBeenCalled();
    await vi.waitFor(() => expect(session.deletePersistentAnchor).toHaveBeenCalledWith('old'));
    expect(storage.saved).toEqual([]);
  });
});

describe('createAnchors persistence', () => {
  it('requests a persistent handle and stores it', async () => {
    const session = new FakeSession(['u1']);
    const storage = memoryStorage(['u0']);
    const anchors = createAnchors({ storage });
    const handle = await anchors.attach(
      new THREE.Object3D(),
      makeFrame(session, { anchor: new FakeAnchor('u1') }),
      { matrix: at(0, 0, 0) },
      space,
      { persist: true },
    );
    expect(handle?.uuid).toBe('u1');
    expect(storage.saved).toEqual(['u0', 'u1']);
    expect(anchors.persistent).toBe(true);
  });

  it('falls back to a plain anchor without persistence support', async () => {
    const session = new FakeSession();
    const storage = memoryStorage();
    const anchors = createAnchors({ storage });
    const plain = await anchors.attach(
      new THREE.Object3D(),
      makeFrame(session),
      { matrix: at(0, 0, 0) },
      space,
      {
        persist: true,
      },
    );
    expect(plain?.uuid).toBeNull();
    const rejecting = new FakeAnchor();
    rejecting.requestPersistentHandle = vi.fn(async () => {
      throw new DOMException('no', 'NotSupportedError');
    });
    const failed = await anchors.attach(
      new THREE.Object3D(),
      makeFrame(session, { anchor: rejecting }),
      { matrix: at(0, 0, 0) },
      space,
      { persist: true },
    );
    expect(failed?.uuid).toBeNull();
    expect(storage.save).not.toHaveBeenCalled();
    expect(anchors.persistent).toBe(false);
  });

  it('deletes the handle of an attach disposed while persisting', async () => {
    const session = new FakeSession(['late']);
    const storage = memoryStorage();
    const anchors = createAnchors({ storage });
    const anchor = new FakeAnchor();
    const handle = deferred<string>();
    anchor.requestPersistentHandle = vi.fn(() => handle.promise);
    const attaching = anchors.attach(
      new THREE.Object3D(),
      makeFrame(session, { anchor }),
      { matrix: at(0, 0, 0) },
      space,
      {
        persist: true,
      },
    );
    await vi.waitFor(() => expect(anchor.requestPersistentHandle).toHaveBeenCalled());
    anchors.dispose();
    handle.resolve('late');
    expect(await attaching).toBeNull();
    expect(anchor.delete).toHaveBeenCalled();
    expect(session.deletePersistentAnchor).toHaveBeenCalledWith('late');
    expect(storage.saved).toEqual([]);
  });

  it('restores a persistent anchor onto an object', async () => {
    const session = new FakeSession(['u1']);
    const storage = memoryStorage();
    const anchors = createAnchors({ storage });
    const object = new THREE.Object3D();
    const handle = await anchors.restore(asSession(session), 'u1', object);
    expect(session.restorePersistentAnchor).toHaveBeenCalledWith('u1');
    expect(handle?.uuid).toBe('u1');
    expect(anchors.handle(object)).toBe(handle);
    expect(storage.saved).toEqual(['u1']);
    expect(await anchors.restore(asSession(session), 'missing', new THREE.Object3D())).toBeNull();
    expect(
      await anchors.restore(asSession(new FakeSession()), 'u1', new THREE.Object3D()),
    ).toBeNull();
  });

  it('deletes a restored anchor that resolves after dispose', async () => {
    const session = new FakeSession(['u1']);
    const pending = deferred<FakeAnchor>();
    session.restorePersistentAnchor = vi.fn(() => pending.promise);
    const anchors = createAnchors();
    const restoring = anchors.restore(asSession(session), 'u1', new THREE.Object3D());
    anchors.dispose();
    const late = new FakeAnchor();
    pending.resolve(late);
    expect(await restoring).toBeNull();
    expect(late.delete).toHaveBeenCalled();
  });

  it('restores stored handles and prunes only ones the session rejects and does not list', async () => {
    const session = new FakeSession(['a', 'b', 'c']);
    const storage = memoryStorage(['a', 'b', 'gone', 'unresolved']);
    const anchors = createAnchors({ storage });
    const objects = new Map([
      ['a', new THREE.Object3D()],
      ['gone', new THREE.Object3D()],
    ]);
    const resolve = vi.fn((uuid: string) => objects.get(uuid) ?? null);
    expect(await anchors.restoreAll(asSession(session), resolve)).toBe(1);
    expect(resolve.mock.calls.map(([uuid]) => uuid)).toEqual(['a', 'b', 'gone', 'unresolved']);
    expect(storage.saved).toEqual(['a', 'b', 'unresolved']);
    expect(anchors.handle(objects.get('a') as THREE.Object3D)?.uuid).toBe('a');
  });

  it('keeps stored handles when the session lists no persistent anchors yet', async () => {
    const session = new FakeSession([]);
    const storage = memoryStorage(['a']);
    const anchors = createAnchors({ storage });
    expect(await anchors.restoreAll(asSession(session), () => new THREE.Object3D())).toBe(0);
    expect(storage.saved).toEqual(['a']);
  });

  it('restores from the session list without storage, and does nothing without support', async () => {
    const session = new FakeSession(['x', 'y']);
    const anchors = createAnchors();
    expect(await anchors.restoreAll(asSession(session), () => new THREE.Object3D())).toBe(2);
    expect(await anchors.restoreAll(asSession(new FakeSession()), () => new THREE.Object3D())).toBe(
      0,
    );
  });
});

describe('createAnchors detach', () => {
  it('deletes the anchor and keeps the persistent handle by default', async () => {
    const session = new FakeSession(['u1']);
    const storage = memoryStorage();
    const anchors = createAnchors({ storage });
    const object = new THREE.Object3D();
    const anchor = new FakeAnchor('u1');
    await anchors.attach(object, makeFrame(session, { anchor }), { matrix: at(0, 0, 0) }, space, {
      persist: true,
    });
    await anchors.detach(object);
    expect(anchor.delete).toHaveBeenCalled();
    expect(session.deletePersistentAnchor).not.toHaveBeenCalled();
    expect(storage.saved).toEqual(['u1']);
    expect(anchors.handle(object)).toBeNull();
  });

  it('forgets the persistent handle on request', async () => {
    const session = new FakeSession(['u1']);
    const storage = memoryStorage();
    const anchors = createAnchors({ storage });
    const object = new THREE.Object3D();
    await anchors.attach(
      object,
      makeFrame(session, { anchor: new FakeAnchor('u1') }),
      { matrix: at(0, 0, 0) },
      space,
      {
        persist: true,
      },
    );
    await anchors.detach(object, { forget: true });
    expect(session.deletePersistentAnchor).toHaveBeenCalledWith('u1');
    expect(storage.saved).toEqual([]);
  });

  it('survives an anchor whose delete throws', async () => {
    const session = new FakeSession();
    const anchors = createAnchors();
    const object = new THREE.Object3D();
    const anchor = new FakeAnchor();
    anchor.delete.mockImplementation(() => {
      throw new DOMException('gone', 'InvalidStateError');
    });
    await anchors.attach(object, makeFrame(session, { anchor }), { matrix: at(0, 0, 0) }, space);
    await expect(anchors.detach(object)).resolves.toBeUndefined();
  });
});

describe('createAnchors update', () => {
  it('poses a root object in reference space and keeps its scale', async () => {
    const session = new FakeSession();
    const anchors = createAnchors();
    const object = new THREE.Object3D();
    object.scale.setScalar(2);
    const anchor = new FakeAnchor();
    await anchors.attach(object, makeFrame(session, { anchor }), { matrix: at(0, 0, 0) }, space);
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1);
    const pose = new THREE.Matrix4().compose(
      new THREE.Vector3(1, 2, 3),
      rotation,
      new THREE.Vector3(1, 1, 1),
    );
    anchors.update(
      makeFrame(session, {
        tracked: new Set([anchor]),
        poses: new Map([[anchor.anchorSpace, pose]]),
      }),
      reference,
    );
    expect(object.position.toArray()).toEqual([1, 2, 3]);
    expect(object.quaternion.angleTo(rotation)).toBeCloseTo(0);
    expect(object.scale.toArray()).toEqual([2, 2, 2]);
    expect(object.matrix.elements[12]).toBe(1);
    expect(anchors.isTracked(object)).toBe(true);
    expect(anchors.handle(object)?.tracked).toBe(true);
  });

  it('converts the world pose into the parent space', async () => {
    const session = new FakeSession();
    const anchors = createAnchors();
    const scene = new THREE.Scene();
    const parent = new THREE.Group();
    parent.position.set(10, 0, 0);
    parent.rotation.y = Math.PI / 2;
    scene.add(parent);
    const object = new THREE.Object3D();
    parent.add(object);
    const anchor = new FakeAnchor();
    await anchors.attach(object, makeFrame(session, { anchor }), { matrix: at(0, 0, 0) }, space);
    anchors.update(
      makeFrame(session, { poses: new Map([[anchor.anchorSpace, at(10, 1, -2)]]) }),
      reference,
    );
    scene.updateMatrixWorld(true);
    const world = object.getWorldPosition(new THREE.Vector3());
    expect(world.x).toBeCloseTo(10);
    expect(world.y).toBeCloseTo(1);
    expect(world.z).toBeCloseTo(-2);
    expect(object.position.x).toBeCloseTo(2);
  });

  it('marks anchors missing from trackedAnchors untracked and keeps the last pose', async () => {
    const session = new FakeSession();
    const anchors = createAnchors();
    const object = new THREE.Object3D();
    const anchor = new FakeAnchor();
    await anchors.attach(object, makeFrame(session, { anchor }), { matrix: at(0, 0, 0) }, space);
    const posesMap = new Map([[anchor.anchorSpace, at(1, 1, 1)]]);
    anchors.update(makeFrame(session, { tracked: new Set([anchor]), poses: posesMap }), reference);
    expect(anchors.isTracked(object)).toBe(true);
    const lost = makeFrame(session, {
      tracked: new Set(),
      poses: new Map([[anchor.anchorSpace, at(5, 5, 5)]]),
    });
    anchors.update(lost, reference);
    expect(anchors.isTracked(object)).toBe(false);
    expect(lost.getPose).not.toHaveBeenCalled();
    expect(object.position.toArray()).toEqual([1, 1, 1]);
    anchors.update(makeFrame(session, { tracked: new Set([anchor]), poses: posesMap }), reference);
    expect(anchors.isTracked(object)).toBe(true);
    anchors.update(makeFrame(session, { tracked: new Set([anchor]) }), reference);
    expect(anchors.isTracked(object)).toBe(false);
  });

  it('forgets anchors when the session ends, keeping storage and the last pose', async () => {
    const session = new FakeSession(['u1']);
    const storage = memoryStorage();
    const anchors = createAnchors({ storage });
    const object = new THREE.Object3D();
    const anchor = new FakeAnchor('u1');
    await anchors.attach(object, makeFrame(session, { anchor }), { matrix: at(0, 0, 0) }, space, {
      persist: true,
    });
    const frame = makeFrame(session, { poses: new Map([[anchor.anchorSpace, at(3, 0, 0)]]) });
    anchors.update(frame, reference);
    session.end();
    expect(anchors.isTracked(object)).toBe(false);
    expect(anchors.handle(object)).toBeNull();
    expect(anchors.persistent).toBe(false);
    expect(storage.saved).toEqual(['u1']);
    expect(object.position.x).toBe(3);
  });

  it('ignores frames from another session', async () => {
    const session = new FakeSession();
    const anchors = createAnchors();
    const object = new THREE.Object3D();
    const anchor = new FakeAnchor();
    await anchors.attach(object, makeFrame(session, { anchor }), { matrix: at(0, 0, 0) }, space);
    const other = makeFrame(new FakeSession(), {
      poses: new Map([[anchor.anchorSpace, at(1, 0, 0)]]),
    });
    anchors.update(other, reference);
    expect(other.getPose).not.toHaveBeenCalled();
  });

  it('dispose deletes every anchor and removes session listeners', async () => {
    const session = new FakeSession();
    const remove = vi.spyOn(session, 'removeEventListener');
    const anchors = createAnchors();
    const anchor = new FakeAnchor();
    const object = new THREE.Object3D();
    await anchors.attach(object, makeFrame(session, { anchor }), { matrix: at(0, 0, 0) }, space);
    anchors.dispose();
    expect(anchor.delete).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('end', expect.any(Function));
    expect(anchors.handle(object)).toBeNull();
    expect(
      await anchors.attach(object, makeFrame(session), { matrix: at(0, 0, 0) }, space),
    ).toBeNull();
  });
});
