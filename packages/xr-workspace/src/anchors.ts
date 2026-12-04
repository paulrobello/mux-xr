import * as THREE from 'three';

export interface AnchorStorage {
  load(): string[];
  save(uuids: string[]): void;
}

export interface AnchorsOptions {
  /** Keeps persistent anchor handles across sessions, for example in localStorage. */
  storage?: AnchorStorage;
}

export interface AnchorAttachOptions {
  /** Requests a persistent handle and records it in storage. Ignored where unsupported. */
  persist?: boolean;
}

export interface AnchorHandle {
  readonly object: THREE.Object3D;
  readonly anchor: XRAnchor;
  /** The persistent handle, or null when the anchor is not persistent. */
  readonly uuid: string | null;
  /** As of the last `update`. False until the first update that locates the anchor. */
  readonly tracked: boolean;
}

export interface Anchors {
  /**
   * Anchors `object` at `pose` in `space`, or at a hit-test result. Call it inside the frame
   * callback that produced `frame`. An object already anchored has its old anchor released,
   * persistent handle included. Resolves null when the session lacks anchors, the request fails,
   * or the object is detached, re-attached, disposed or its session ends before it settles.
   */
  attach(
    object: THREE.Object3D,
    frame: XRFrame,
    pose: { matrix: THREE.Matrix4 } | XRHitTestResult,
    space: XRSpace,
    options?: AnchorAttachOptions,
  ): Promise<AnchorHandle | null>;
  restore(session: XRSession, uuid: string, object: THREE.Object3D): Promise<AnchorHandle | null>;
  /**
   * Restores every stored handle (or, without storage, every handle the session knows) for which
   * `resolve` returns an object. A stored handle is dropped only when its restore fails and the
   * session lists other persistent anchors but not this one. Resolves the number restored.
   */
  restoreAll(session: XRSession, resolve: (uuid: string) => THREE.Object3D | null): Promise<number>;
  /** Deletes the anchor. With `forget`, also deletes its persistent handle and stored uuid. */
  detach(object: THREE.Object3D, options?: { forget?: boolean }): Promise<void>;
  /** Poses each tracked object in its parent's space. Untracked objects keep their last pose. */
  update(frame: XRFrame, referenceSpace: XRReferenceSpace): void;
  isTracked(object: THREE.Object3D): boolean;
  handle(object: THREE.Object3D): AnchorHandle | null;
  /** The most recent session supports restoring persistent anchors. */
  readonly persistent: boolean;
  dispose(): void;
}

interface Entry {
  object: THREE.Object3D;
  anchor: XRAnchor;
  uuid: string | null;
  tracked: boolean;
  session: XRSession;
}

function isHitTestResult(
  pose: { matrix: THREE.Matrix4 } | XRHitTestResult,
): pose is XRHitTestResult {
  return typeof (pose as XRHitTestResult).getPose === 'function';
}

function deleteAnchor(anchor: XRAnchor): void {
  try {
    anchor.delete();
  } catch {}
}

