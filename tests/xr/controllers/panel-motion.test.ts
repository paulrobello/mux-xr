import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPanelMotion, type PanelMotionDeps } from '../../../src/xr/controllers/panel-motion';

const makeDeps = () => {
  const panels = new Map<string, { root: THREE.Group }>();
  const drags = new Map<THREE.Group, { object: THREE.Group }>();
  const focusActive = vi.fn((): boolean => false);
  const deps = { panels: vi.fn(() => panels), dragStates: vi.fn(() => drags), focusActive };
  return { deps: deps as unknown as PanelMotionDeps, panels, drags, refs: { focusActive } };
};

const target = (position: [number, number, number], scale = 1) => ({
  position: new THREE.Vector3(...position),
  quaternion: new THREE.Quaternion(),
  scale,
});

describe('panel-motion controller', () => {
  let env: ReturnType<typeof makeDeps>;
  beforeEach(() => {
    env = makeDeps();
  });

  it('tweens the root toward the target and lands the callback', () => {
    const motion = createPanelMotion(env.deps);
    const root = new THREE.Group();
    root.position.set(9, 9, 9);
    env.panels.set('p1', { root });
    let landed = 0;
    motion.start('p1', root, target([0.2, 1.5, -1.2]), {
      onLand: () => {
        landed += 1;
      },
    });
    motion.update(0.175);
    expect(root.position.x).toBeCloseTo(4.6, 4);
    expect(landed).toBe(0);
    motion.update(0.5);
    expect(root.position.x).toBeCloseTo(0.2, 4);
    expect(landed).toBe(1);
    motion.update(0.5);
    expect(root.position.x).toBeCloseTo(0.2, 4);
    expect(landed).toBe(1);
  });

  it('a later start for the same panel replaces the in-flight motion', () => {
    const motion = createPanelMotion(env.deps);
    const root = new THREE.Group();
    root.position.set(9, 9, 9);
    env.panels.set('p1', { root });
    motion.start('p1', root, target([0.2, 1.5, -1.2]));
    motion.update(0.1);
    motion.start('p1', root, target([-0.5, 1.1, -0.8]));
    motion.update(0.5);
    expect(root.position.x).toBeCloseTo(-0.5, 4);
  });

  it('a grab during the tween cancels at the interruption pose with no resume', () => {
    const motion = createPanelMotion(env.deps);
    const root = new THREE.Group();
    root.position.set(9, 9, 9);
    env.panels.set('p1', { root });
    motion.start('p1', root, target([0.2, 1.5, -1.2]));
    motion.update(0.1);
    const held = root.position.clone();
    env.drags.set(new THREE.Group(), { object: root });
    motion.update(0.2);
    env.drags.clear();
    motion.update(0.2);
    expect(root.position.distanceTo(held)).toBeLessThan(1e-9);
  });

  it('a removed panel drops its motion silently', () => {
    const motion = createPanelMotion(env.deps);
    const root = new THREE.Group();
    env.panels.set('p1', { root });
    motion.start('p1', root, target([0.2, 1.5, -1.2]));
    env.panels.delete('p1');
    motion.update(0.1);
    const held = root.position.clone();
    motion.update(0.2);
    expect(root.position.distanceTo(held)).toBeLessThan(1e-9);
    expect(() => motion.update(0.5)).not.toThrow();
  });

  it('focus mode swallows the motion so it lands instantly elsewhere', () => {
    env.refs.focusActive.mockReturnValue(true);
    const motion = createPanelMotion(env.deps);
    const root = new THREE.Group();
    root.position.set(9, 9, 9);
    env.panels.set('p1', { root });
    motion.start('p1', root, target([0.2, 1.5, -1.2]));
    motion.update(0.5);
    expect(root.position.x).toBe(9);
  });

  it('cancel stops one motion without landing its callback', () => {
    const motion = createPanelMotion(env.deps);
    const root = new THREE.Group();
    root.position.set(9, 9, 9);
    env.panels.set('p1', { root });
    let landed = false;
    motion.start('p1', root, target([0.2, 1.5, -1.2]), {
      duration: 5,
      onLand: () => {
        landed = true;
      },
    });
    motion.update(0.1);
    const held = root.position.clone();
    motion.cancel('p1');
    motion.update(0.5);
    expect(root.position.distanceTo(held)).toBeLessThan(1e-9);
    expect(landed).toBe(false);
  });

  it('cancelAll stops every scheduled write', () => {
    const motion = createPanelMotion(env.deps);
    const root = new THREE.Group();
    root.position.set(9, 9, 9);
    env.panels.set('p1', { root });
    motion.start('p1', root, target([0.2, 1.5, -1.2]));
    motion.update(0.05);
    const held = root.position.clone();
    motion.cancelAll();
    motion.update(0.5);
    expect(root.position.distanceTo(held)).toBeLessThan(1e-9);
  });
});
