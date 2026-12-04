import type * as THREE from 'three';
import { accentColorOrNull, resolveEnvironmentAccent, type WorkspaceColors } from './accent-colors';
import { ENVIRONMENT_LOADERS } from './environments/loaders';

type EnvironmentUpdater = (deltaSeconds: number) => void;

/** The per-frame updaters that one scene's host drives. */
export interface FrameUpdaters {
  /** Adds an updater; returns its removal. */
  register(updater: EnvironmentUpdater): () => void;
  /** Runs every registered updater, in registration order. */
  update(deltaSeconds: number): void;
}

export function createFrameUpdaters(): FrameUpdaters {
  const updaters = new Set<EnvironmentUpdater>();
  // A snapshot rebuilt on register and unregister, so a frame never allocates and an updater that
  // unregisters mid-frame cannot skip the ones after it.
  let snapshot: readonly EnvironmentUpdater[] = [];
  return {
    register(updater) {
      updaters.add(updater);
      snapshot = [...updaters];
      return () => {
        if (updaters.delete(updater)) snapshot = [...updaters];
      };
    },
    update(deltaSeconds) {
      for (const each of snapshot) each(deltaSeconds);
    },
  };
}

export interface EnvironmentInstance {
  root: THREE.Group;
  update(deltaSeconds: number): void;
  dispose(): void;
  floorY: number;
  /**
   * Retints the world in place; null restores its authored accent. A world that ignores the accent
   * implements it as a no-op. Without it the controller rebuilds the world on an accent change.
   */
  setAccent?(accent: THREE.Color | null): void;
}

/** Builds an environment; `accent` retints its accent glows, null keeps the authored cyan. */
export type EnvironmentFactory = (accent: THREE.Color | null) => EnvironmentInstance;
export type EnvironmentFactories = Partial<Record<string, EnvironmentFactory>>;

/** An environment whose code is fetched on first use, so it stays out of the entry bundle. */
export interface LazyEnvironment {
  load(): Promise<EnvironmentFactory>;
}
/** One selectable world: a factory ready now, or a loader that resolves one. */
export type EnvironmentSource = EnvironmentFactory | LazyEnvironment;
export type EnvironmentSources = Partial<Record<string, EnvironmentSource>>;

export { ENVIRONMENT_LOADERS };

export interface EnvironmentSelection
  extends Pick<WorkspaceColors, 'accentColor' | 'environmentAccentColor'> {
  enabled?: boolean;
}

export interface EnvironmentController {
  /**
   * Switches to world `id`, or to none for null, a disabled selection or an unknown id. Returns the
   * mounted environment. A world whose code is not loaded yet leaves the current one mounted and
   * returns it; `onMount` reports the new one once it has replaced it. A failed build keeps the
   * world that was showing. The same world with a new accent is retinted through `setAccent` when
   * it has one. For passthrough, select with `enabled: false`: in an `alpha-blend` session
   * Three.js already clears to transparent, but a mounted world or a texture `scene.background`
   * would still cover the camera feed.
   */
  select(id: string | null, options?: EnvironmentSelection): EnvironmentInstance | null;
  update(deltaSeconds: number): void;
  dispose(): void;
}

const isFactory = (source: EnvironmentSource): source is EnvironmentFactory =>
  typeof source === 'function';

/** Mounts one environment at a time. The host drives its frame updates. */
export function createEnvironmentController(
  parent: THREE.Object3D,
  sources: EnvironmentSources = ENVIRONMENT_LOADERS,
  onError = (id: string, error: unknown): void =>
    console.warn(`Environment ${id} unavailable.`, error),
  onMount: (instance: EnvironmentInstance, id: string) => void = () => undefined,
): EnvironmentController {
  let active: { id: string; accent: string; instance: EnvironmentInstance } | null = null;
  let failedId: string | null = null;
  let disposed = false;
  // A later select supersedes a load still in flight: its result is cached but never mounted.
  let generation = 0;
  const loaded = new Map<string, EnvironmentFactory>();
  const loading = new Map<string, Promise<EnvironmentFactory>>();
  const release = (): void => {
    if (!active) return;
    const { instance } = active;
    active = null;
    parent.remove(instance.root);
    instance.dispose();
  };
  // Builds before releasing, so a throwing factory leaves the previous world showing.
  const mount = (
    id: string,
    accent: string,
    factory: EnvironmentFactory,
  ): EnvironmentInstance | null => {
    let instance: EnvironmentInstance;
    try {
      instance = factory(accentColorOrNull(accent));
    } catch (error) {
      failedId = id;
      onError(id, error);
      return null;
    }
    release();
    instance.root.visible = true;
    parent.add(instance.root);
    active = { id, accent, instance };
    return instance;
  };
  const load = (id: string, source: LazyEnvironment): Promise<EnvironmentFactory> => {
    let pending = loading.get(id);
    if (!pending) {
      pending = source.load().then(
        (factory) => {
          loaded.set(id, factory);
          loading.delete(id);
          return factory;
        },
        (error: unknown) => {
          loading.delete(id);
          throw error;
        },
      );
      loading.set(id, pending);
    }
    return pending;
  };
  return {
    select(id, options = {}) {
      if (disposed) return null;
      if (failedId !== id) failedId = null;
      const source = id !== null && Object.hasOwn(sources, id) ? sources[id] : undefined;
      if (id === null || options.enabled === false || !source) {
        generation += 1;
        failedId = null;
        release();
        return null;
      }
      // A failed load keeps the world that was showing until the mode changes.
      if (failedId === id) return active?.instance ?? null;
      const accent = resolveEnvironmentAccent(options);
      generation += 1;
      if (active?.id === id) {
        if (active.accent === accent) return active.instance;
        const { instance } = active;
        if (instance.setAccent) {
          instance.setAccent(accentColorOrNull(accent));
          active.accent = accent;
          return instance;
        }
      }
      const factory = isFactory(source) ? source : loaded.get(id);
      if (factory) return mount(id, accent, factory) ?? active?.instance ?? null;
      const mine = generation;
      load(id, source as LazyEnvironment).then(
        (resolved) => {
          if (disposed || mine !== generation) return;
          const instance = mount(id, accent, resolved);
          if (instance) onMount(instance, id);
        },
        (error: unknown) => {
          if (disposed || mine !== generation) return;
          failedId = id;
          onError(id, error);
        },
      );
      return active?.instance ?? null;
    },
    update(deltaSeconds) {
      active?.instance.update(deltaSeconds);
    },
    dispose() {
      disposed = true;
      generation += 1;
      release();
    },
  };
}
