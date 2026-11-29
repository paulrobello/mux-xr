import { createUIEnvironment } from '@par/xr-workspace';
import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalSurface } from '../../../src/contracts';
import { createTerminalWarpStore } from '../../../src/stores/terminal-warp-store';
import { createAccentState } from '../../../src/xr/accent-state';
import type { BellFeedStore } from '../../../src/xr/bell-feed';
import {
  createTerminalPanels,
  type TerminalPanelsDeps,
} from '../../../src/xr/controllers/terminal-panels';
import { createPaneFocus } from '../../../src/xr/pane-focus';
import type { TerminalPanel, WorkspaceSceneState } from '../../../src/xr/scene';

const makeSurface = (id: string): TerminalSurface =>
  ({
    canvas: document.createElement('canvas'),
    pane: {
      id,
      workspaceId: 'ws',
      workspaceName: 'WS',
      sessionId: 's1',
      sessionName: 'S',
      windowId: 'w1',
      windowName: 'W',
      title: `pane ${id}`,
    },
    revision: 0,
    cols: 80,
    rows: 24,
    status: 'connected',
    error: null,
    canResizeGrid: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
    sendText: vi.fn(() => true),
    sendKey: vi.fn(() => true),
    subscribe: vi.fn(() => vi.fn()),
  }) as unknown as TerminalSurface;

const makePanel = (id: string, opacity = 1): TerminalPanel =>
  ({
    id,
    root: new THREE.Group(),
    screen: (() => {
      const material = new THREE.MeshBasicMaterial({ map: new THREE.Texture() });
      // The opacity uniform that createTerminalMaterial installs for real panels.
      material.userData.terminalBackgroundOpacity = { value: 1 };
      return new THREE.Mesh(new THREE.PlaneGeometry(), material);
    })(),
    texture: new THREE.Texture(),
    textureSource: { dispose: vi.fn() },
    frame: new THREE.Mesh(
      new THREE.PlaneGeometry(),
      new THREE.MeshStandardMaterial({ transparent: false }),
    ),
    frameAccent: new THREE.Mesh(
      new THREE.PlaneGeometry(),
      new THREE.MeshBasicMaterial({ transparent: true }),
    ),
    surface: { cols: 80, rows: 24 },
    width: 1.42,
    height: 0.8,
    geometryCurvature: 12,
    opacity,
    unsubscribe: vi.fn(),
  }) as unknown as TerminalPanel;

const makeDeps = () => {
  const mouseCaptures = new Map<
    THREE.Group | number,
    { id: string; col: number; row: number; button: 'down' | 'drag' | 'up' }
  >();
  const mutableState = {
    windowPreferences: { frameChin: true, defaultCurvature: 0, defaultOpacity: 1 },
    filtering: { mode: 'linear', anisotropy: 4 },
    background: 'hangar',
    xrMode: 'vr',
    selectedTerminalId: null,
    focusedTerminalId: null,
    inputTargetId: null,
    focusModeTerminalId: null,
  } as unknown as WorkspaceSceneState;
  const bellFeed: Pick<BellFeedStore, 'pushBell' | 'clearPane'> = {
    pushBell: vi.fn(),
    clearPane: vi.fn(),
  };
  return {
    scene: new THREE.Scene(),
    renderer: vi.fn((): THREE.WebGLRenderer | null => null),
    mutableState,
    accent: createAccentState(),
    uiEnvironment: createUIEnvironment(null),
    paneFocus: createPaneFocus(),
    warpStore: createTerminalWarpStore(null),
    warpKey: vi.fn(() => 'warp-key'),
    filterVersion: vi.fn(() => 1),
    bellFeed: vi.fn(() => bellFeed),
    mouseCaptures: () => mouseCaptures,
    mouseCapturesRef: mouseCaptures,
    terminalScreens: [] as THREE.Mesh[],
    terminalPoseCache: new Map(),
    terminalRestoredPoses: new Map(),
    dragStates: new Map<THREE.Group, { object: THREE.Group }>(),
    disposeObject: vi.fn(),
    updateLabel: vi.fn(),
    inputRoot: vi.fn((): THREE.Group | null => null),
    inputMode: vi.fn(() => 'terminal'),
    refreshInputRoot: vi.fn(),
    clearInputCapture: vi.fn(),
    clearInputRoot: vi.fn(),
    notify: vi.fn(),
    clearArmedPasteForPane: vi.fn(),
    cancelTextSelection: vi.fn(),
    releaseMouse: vi.fn(),
    releaseGrab: vi.fn(),
    warpEdit: vi.fn((): { id: string } | null => null),
    finishWarp: vi.fn(),
    syncPanelGrid: vi.fn(),
    showScrollStrips: vi.fn(),
    setSelectedVisual: vi.fn(),
    syncFocusQuadLayer: vi.fn(),
    poseViewer: vi.fn(() => new THREE.PerspectiveCamera()),
    panelSize: { width: 1.42, height: 0.8 },
    scrollStrip: { width: 0.05, opacity: 0.14 },
    bellFeedRef: bellFeed,
  };
};

