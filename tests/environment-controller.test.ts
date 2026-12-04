import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  createEnvironmentController,
  createFrameUpdaters,
  type EnvironmentInstance,
} from '../packages/xr-workspace/src/environment';

function world(setAccent?: (accent: THREE.Color | null) => void): EnvironmentInstance {
  return { root: new THREE.Group(), floorY: 0, update: vi.fn(), dispose: vi.fn(), setAccent };
}

describe('environment controller', () => {
  it('keeps the showing world when the next factory throws', () => {
    const scene = new THREE.Scene();
    const a = world();
    const onError = vi.fn();
    const controller = createEnvironmentController(
      scene,
      {
        a: () => a,
        b: () => {
          throw new Error('broken');
        },
      },
      onError,
    );
    controller.select('a');
    expect(controller.select('b')).toBe(a);
    expect(scene.children).toEqual([a.root]);
    expect(a.dispose).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith('b', expect.any(Error));
  });

  it('retries a failed world after the environment is disabled and enabled again', () => {
    const scene = new THREE.Scene();
    const b = world();
    const factory = vi
      .fn<() => EnvironmentInstance>()
      .mockImplementationOnce(() => {
        throw new Error('first try');
      })
      .mockImplementation(() => b);
    const controller = createEnvironmentController(scene, { b: factory }, vi.fn());
    expect(controller.select('b')).toBeNull();
    expect(controller.select('b')).toBeNull();
    expect(factory).toHaveBeenCalledTimes(1);
    controller.select('b', { enabled: false });
    expect(controller.select('b')).toBe(b);
    expect(scene.children).toEqual([b.root]);
  });

  it('retints a world in place instead of rebuilding it', () => {
    const scene = new THREE.Scene();
    const setAccent = vi.fn();
    const instance = world(setAccent);
    const factory = vi.fn(() => instance);
    const controller = createEnvironmentController(scene, { a: factory });
    controller.select('a', { accentColor: '#ff0000' });
    expect(controller.select('a', { accentColor: '#00ff00' })).toBe(instance);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(instance.dispose).not.toHaveBeenCalled();
    expect(setAccent).toHaveBeenLastCalledWith(new THREE.Color('#00ff00'));
    controller.select('a', { accentColor: '#00ff00' });
    expect(setAccent).toHaveBeenCalledTimes(1);
    controller.select('a', { accentColor: '' });
    expect(setAccent).toHaveBeenLastCalledWith(null);
  });

  it('builds a lazily loaded world before releasing the current one', async () => {
    const scene = new THREE.Scene();
    const a = world();
    const onMount = vi.fn();
    const controller = createEnvironmentController(
      scene,
      {
        a: () => a,
        b: {
          load: async () => () => {
            throw new Error('broken');
          },
        },
      },
      vi.fn(),
      onMount,
    );
    controller.select('a');
    expect(controller.select('b')).toBe(a);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(scene.children).toEqual([a.root]);
    expect(a.dispose).not.toHaveBeenCalled();
    expect(onMount).not.toHaveBeenCalled();
  });
});

describe('frame updaters', () => {
  it('runs the remaining updaters when one unregisters during the frame', () => {
    const updaters = createFrameUpdaters();
    const calls: string[] = [];
    let removeFirst = (): void => undefined;
    removeFirst = updaters.register(() => {
      calls.push('first');
      removeFirst();
    });
    updaters.register(() => calls.push('second'));
    updaters.update(0.016);
    updaters.update(0.016);
    expect(calls).toEqual(['first', 'second', 'second']);
  });

  it('runs an updater registered during a frame from the next frame', () => {
    const updaters = createFrameUpdaters();
    const calls: string[] = [];
    updaters.register(() => {
      calls.push('first');
      updaters.register(() => calls.push('late'));
    });
    updaters.update(0.016);
    expect(calls).toEqual(['first']);
  });
});
