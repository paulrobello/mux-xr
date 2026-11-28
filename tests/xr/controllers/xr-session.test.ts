import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AccentState } from '../../../src/xr/accent-state';
import type { ClipboardController } from '../../../src/xr/controllers/clipboard';
import type { DragState, HandInputController } from '../../../src/xr/controllers/hand-input';
import type { HierarchyTouchController } from '../../../src/xr/controllers/hierarchy-touch';
import type {
  TerminalMouseCapture,
  TerminalPanelsController,
} from '../../../src/xr/controllers/terminal-panels';
import {
  COPY_TO_HOST,
  createXrSession,
  type XrSessionDeps,
} from '../../../src/xr/controllers/xr-session';
import { setAction } from '../../../src/xr/panel-actions';
import type { RadialMenu } from '../../../src/xr/radial-menu';
import type { InputTarget, WorkspaceSceneState } from '../../../src/xr/scene';
import type { InputMode } from '../../../src/xr/scene-context';

const makeDeps = () => {
  const controllers = [new THREE.Group(), new THREE.Group()];
  const scene = new THREE.Scene();
  const renderer = {
    xr: { getController: (index: number) => controllers[index] },
  } as unknown as THREE.WebGLRenderer;
  const deps: XrSessionDeps = {
    scene,
    renderer: () => renderer,
    rayLength: 8,
    cursorRadius: 0.003,
    armNearFade: [0.08, 0.2],
    mutableState: {
      keyborbEnabled: false,
      inputTargetId: null,
      selectedTerminalId: null,
      handColor: '',
      armColor: '',
    } as unknown as WorkspaceSceneState,
    accent: { hex: 0x4caf50 } as unknown as AccentState,
    modifierState: { active: {} } as unknown as XrSessionDeps['modifierState'],
    deskWindowViewer: new THREE.Vector3(),
    radialMenu: {
      root: new THREE.Group(),
      interactive: false,
      close: vi.fn(),
    } as unknown as RadialMenu,
    wristWatch: {
      setVisible: vi.fn(),
      updateTouch: vi.fn(),
    } as unknown as XrSessionDeps['wristWatch'],
    paneFocus: { cancelMotion: vi.fn() } as unknown as XrSessionDeps['paneFocus'],
    keyborbInput: {
      near: vi.fn(() => false),
      nativePress: vi.fn(() => null),
      nativeRelease: vi.fn(() => false),
      commit: vi.fn(() => null),
      hovered: vi.fn(() => null),
    } as unknown as XrSessionDeps['keyborbInput'],
    handInput: {
      activeHand: vi.fn(() => undefined),
      captureGrab: vi.fn(),
      manipulationSpace: vi.fn(),
      shoulderOffset: vi.fn(),
      handReach: vi.fn(),
      dispose: vi.fn(),
    } as unknown as HandInputController,
    hierarchyTouchCtl: {
      hierarchyGrab: vi.fn(() => ({ pane: null, tree: false })),
      startPanePull: vi.fn(),
      finishPanePull: vi.fn(),
      isPanePull: vi.fn(() => false),
      dispose: vi.fn(),
    } as unknown as HierarchyTouchController,
    clipboardCtl: {
      copyQuestToHost: vi.fn(),
      pasteClipboard: vi.fn(),
      clearArmedPasteForPane: vi.fn(),
      dispose: vi.fn(),
    } as unknown as ClipboardController,
    terminalPanels: {
      panels: new Map(),
      dispose: vi.fn(),
    } as unknown as TerminalPanelsController,
    deskPointers: new Map(),
    pointerParts: [],
    controllerRoots: [],
    controllerGrips: new Map(),
    controllerGamepads: new Map(),
    controllerHandedness: new Map(),
    handRoots: new Map(),
    handVisuals: new Map(),
    handInputStates: new Map(),
    handTrackingLost: new Set(),
    handGrabActions: new Map(),
    handContacts: new Map(),
    keyboardProximity: new Map(),
    handPosedAt: new Map(),
    priorityHandActions: new Set<string>(),
    contactGripArmed: new Set(),
    pokeSources: new Set(),
    modifierPresses: new Map(),
    stripScrolls: new Map(),
    pendingPaste: new Map(),
    mouseCaptures: new Map(),
    heldControllers: new Set(),
    disconnectedControllers: new Set(),
    focusButtonDown: new Set(),
    radialButtonDown: new Set(),
    hoveredByController: new Map(),
    dragStates: new Map(),
    widgets: new Map(),
    inputRoot: vi.fn(() => null),
    inputMode: vi.fn((): InputMode => 'commands'),
    hudRoot: vi.fn(() => null),
    textSelection: vi.fn(() => null),
    warpEdit: vi.fn(() => null),
    setRecenterSince: vi.fn(),
    disposeObject: vi.fn(),
    gripActive: vi.fn(() => false),
    sampleHand: vi.fn(() => null),
    suppressKeyboardRays: vi.fn(() => false),
    handSelectionAllowed: vi.fn(() => true),
    targetFromController: vi.fn(() => null),
    onControllerSelect: vi.fn(),
    copyTextSelection: vi.fn(),
    moveMouse: vi.fn(),
    releaseMouse: vi.fn(),
    cancelTextSelection: vi.fn(),
    releaseAllMouse: vi.fn(),
    cue: vi.fn(),
    selectTerminal: vi.fn(),
    beginPairGrab: vi.fn(),
    releaseGrab: vi.fn(),
    saveUIPose: vi.fn(),
    saveKeyboardPose: vi.fn(),
    saveWidgetPose: vi.fn(),
    rememberTerminalPlacements: vi.fn(),
    finishWarp: vi.fn(),
    syncKeyborb: vi.fn(),
    resetHandContact: vi.fn(),
    contactGripTarget: vi.fn(() => null),
    keyborbKeyboard: vi.fn(() => null),
    updateKeyborbInput: vi.fn(),
    pressKeyborb: vi.fn(),
    commitKeyborb: vi.fn(),
    showHover: vi.fn(),
    widgetOwning: vi.fn(() => undefined),
    pictureUrlPasteToken: '\u0000picture-url',
  };
  return { deps, controllers, scene };
};

