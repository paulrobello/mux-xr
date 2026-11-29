import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaneDescriptor } from '../../../src/contracts';
import {
  createNamedLayoutsStore,
  type NamedLayoutsStore,
} from '../../../src/stores/named-layouts-store';
import { applyUIPose, type SavedUIPose } from '../../../src/stores/ui-poses';
import {
  createNamedLayouts,
  type NamedLayoutsDeps,
} from '../../../src/xr/controllers/named-layouts';
import { createPanelMotion } from '../../../src/xr/controllers/panel-motion';
import type { TerminalPanel } from '../../../src/xr/scene';

const descriptor = (id: string, windowId = 'w1'): PaneDescriptor => ({
  id,
  workspaceId: 'ws',
  sessionId: 's1',
  windowId,
  workspaceName: 'WS',
  sessionName: 'S',
  windowName: 'W',
  title: `Pane ${id}`,
});

const makePanel = (id: string, position: [number, number, number]): TerminalPanel =>
  ({
    id,
    root: (() => {
      const group = new THREE.Group();
      group.position.set(...position);
      return group;
    })(),
    surface: { pane: descriptor(id) },
    texture: new THREE.Texture(),
    width: 1.42,
    height: 0.8,
  }) as unknown as TerminalPanel;

const makeDeps = () => {
  const applied = new Map<string, { position: [number, number, number] }>();
  const recorded = new Map<string, { position: [number, number, number] }>();
  const settled: string[] = [];
  const zooms = new Map<string, number>();
  const opacities = new Map<string, number>();
  const backgrounds: string[] = [];
  const panelsRef = new Map<string, TerminalPanel>();
  const dragsRef = new Map<THREE.Group, { object: THREE.Group }>();
  const focusActive = vi.fn((): boolean => false);
  const harness = {
    store: createNamedLayoutsStore(localStorage) as NamedLayoutsStore,
    serverKey: vi.fn((): string | null => 'ws://streamer'),
    panels: vi.fn(() => panelsRef),
    capturePose: vi.fn((panel: TerminalPanel) => ({
      position: [panel.root.position.x, panel.root.position.y, panel.root.position.z] as [
        number,
        number,
        number,
      ],
      quaternion: [0, 0, 0, 1] as [number, number, number, number],
      scale: 1,
    })),
    applyPose: vi.fn((id: string, pose: SavedUIPose) => {
      const panel = panelsRef.get(id);
      if (panel) applyUIPose(panel.root, pose, [0.3, 1.8], 100);
      applied.set(id, { position: [...pose.position] as [number, number, number] });
    }),
    recordPose: vi.fn((id: string) => {
      recorded.set(id, { position: [0, 0, 0] });
    }),
    settlePose: vi.fn((id: string) => {
      settled.push(id);
    }),
    motion: createPanelMotion({
      panels: () => panelsRef,
      dragStates: () => dragsRef,
      focusActive: () => focusActive(),
    }),
    focusActive,
    fontZoomOf: vi.fn((panel: TerminalPanel) => Number(panel.root.userData.fontZoom ?? 1)),
    applyFontZoom: vi.fn((panel: TerminalPanel, zoom: number) => {
      zooms.set(panel.id, zoom);
      panel.root.userData.fontZoom = zoom;
    }),
    glassOpacityOf: vi.fn(() => 1),
    applyGlassOpacity: vi.fn((id: string, value: number) => {
      opacities.set(id, value);
    }),
    background: vi.fn((): string | null => backgrounds.at(-1) ?? 'hangar'),
    setBackground: vi.fn((mode: string) => {
      backgrounds.push(mode);
    }),
    scene: new THREE.Scene(),
    createPlaceholderLabel: vi.fn((text: string) => {
      const label = new THREE.Group();
      label.userData.labelText = text;
      return label;
    }),
    disposeObject: vi.fn(),
    refreshArrange: vi.fn(),
    notify: vi.fn(),
  };
  return {
    harness,
    applied,
    recorded,
    settled,
    zooms,
    opacities,
    backgrounds,
    panelsRef,
    dragsRef,
  };
};