type Harness = ReturnType<typeof makeDeps>;

const build = (harness: Harness) => createTerminalPanels(harness as unknown as TerminalPanelsDeps);

describe('terminal-panels controller', () => {
  let harness: Harness;
  beforeEach(() => {
    harness = makeDeps();
  });

  it('addTerminal registers a panel, selects it when nothing is selected, and ignores a duplicate id', () => {
    const controller = build(harness);
    controller.addTerminal(makeSurface('p1'));
    const panel = controller.panels.get('p1');
    expect(panel).toBeDefined();
    expect(panel?.root.userData.terminalId).toBe('p1');
    expect(harness.scene.children).toContain(panel?.root);
    expect(harness.terminalScreens).toHaveLength(1);
    expect(harness.syncPanelGrid).toHaveBeenCalledWith(panel, false);
    expect(harness.showScrollStrips).toHaveBeenCalledWith(panel);
    expect(harness.notify).toHaveBeenCalled();
    expect(harness.mutableState.selectedTerminalId).toBe('p1');
    expect(harness.mutableState.focusedTerminalId).toBe('p1');
    expect(harness.syncFocusQuadLayer).toHaveBeenCalled();
    controller.addTerminal(makeSurface('p1'));
    expect(controller.panels.size).toBe(1);
    expect(harness.terminalScreens).toHaveLength(1);
  });

  it('addTerminal keeps an existing selection and skips the focus-quad sync', () => {
    harness.mutableState.selectedTerminalId = 'other';
    const controller = build(harness);
    controller.addTerminal(makeSurface('p1'));
    expect(harness.mutableState.selectedTerminalId).toBe('other');
    expect(harness.syncFocusQuadLayer).not.toHaveBeenCalled();
  });

  it('a new panel fades in over the entrance window and lands at canonical opacity', () => {
    const controller = build(harness);
    controller.addTerminal(makeSurface('p1'));
    const panel = controller.panels.get('p1') as TerminalPanel;
    controller.update(0.125);
    const screen = panel.screen.material as THREE.MeshBasicMaterial & {
      userData: { terminalBackgroundOpacity?: { value: number } };
    };
    const screenOpacity = screen.userData.terminalBackgroundOpacity?.value;
    expect(screenOpacity).toBeGreaterThan(0);
    expect(screenOpacity).toBeLessThan(1);
    expect(panel.frame.material.opacity).toBeGreaterThan(0);
    expect(panel.frame.material.opacity).toBeLessThan(1);
    controller.update(0.5);
    // Landed: every material sits exactly where a panel that never faded would sit.
    expect(screen.userData.terminalBackgroundOpacity?.value).toBeCloseTo(panel.opacity, 6);
    expect(panel.frame.material.opacity).toBe(panel.opacity);
    controller.update(0.5);
    expect(screen.userData.terminalBackgroundOpacity?.value).toBeCloseTo(panel.opacity, 6);
  });

  it('removeTerminal unregisters the panel and runs the removal side effects', () => {
    const controller = build(harness);
    controller.addTerminal(makeSurface('p1'));
    const panel = controller.panels.get('p1') as TerminalPanel;
    controller.removeTerminal('p1');
    expect(controller.panels.size).toBe(0);
    expect(harness.scene.children).not.toContain(panel.root);
    expect(harness.terminalScreens).toHaveLength(0);
    expect(panel.unsubscribe).toHaveBeenCalled();
    expect(harness.bellFeedRef.clearPane).toHaveBeenCalledWith('p1');
    expect(harness.clearArmedPasteForPane).toHaveBeenCalledWith('p1');
    expect(harness.cancelTextSelection).toHaveBeenCalledWith('p1');
    expect(harness.disposeObject).toHaveBeenCalledWith(panel.root);
    expect(harness.terminalPoseCache.has('p1')).toBe(false);
    expect(harness.notify).toHaveBeenCalled();
  });

  it('removeTerminal is a no-op for an unknown id', () => {
    const controller = build(harness);
    controller.removeTerminal('missing');
    expect(harness.notify).not.toHaveBeenCalled();
  });

  it('removeTerminal releases mouse captures held on the pane', () => {
    const controller = build(harness);
    const source = new THREE.Group();
    harness.mouseCapturesRef.set(source, { id: 'p1', col: 3, row: 4, button: 'down' });
    controller.addTerminal(makeSurface('p1'));
    controller.removeTerminal('p1');
    expect(harness.releaseMouse).toHaveBeenCalledWith(source);
  });

  it('removeTerminal releases a drag holding the pane', () => {
    const controller = build(harness);
    const controllerRoot = new THREE.Group();
    const dragged = new THREE.Group();
    dragged.userData.terminalId = 'p1';
    harness.dragStates.set(controllerRoot, { object: dragged });
    controller.addTerminal(makeSurface('p1'));
    controller.removeTerminal('p1');
    expect(harness.releaseGrab).toHaveBeenCalledWith(controllerRoot);
    // A drag holding another object stays untouched.
    expect(harness.releaseGrab).toHaveBeenCalledTimes(1);
  });

  it('removeTerminal falls selection to the first remaining pane', () => {
    const controller = build(harness);
    controller.addTerminal(makeSurface('p1'));
    controller.addTerminal(makeSurface('p2'));
    controller.removeTerminal('p1');
    expect(harness.mutableState.selectedTerminalId).toBe('p2');
    expect(harness.mutableState.focusedTerminalId).toBe('p2');
  });

  it('applyTerminalOpacity makes the frame transparent below full opacity', () => {
    const controller = build(harness);
    const panel = makePanel('p1', 0.5);
    controller.applyTerminalOpacity(panel);
    expect(panel.frame.material.opacity).toBe(0.5);
    expect(panel.frame.material.transparent).toBe(true);
    expect(panel.frame.material.depthWrite).toBe(false);
    expect(panel.frameAccent.material.depthWrite).toBe(false);
    expect(panel.frameAccent.material.opacity).toBe(0.5);
  });

  it("applyTerminalOpacity keeps the selected pane's accent fully visible", () => {
    const controller = build(harness);
    harness.mutableState.selectedTerminalId = 'p1';
    const panel = makePanel('p1', 0.5);
    controller.applyTerminalOpacity(panel);
    expect(panel.frame.material.opacity).toBe(0.5);
    expect(panel.frameAccent.material.opacity).toBe(1);
  });

  it('cellAtUV maps the texture matrix to a clamped cell', () => {
    const controller = build(harness);
    const panel = makePanel('p1');
    expect(controller.cellAtUV(panel, new THREE.Vector2(0.5, 0.5))).toEqual({ col: 40, row: 12 });
    expect(controller.cellAtUV(panel, new THREE.Vector2(0, 1))).toEqual({ col: 0, row: 0 });
    expect(controller.cellAtUV(panel, new THREE.Vector2(1, 0))).toEqual({ col: 79, row: 23 });
    // Both clamps fire together: a col above the grid and a row above it.
    expect(controller.cellAtUV(panel, new THREE.Vector2(2, 2))).toEqual({ col: 79, row: 0 });
  });

  it('syncPanelFrame rebuilds the frame geometry from the panel span', () => {
    const controller = build(harness);
    const panel = makePanel('p1');
    const frameBefore = panel.frame.geometry;
    const accentBefore = panel.frameAccent.geometry;
    const frameDispose = vi.spyOn(frameBefore, 'dispose');
    const accentDispose = vi.spyOn(accentBefore, 'dispose');
    controller.syncPanelFrame(panel);
    expect(frameDispose).toHaveBeenCalled();
    expect(accentDispose).toHaveBeenCalled();
    expect(panel.frame.geometry).not.toBe(frameBefore);
    expect(panel.frameAccent.geometry).not.toBe(accentBefore);
  });

  it('dispose releases nothing and panels stay registered', () => {
    const controller = build(harness);
    controller.addTerminal(makeSurface('p1'));
    controller.dispose();
    expect(controller.panels.size).toBe(1);
  });
});
