import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@par/xr-workspace', async (importOriginal) =>
  (await import('../helpers/xr-mocks')).withLabelsAndCountingHand(
    await importOriginal<typeof import('@par/xr-workspace')>(),
  ),
);
vi.mock('three', async (importOriginal) =>
  (await import('../helpers/xr-mocks')).createThreeMock(
    await importOriginal<typeof import('three')>(),
  ),
);

import type * as THREE from 'three';
import type { PaneDescriptor, TerminalSurface } from '../../src/contracts';
import {
  fixture,
  hit,
  pane,
  resetXRControllers,
  settleHierarchy,
  surface,
  visibleWithData,
} from '../helpers/xr-harness';

/** A split-window pane carrying daemon cell geometry in a 160x48 window. */
const splitPane = (id: string, x: number, y: number, windowId = '@split'): PaneDescriptor => ({
  ...pane(id, id.toUpperCase()),
  windowId,
  windowName: 'Split',
  cols: 80,
  rows: 48,
  ...(x || y ? { windowCellX: x, windowCellY: y } : {}),
});

/** A surface fixture whose input and lifecycle members are spies. */
const spySurface = (descriptor: PaneDescriptor): TerminalSurface => ({
  ...surface(descriptor),
  sendKey: vi.fn(() => true),
  sendText: vi.fn(() => true),
  connect: vi.fn(),
  disconnect: vi.fn(),
  dispose: vi.fn(),
  setColorMode: vi.fn(),
});

beforeEach(resetXRControllers);

describe('whole-window composite panels', () => {
  it('opens from the hierarchy and renders the daemon split proportions and titles', () => {
    const { workspace, container } = fixture({
      createCompositeSurface: (p) => surface(p),
    });
    workspace.setAvailablePanes([splitPane('s1', 0, 0), splitPane('s2', 80, 0)]);
    workspace.showInput('panes');
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Workspace' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Session' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Split' });
    settleHierarchy();
    hit(workspace, { inputAction: 'openWindowPanel' });
    const root = workspace.scene.getObjectByName('composite-panel-@split') as THREE.Group;
    expect(root).toBeDefined();
    const left = workspace.scene.getObjectByName('composite-leaf-screen-s1') as THREE.Mesh;
    const right = workspace.scene.getObjectByName('composite-leaf-screen-s2') as THREE.Mesh;
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    expect(workspace.scene.getObjectByName('composite-title')).toBeDefined();
    expect(workspace.scene.getObjectByName('composite-leaf-label-s1')).toBeDefined();
    // 2-pane vertical split: leaf centers sit at ±0.425 inside the 1.7m panel.
    expect(left.position.x).toBeCloseTo(-0.425, 5);
    expect(right.position.x).toBeCloseTo(0.425, 5);
    expect(left.position.y).toBeCloseTo(0, 5);
    const leftWidth = (left.geometry as THREE.PlaneGeometry).parameters.width;
    expect(leftWidth).toBeCloseTo(0.5 * 1.684 - 0.008, 5);
    workspace.dispose();
    container.remove();
  });

  it('claims a leaf by press and routes keyboard input to its surface without selecting', () => {
    const s2Surface = spySurface(splitPane('s2', 80, 0));
    const { workspace, actions, container } = fixture({
      createCompositeSurface: (p) => (p.id === 's2' ? s2Surface : surface(p)),
    });
    workspace.setAvailablePanes([splitPane('s1', 0, 0), splitPane('s2', 80, 0)]);
    workspace.showInput('panes');
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Workspace' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Session' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Split' });
    settleHierarchy();
    hit(workspace, { inputAction: 'openWindowPanel' });
    workspace.hideInput();
    // Press the right leaf: it becomes the typed-input target without a selection change.
    hit(workspace, { inputAction: 'compositeLeaf', paneId: 's2' });
    expect(workspace.state.inputTargetId).toBe('s2');
    expect(actions.selectPane).not.toHaveBeenCalled();
    const highlight = workspace.scene.getObjectByName('composite-leaf-highlight-s2');
    expect(highlight?.visible).toBe(true);
    // The keyboard keeps the leaf target and routes keys to the leaf's surface.
    workspace.showInput('keyboard');
    expect(workspace.state.inputTargetId).toBe('s2');
    hit(workspace, { inputAction: 'key', key: 'x' });
    expect(s2Surface.sendKey).toHaveBeenCalledWith('x', undefined);
    expect(actions.sendKey).not.toHaveBeenCalled();
    expect(actions.selectPane).not.toHaveBeenCalled();
    workspace.dispose();
    container.remove();
  });

  it('closes without disturbing pop-out panels and disposes only owned surfaces', () => {
    const s1Surface = spySurface(splitPane('s1', 0, 0));
    const s2Surface = spySurface(splitPane('s2', 80, 0));
    const { workspace, actions, container } = fixture({
      createCompositeSurface: (p) => (p.id === 's2' ? s2Surface : surface(p)),
    });
    workspace.addTerminal(s1Surface);
    workspace.setAvailablePanes([splitPane('s1', 0, 0), splitPane('s2', 80, 0)]);
    workspace.showInput('panes');
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Workspace' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Session' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Split' });
    settleHierarchy();
    hit(workspace, { inputAction: 'openWindowPanel' });
    const root = workspace.scene.getObjectByName('composite-panel-@split') as THREE.Group;
    expect(root).toBeDefined();
    // s1 reuses its pop-out surface; s2 streams through a composite-owned surface.
    expect(s1Surface.connect).not.toHaveBeenCalled();
    expect(s2Surface.connect).toHaveBeenCalled();
    hit(workspace, { inputAction: 'closeComposite', windowId: '@split' });
    expect(workspace.scene.getObjectByName('composite-panel-@split')).toBeUndefined();
    expect(workspace.scene.getObjectByName('terminal-panel-s1')).toBeDefined();
    expect(s1Surface.dispose).not.toHaveBeenCalled();
    expect(s2Surface.dispose).toHaveBeenCalled();
    expect(actions.closePane).not.toHaveBeenCalled();
    workspace.dispose();
    container.remove();
  });

  it('keeps the entry control off for single-pane windows and geometry-less producers', () => {
    const { workspace, container } = fixture();
    const lone = { ...splitPane('l1', 0, 0), windowId: '@lone', windowName: 'Lone' };
    const legacy = { ...splitPane('g1', 0, 0, '@legacy'), windowName: 'Legacy' };
    const legacy2 = { ...splitPane('g2', 0, 0, '@legacy'), windowName: 'Legacy' };
    delete legacy.windowCellX;
    delete legacy2.windowCellX;
    workspace.setAvailablePanes([lone, legacy, legacy2]);
    workspace.showInput('panes');
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Workspace' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Session' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Lone' });
    settleHierarchy();
    expect(visibleWithData(workspace, { inputAction: 'openWindowPanel' })).toBeUndefined();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Up' });
    settleHierarchy();
    hit(workspace, { inputAction: 'hierarchyNode', originalTitle: 'Legacy' });
    settleHierarchy();
    expect(visibleWithData(workspace, { inputAction: 'openWindowPanel' })).toBeUndefined();
    workspace.dispose();
    container.remove();
  });
});