type Harness = ReturnType<typeof makeDeps>;

const poseOf = (group: THREE.Object3D): [number, number, number] => [
  group.position.x,
  group.position.y,
  group.position.z,
];

const expectPoseNear = (group: THREE.Object3D, target: [number, number, number]): void => {
  const [x, y, z] = poseOf(group);
  expect(x).toBeCloseTo(target[0], 4);
  expect(y).toBeCloseTo(target[1], 4);
  expect(z).toBeCloseTo(target[2], 4);
};

describe('named-layouts controller', () => {
  let env: Harness;
  beforeEach(() => {
    localStorage.clear();
    env = makeDeps();
  });

  it('refuses to save without a server key, with an invalid name, or with no panels', () => {
    const deps = env.harness as unknown as NamedLayoutsDeps;
    const controller = createNamedLayouts(deps);
    env.panelsRef.set('p1', makePanel('p1', [0, 1.5, -1.5]));
    env.harness.serverKey.mockReturnValue(null);
    expect(controller.saveCurrentLayout('Wall')).toBe(false);
    env.harness.serverKey.mockReturnValue('ws://streamer');
    expect(controller.saveCurrentLayout('   ')).toBe(false);
    expect(controller.saveCurrentLayout('x'.repeat(65))).toBe(false);
    env.panelsRef.clear();
    expect(controller.saveCurrentLayout('Wall')).toBe(false);
    expect(controller.layoutNames()).toEqual([]);
  });

  it('captures every attached panel with pose, zoom, opacity and background', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    const p1 = makePanel('p1', [0.2, 1.5, -1.2]);
    p1.root.userData.fontZoom = 1.3;
    env.panelsRef.set('p1', p1);
    env.panelsRef.set('p2', makePanel('p2', [-0.9, 1.7, -1.4]));
    expect(controller.saveCurrentLayout('  Wall  ')).toBe(true);
    const saved = env.harness.store.read('ws://streamer', 'Wall');
    expect(saved?.name).toBe('Wall');
    expect(saved?.background).toBe('hangar');
    expect(saved?.panes).toHaveLength(2);
    expect(saved?.panes[0]?.paneId).toBe('p1');
    expect(saved?.panes[0]?.workspaceId).toBe('ws');
    expect(saved?.panes[0]?.sessionId).toBe('s1');
    expect(saved?.panes[0]?.windowId).toBe('w1');
    expect(saved?.panes[0]?.fontZoom).toBe(1.3);
    expect(env.harness.refreshArrange).toHaveBeenCalled();
    expect(controller.layoutNames()).toEqual(['Wall']);
  });

  it('applies pose and zoom only to panes matching all four identity fields', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    const p1 = makePanel('p1', [0.2, 1.5, -1.2]);
    const p2 = makePanel('p2', [-0.9, 1.7, -1.4]);
    env.panelsRef.set('p1', p1);
    env.panelsRef.set('p2', p2);
    controller.saveCurrentLayout('Wall');
    const impostor = makePanel('p2', [0, 0, 0]);
    impostor.surface = { pane: descriptor('p2', 'other-window') } as TerminalPanel['surface'];
    env.panelsRef.set('p2x', impostor);
    p1.root.position.set(9, 9, 9);
    p2.root.position.set(9, 9, 9);
    const result = controller.applyLayout('Wall');
    expect(result).toEqual({ applied: 2, placeholders: 0 });
    expect(env.harness.recordPose).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ position: [0.2, 1.5, -1.2] }),
    );
    expect(env.harness.recordPose).toHaveBeenCalledWith(
      'p2',
      expect.objectContaining({ position: [-0.9, 1.7, -1.4] }),
    );
    expect(env.recorded.has('p1')).toBe(true);
    expect(env.recorded.has('p2x')).toBe(false);
    controller.update(0.5);
    expectPoseNear(p1.root, [0.2, 1.5, -1.2]);
    expectPoseNear(p2.root, [-0.9, 1.7, -1.4]);
    expectPoseNear(impostor.root, [0, 0, 0]);
    expect(env.settled).toEqual(['p1', 'p2']);
  });

  it('tweens matched panels toward the saved pose instead of teleporting them', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    const p1 = makePanel('p1', [0.2, 1.5, -1.2]);
    env.panelsRef.set('p1', p1);
    controller.saveCurrentLayout('Wall');
    p1.root.position.set(9, 9, 9);
    controller.applyLayout('Wall');
    controller.update(0.175);
    // Halfway through the 350 ms tween the eased amount is exactly 0.5.
    expectPoseNear(p1.root, [4.6, 5.25, 3.9]);
    expect(env.settled).toEqual([]);
    controller.update(0.5);
    expectPoseNear(p1.root, [0.2, 1.5, -1.2]);
    expect(env.settled).toEqual(['p1']);
  });

  it('a grab during the tween cancels it at the interruption pose with no resume', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    const p1 = makePanel('p1', [0.2, 1.5, -1.2]);
    env.panelsRef.set('p1', p1);
    controller.saveCurrentLayout('Wall');
    p1.root.position.set(9, 9, 9);
    controller.applyLayout('Wall');
    controller.update(0.1);
    const held = p1.root.position.clone();
    env.dragsRef.set(new THREE.Group(), { object: p1.root });
    controller.update(0.2);
    expect(p1.root.position.distanceTo(held)).toBeLessThan(1e-9);
    env.dragsRef.clear();
    // The cancelled tween never resumes toward the saved pose.
    controller.update(0.2);
    expect(p1.root.position.distanceTo(held)).toBeLessThan(1e-9);
  });

  it('a second apply replaces the in-flight tween cleanly', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    const p1 = makePanel('p1', [0.2, 1.5, -1.2]);
    env.panelsRef.set('p1', p1);
    controller.saveCurrentLayout('Wall');
    p1.root.position.set(-0.5, 1.1, -0.8);
    controller.saveCurrentLayout('Other');
    p1.root.position.set(9, 9, 9);
    controller.applyLayout('Wall');
    controller.update(0.1);
    controller.applyLayout('Other');
    controller.update(0.5);
    expectPoseNear(p1.root, [-0.5, 1.1, -0.8]);
    expect(env.settled.at(-1)).toBe('p1');
  });

  it('dispose mid-tween stops every scheduled write', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    const p1 = makePanel('p1', [0.2, 1.5, -1.2]);
    env.panelsRef.set('p1', p1);
    controller.saveCurrentLayout('tween-dispose');
    p1.root.position.set(9, 9, 9);
    controller.applyLayout('tween-dispose');
    controller.update(0.1);
    const held = p1.root.position.clone();
    controller.dispose();
    controller.update(0.5);
    expect(p1.root.position.distanceTo(held)).toBeLessThan(1e-9);
    expect(env.settled).toEqual([]);
    expect(env.harness.scene.children.some((child) => child.userData.namedLayoutPlaceholder)).toBe(
      false,
    );
  });

  it('apply lands instantly while focus mode is active instead of tweening', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    env.harness.focusActive.mockReturnValue(true);
    const p1 = makePanel('p1', [0.2, 1.5, -1.2]);
    env.panelsRef.set('p1', p1);
    controller.saveCurrentLayout('Wall');
    p1.root.position.set(9, 9, 9);
    controller.applyLayout('Wall');
    expect(env.applied.has('p1')).toBe(true);
    expectPoseNear(p1.root, [0.2, 1.5, -1.2]);
    controller.update(0.5);
    expect(env.settled).toEqual([]);
  });

  it('places placeholders at saved poses and replaces them on the next apply', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    const p1 = makePanel('p1', [0.2, 1.5, -1.2]);
    env.panelsRef.set('p1', p1);
    controller.saveCurrentLayout('Wall');
    const saved = env.harness.store.read('ws://streamer', 'Wall');
    const second = saved?.panes[0];
    env.harness.store.save('ws://streamer', 'Wall', {
      panes: [
        ...(second ? [second] : []),
        {
          paneId: 'ghost',
          workspaceId: 'ws',
          sessionId: 's1',
          windowId: 'w1',
          title: 'Ghost pane',
          pose: { position: [1.1, 1.4, -0.9], quaternion: [0, 0, 0, 1], scale: 1 },
        },
      ],
      background: null,
    });
    env.panelsRef.delete('p2');
    const first = controller.applyLayout('Wall');
    expect(first).toEqual({ applied: 1, placeholders: 1 });
    const placeholder = env.harness.scene.children.find(
      (child) => child.userData.namedLayoutPlaceholder === 'ghost',
    );
    expect(placeholder).toBeDefined();
    const [x, y, z] = poseOf(placeholder as THREE.Object3D);
    expect(x).toBeCloseTo(1.1, 6);
    expect(y).toBeCloseTo(1.4, 6);
    expect(z).toBeCloseTo(-0.9, 6);
    expect(placeholder?.getObjectByName('named-layout-placeholder-backing')).toBeDefined();
    const labelText = placeholder?.children.find(
      (child) => child.userData.labelText === 'Ghost pane',
    );
    expect(labelText).toBeDefined();
    const second1 = controller.applyLayout('Wall');
    expect(second1).toEqual({ applied: 1, placeholders: 1 });
    const all = env.harness.scene.children.filter(
      (child) => child.userData.namedLayoutPlaceholder === 'ghost',
    );
    expect(all).toHaveLength(1);
    expect(env.harness.refreshArrange).toHaveBeenCalled();
  });

  it('switches the background only when the layout saved one and it differs', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    env.panelsRef.set('p1', makePanel('p1', [0, 1.5, -1.5]));
    controller.saveCurrentLayout('Wall');
    expect(env.backgrounds).toEqual([]);
    controller.applyLayout('Wall');
    expect(env.backgrounds).toEqual([]);
    env.harness.store.save('ws://streamer', 'Wall', {
      panes: [
        {
          paneId: 'p1',
          workspaceId: 'ws',
          sessionId: 's1',
          windowId: 'w1',
          pose: { position: [0.2, 1.5, -1.2], quaternion: [0, 0, 0, 1], scale: 1 },
        },
      ],
      background: 'aurora',
    });
    controller.applyLayout('Wall');
    expect(env.backgrounds).toEqual(['aurora']);
    controller.applyLayout('Wall');
    expect(env.backgrounds).toEqual(['aurora']);
  });

  it('delete removes the record only and apply of a missing name returns null', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    env.panelsRef.set('p1', makePanel('p1', [0, 1.5, -1.5]));
    controller.saveCurrentLayout('Wall');
    controller.applyLayout('Wall');
    expect(controller.deleteLayout('Wall')).toBe(true);
    expect(controller.deleteLayout('Wall')).toBe(false);
    expect(controller.layoutNames()).toEqual([]);
    expect(controller.applyLayout('Wall')).toBeNull();
    const placeholder = env.harness.scene.children.find(
      (child) => child.userData.namedLayoutPlaceholder === 'ghost',
    );
    expect(placeholder).toBeUndefined();
  });

  it('dispose clears placeholders from the scene', () => {
    const controller = createNamedLayouts(env.harness as unknown as NamedLayoutsDeps);
    env.panelsRef.set('p1', makePanel('p1', [0, 1.5, -1.5]));
    controller.saveCurrentLayout('Wall');
    env.harness.store.save('ws://streamer', 'Wall', {
      panes: [
        {
          paneId: 'ghost',
          workspaceId: 'ws',
          sessionId: 's1',
          windowId: 'w1',
          pose: { position: [1.1, 1.4, -0.9], quaternion: [0, 0, 0, 1], scale: 1 },
        },
      ],
      background: null,
    });
    controller.applyLayout('Wall');
    expect(env.harness.scene.children.some((child) => child.userData.namedLayoutPlaceholder)).toBe(
      true,
    );
    controller.dispose();
    expect(env.harness.scene.children.some((child) => child.userData.namedLayoutPlaceholder)).toBe(
      false,
    );
    expect(env.harness.disposeObject).toHaveBeenCalled();
  });
});