const fire = (controller: THREE.Group, type: string, data?: unknown): void => {
  (
    controller as unknown as {
      dispatchEvent(event: { type: string; data?: unknown }): void;
    }
  ).dispatchEvent({ type, data });
};

describe('xr-session controller', () => {
  it('wires both controller roots into the scene and routes selectstart to onControllerSelect', () => {
    const { deps, controllers } = makeDeps();
    createXrSession(deps);
    expect(deps.scene.children).toContain(controllers[0]);
    expect(deps.scene.children).toContain(controllers[1]);
    expect(deps.controllerRoots).toEqual(controllers);
    fire(controllers[0], 'selectstart');
    fire(controllers[1], 'selectstart');
    expect(vi.mocked(deps.onControllerSelect)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.onControllerSelect)).toHaveBeenNthCalledWith(1, controllers[0]);
    expect(vi.mocked(deps.onControllerSelect)).toHaveBeenNthCalledWith(2, controllers[1]);
  });

  it('records handedness and the gamepad on connect and marks the root disconnected on disconnect', () => {
    const { deps, controllers } = makeDeps();
    createXrSession(deps);
    const gamepad = {
      buttons: [
        { pressed: false },
        { pressed: false },
        { pressed: false },
        { pressed: false },
        { pressed: true },
        { pressed: true },
      ],
    } as unknown as Gamepad;
    fire(controllers[0], 'connected', { handedness: 'right', gamepad });
    expect(deps.controllerHandedness.get(controllers[0])).toBe('right');
    expect(deps.controllerGamepads.get(controllers[0])).toBe(gamepad);
    expect(deps.radialButtonDown.has(controllers[0])).toBe(true);
    expect(deps.focusButtonDown.has(controllers[0])).toBe(true);
    fire(controllers[0], 'disconnected');
    expect(deps.disconnectedControllers.has(controllers[0])).toBe(true);
    expect(deps.controllerGamepads.has(controllers[0])).toBe(false);
    expect(deps.controllerHandedness.has(controllers[0])).toBe(false);
    expect(vi.mocked(deps.releaseMouse)).toHaveBeenCalledWith(controllers[0]);
  });

  it('moves and releases a captured mouse on selectend', () => {
    const { deps, controllers } = makeDeps();
    createXrSession(deps);
    const capture = {
      id: 'mouse',
      col: 1,
      row: 2,
      button: 'left',
    } as unknown as TerminalMouseCapture;
    deps.mouseCaptures.set(controllers[0], capture);
    fire(controllers[0], 'selectend');
    expect(vi.mocked(deps.moveMouse)).toHaveBeenCalledWith(controllers[0], null);
    expect(vi.mocked(deps.releaseMouse)).toHaveBeenCalledWith(controllers[0]);
  });

  it('completes an armed copy-to-host and an armed pane paste through the clipboard controller', () => {
    const { deps, controllers } = makeDeps();
    createXrSession(deps);
    const copyTarget = new THREE.Mesh();
    setAction(copyTarget, { type: 'copyToHost' });
    vi.mocked(deps.targetFromController).mockReturnValue({
      object: copyTarget,
    } as unknown as InputTarget);
    deps.pendingPaste.set(controllers[0], COPY_TO_HOST);
    fire(controllers[0], 'select');
    expect(vi.mocked(deps.clipboardCtl.copyQuestToHost)).toHaveBeenCalledWith(controllers[0]);
    expect(vi.mocked(deps.clipboardCtl.pasteClipboard)).not.toHaveBeenCalled();

    const pasteTarget = new THREE.Mesh();
    setAction(pasteTarget, { type: 'pasteClipboard' });
    vi.mocked(deps.targetFromController).mockReturnValue({
      object: pasteTarget,
    } as unknown as InputTarget);
    deps.pendingPaste.set(controllers[1], 'pane-1');
    fire(controllers[1], 'select');
    expect(vi.mocked(deps.clipboardCtl.pasteClipboard)).toHaveBeenCalledWith(
      'pane-1',
      controllers[1],
    );
  });

  it('saves the hud pose when the last controller lets go of it', () => {
    const { deps, controllers } = makeDeps();
    const hud = new THREE.Group();
    vi.mocked(deps.hudRoot).mockReturnValue(hud);
    vi.mocked(deps.releaseGrab).mockImplementation((controller) => {
      deps.dragStates.delete(controller);
    });
    deps.dragStates.set(controllers[0], { object: hud } as DragState);
    createXrSession(deps);
    fire(controllers[0], 'squeezeend');
    expect(vi.mocked(deps.saveUIPose)).toHaveBeenCalledWith('hud', hud);
    expect(vi.mocked(deps.cue)).toHaveBeenCalledWith('release', controllers[0]);
  });

  it('dispose removes the listeners, detaches the roots and stops routing input', () => {
    const { deps, controllers } = makeDeps();
    const session = createXrSession(deps);
    fire(controllers[0], 'selectstart');
    session.dispose();
    expect(deps.scene.children).not.toContain(controllers[0]);
    expect(deps.disposeObject).toHaveBeenCalledWith(controllers[0]);
    vi.mocked(deps.onControllerSelect).mockClear();
    fire(controllers[0], 'selectstart');
    expect(vi.mocked(deps.onControllerSelect)).not.toHaveBeenCalled();
  });
});
