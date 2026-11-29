import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaneDescriptor } from '../../../src/contracts';
import {
  createNamedLayoutsStore,
  type NamedLayoutsStore,
} from '../../../src/stores/named-layouts-store';
import {
  createNamedLayouts,
  type NamedLayoutsDeps,
} from '../../../src/xr/controllers/named-layouts';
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
  const zooms = new Map<string, number>();
  const opacities = new Map<string, number>();
  const backgrounds: string[] = [];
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
    applyPose: vi.fn((id: string) => {
      applied.set(id, { position: [0, 0, 0] });
    }),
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
  const panelsRef = new Map<string, TerminalPanel>();
  return { harness, applied, zooms, opacities, backgrounds, panelsRef };
};

type Harness = ReturnType<typeof makeDeps>;

const poseOf = (group: THREE.Object3D): [number, number, number] => [
  group.position.x,
  group.position.y,
  group.position.z,
];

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
    expect(env.harness.applyPose).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ position: [0.2, 1.5, -1.2] }),
    );
    expect(env.harness.applyPose).toHaveBeenCalledWith(
      'p2',
      expect.objectContaining({ position: [-0.9, 1.7, -1.4] }),
    );
    expect(env.applied.has('p1')).toBe(true);
    expect(env.applied.has('p2x')).toBe(false);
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