export function createAnchors(options: AnchorsOptions = {}): Anchors {
  const { storage } = options;
  const entries = new Map<THREE.Object3D, Entry>();
  const generations = new Map<THREE.Object3D, number>();
  const sessions = new Map<XRSession, () => void>();
  const ended = new WeakSet<XRSession>();
  const scratchMatrix = new THREE.Matrix4();
  const scratchParent = new THREE.Matrix4();
  const scratchPosition = new THREE.Vector3();
  const scratchQuaternion = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  let stored: string[] | null = null;
  let current: XRSession | null = null;
  let disposed = false;

  function storedUuids(): string[] {
    if (stored) return stored;
    try {
      stored = storage ? [...storage.load()] : [];
    } catch {
      stored = [];
    }
    return stored;
  }

  function saveStored(next: string[]): void {
    stored = next;
    try {
      storage?.save([...next]);
    } catch {}
  }

  function remember(uuid: string): void {
    if (!storage || storedUuids().includes(uuid)) return;
    saveStored([...storedUuids(), uuid]);
  }

  function forgetStored(uuids: readonly string[]): void {
    if (!storage) return;
    const next = storedUuids().filter((uuid) => !uuids.includes(uuid));
    if (next.length !== storedUuids().length) saveStored(next);
  }

  function bump(object: THREE.Object3D): number {
    const generation = (generations.get(object) ?? 0) + 1;
    generations.set(object, generation);
    return generation;
  }

  function watch(session: XRSession): void {
    current = session;
    if (sessions.has(session) || ended.has(session)) return;
    const onEnd = (): void => {
      ended.add(session);
      sessions.get(session)?.();
      sessions.delete(session);
      if (current === session) current = null;
      for (const [object, entry] of entries)
        if (entry.session === session) {
          entries.delete(object);
          bump(object);
        }
    };
    session.addEventListener('end', onEnd);
    sessions.set(session, () => session.removeEventListener('end', onEnd));
  }

  function live(object: THREE.Object3D, generation: number, session: XRSession): boolean {
    return !disposed && !ended.has(session) && generations.get(object) === generation;
  }

  async function forgetPersistent(session: XRSession, uuid: string): Promise<void> {
    forgetStored([uuid]);
    try {
      await session.deletePersistentAnchor?.(uuid);
    } catch {}
  }

  async function release(entry: Entry, forget: boolean): Promise<void> {
    deleteAnchor(entry.anchor);
    if (forget && entry.uuid) await forgetPersistent(entry.session, entry.uuid);
  }

  function register(
    object: THREE.Object3D,
    anchor: XRAnchor,
    uuid: string | null,
    session: XRSession,
  ): Entry {
    const previous = entries.get(object);
    const entry: Entry = { object, anchor, uuid, tracked: false, session };
    entries.set(object, entry);
    if (previous) void release(previous, previous.uuid !== uuid);
    if (uuid) remember(uuid);
    return entry;
  }

  async function restore(
    session: XRSession,
    uuid: string,
    object: THREE.Object3D,
  ): Promise<AnchorHandle | null> {
    if (disposed || typeof session.restorePersistentAnchor !== 'function') return null;
    watch(session);
    const generation = bump(object);
    let anchor: XRAnchor;
    try {
      anchor = await session.restorePersistentAnchor(uuid);
    } catch {
      return null;
    }
    if (!live(object, generation, session)) {
      deleteAnchor(anchor);
      return null;
    }
    return register(object, anchor, uuid, session);
  }

  return {
    async attach(object, frame, pose, space, attachOptions = {}) {
      if (disposed) return null;
      const session = frame.session;
      let creating: Promise<XRAnchor> | undefined;
      try {
        if (isHitTestResult(pose)) {
          creating = pose.createAnchor?.();
        } else if (
          typeof frame.createAnchor === 'function' &&
          typeof XRRigidTransform === 'function'
        ) {
          pose.matrix.decompose(scratchPosition, scratchQuaternion, scratchScale);
          const { x, y, z } = scratchPosition;
          const q = scratchQuaternion;
          creating = frame.createAnchor(
            new XRRigidTransform({ x, y, z }, { x: q.x, y: q.y, z: q.z, w: q.w }),
            space,
          );
        }
      } catch {
        return null;
      }
      if (!creating) return null;
      watch(session);
      const generation = bump(object);
      let anchor: XRAnchor;
      try {
        anchor = await creating;
      } catch {
        return null;
      }
      if (!live(object, generation, session)) {
        deleteAnchor(anchor);
        return null;
      }
      let uuid: string | null = null;
      if (attachOptions.persist && typeof anchor.requestPersistentHandle === 'function') {
        try {
          uuid = await anchor.requestPersistentHandle();
        } catch {}
        if (!live(object, generation, session)) {
          deleteAnchor(anchor);
          if (uuid) await forgetPersistent(session, uuid);
          return null;
        }
      }
      return register(object, anchor, uuid, session);
    },
    restore,
    async restoreAll(session, resolve) {
      if (disposed || typeof session.restorePersistentAnchor !== 'function') return 0;
      const known = session.persistentAnchors ? Array.from(session.persistentAnchors) : [];
      const uuids = storage ? [...storedUuids()] : known;
      const restored = await Promise.all(
        uuids.map(async (uuid) => {
          const object = resolve(uuid);
          if (!object) return null;
          const handle = await restore(session, uuid, object);
          if (!handle && known.length > 0 && !known.includes(uuid)) forgetStored([uuid]);
          return handle;
        }),
      );
      return restored.filter((handle) => handle !== null).length;
    },
    async detach(object, detachOptions = {}) {
      bump(object);
      const entry = entries.get(object);
      if (!entry) return;
      entries.delete(object);
      await release(entry, detachOptions.forget === true);
    },
    update(frame, referenceSpace) {
      if (disposed) return;
      if (!ended.has(frame.session)) current = frame.session;
      const tracked = frame.trackedAnchors;
      for (const entry of entries.values()) {
        if (entry.session !== frame.session) continue;
        const pose =
          !tracked || tracked.has(entry.anchor)
            ? frame.getPose(entry.anchor.anchorSpace, referenceSpace)
            : undefined;
        entry.tracked = pose !== undefined;
        if (!pose) continue;
        const { object } = entry;
        scratchMatrix.fromArray(pose.transform.matrix);
        if (object.parent) {
          object.parent.updateWorldMatrix(true, false);
          scratchMatrix.premultiply(scratchParent.copy(object.parent.matrixWorld).invert());
        }
        scratchMatrix.decompose(object.position, object.quaternion, scratchScale);
        object.updateMatrix();
        object.matrixWorldNeedsUpdate = true;
      }
    },
    isTracked(object) {
      return entries.get(object)?.tracked ?? false;
    },
    handle(object) {
      return entries.get(object) ?? null;
    },
    get persistent() {
      return current !== null && typeof current.restorePersistentAnchor === 'function';
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of entries.values()) deleteAnchor(entry.anchor);
      entries.clear();
      for (const detach of sessions.values()) detach();
      sessions.clear();
      current = null;
    },
  };
}
