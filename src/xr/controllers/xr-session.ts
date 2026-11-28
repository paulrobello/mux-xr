import {
  type CartoonHand,
  createHandContact,
  type createKeyborbInput,
  type createModifierState,
  createStandardHand,
  type createWristMenuWatch,
  type HandContact,
  type HandInputState,
  type KeyboardModifier,
  type updateHandInput,
} from '@par/xr-workspace';
import * as THREE from 'three';
import type { KeyModifiers } from '../../contracts';
import type { UIPoseName } from '../../stores/ui-poses';
import type { AccentState } from '../accent-state';
import { projectDeskPointer } from '../desk-window';
import type { PaneFocus } from '../pane-focus';
import { getAction } from '../panel-actions';
import { isTypingMode } from '../panels';
import type { RadialMenu } from '../radial-menu';
import type { InputTarget, WorkspaceSceneState } from '../scene';
import type { InputMode } from '../scene-context';
import type { UICue } from '../ui-feedback';
import type { WidgetKey } from '../widget-registry';
import type { Widget } from '../widgets';
import type { ClipboardController } from './clipboard';
import type { DragState, HandInputController } from './hand-input';
import type { HierarchyTouchController } from './hierarchy-touch';
import type { TerminalMouseCapture, TerminalPanelsController } from './terminal-panels';

const POSE_EVENTS = [
  'selectstart',
  'selectend',
  'select',
  'squeezestart',
  'squeezeend',
  'squeeze',
] as const;

interface EventRoot {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/** pendingPaste target that sends the pending copy to the host instead of a pane. */
export const COPY_TO_HOST = '\u0000copy-to-host';

type ScrollStripMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

/**
 * Everything the xr-session controller needs from the scene closure. Getters keep live values,
 * matching the closure reads the code replaces.
 */
export interface XrSessionDeps {
  scene: THREE.Scene;
  renderer(): THREE.WebGLRenderer | null;
  rayLength: number;
  cursorRadius: number;
  armNearFade: [near: number, far: number];
  mutableState: WorkspaceSceneState;
  accent: AccentState;
  modifierState: ReturnType<typeof createModifierState>;
  deskWindowViewer: THREE.Vector3;
  radialMenu: RadialMenu;
  wristWatch: ReturnType<typeof createWristMenuWatch>;
  paneFocus: PaneFocus;
  keyborbInput: ReturnType<typeof createKeyborbInput>;
  handInput: HandInputController;
  hierarchyTouchCtl: HierarchyTouchController;
  clipboardCtl: ClipboardController;
  terminalPanels: TerminalPanelsController;
  deskPointers: Map<THREE.Group, { offset: THREE.Vector3; active: { value: boolean } }>;
  pointerParts: THREE.Object3D[];
  controllerRoots: THREE.Group[];
  controllerGrips: Map<THREE.Group, THREE.Group>;
  controllerGamepads: Map<THREE.Group, Gamepad>;
  controllerHandedness: Map<THREE.Group, string>;
  handRoots: Map<THREE.Group, THREE.Group>;
  handVisuals: Map<THREE.Group, CartoonHand>;
  handInputStates: Map<THREE.Group, HandInputState>;
  handTrackingLost: Set<THREE.Group>;
  handGrabActions: Map<THREE.Group, { grab(object?: THREE.Group): void; release(): void }>;
  handContacts: Map<THREE.Group, HandContact>;
  keyboardProximity: Map<THREE.Group, HandContact>;
  handPosedAt: Map<THREE.Group, number>;
  priorityHandActions: ReadonlySet<string>;
  contactGripArmed: Set<THREE.Group>;
  pokeSources: Set<THREE.Group>;
  modifierPresses: Map<
    THREE.Group | number,
    {
      modifier: KeyboardModifier;
      since: number | null;
      locked: boolean;
      before?: { active: boolean; locked: boolean };
    }
  >;
  stripScrolls: Map<
    THREE.Group,
    {
      id: string;
      strip: ScrollStripMesh;
      plane: THREE.Plane;
      up: THREE.Vector3;
      anchor: number;
      started: boolean;
    }
  >;
  pendingPaste: Map<THREE.Group, string | null>;
  mouseCaptures: Map<THREE.Group | number, TerminalMouseCapture>;
  heldControllers: Set<THREE.Group>;
  disconnectedControllers: Set<THREE.Group>;
  focusButtonDown: Set<THREE.Group>;
  radialButtonDown: Set<THREE.Group>;
  hoveredByController: Map<THREE.Group, THREE.Object3D>;
  dragStates: Map<THREE.Group, DragState>;
  widgets: Map<WidgetKey, Widget>;
  inputRoot(): THREE.Group | null;
  inputMode(): InputMode;
  hudRoot(): THREE.Group | null;
  textSelection(): {
    source: THREE.Group;
    phase: 'dragging' | 'copying' | 'retained';
  } | null;
  warpEdit(): { id: string; controller: THREE.Group | null } | null;
  setRecenterSince(value: number | null): void;
  disposeObject(object: THREE.Object3D): void;
  gripActive(): boolean;
  sampleHand(root: THREE.Group): ReturnType<typeof updateHandInput> | null;
  suppressKeyboardRays(): boolean;
  handSelectionAllowed(root: THREE.Group): boolean;
  targetFromController(root: THREE.Group): InputTarget | null;
  onControllerSelect(controller: THREE.Group): void;
  copyTextSelection(source: THREE.Group): void;
  moveMouse(source: THREE.Group | number, target: InputTarget | null): void;
  releaseMouse(source: THREE.Group | number): void;
  cancelTextSelection(id?: string, draggingOnly?: boolean): void;
  releaseAllMouse(): void;
  cue(kind: UICue, source?: THREE.Group | number | null): void;
  selectTerminal(id: string | null): void;
  beginPairGrab(object: THREE.Group, first: THREE.Group, second: THREE.Group): void;
  releaseGrab(controller: THREE.Group): void;
  saveUIPose(name: UIPoseName, object: THREE.Object3D): void;
  saveKeyboardPose(root: THREE.Object3D): void;
  saveWidgetPose(key: WidgetKey, widget: Widget): void;
  rememberTerminalPlacements(): void;
  finishWarp(commit: boolean): void;
  syncKeyborb(): void;
  resetHandContact(
    source: THREE.Group,
    refresh?: boolean,
    preserveNear?: boolean,
    keepHeldKeyborb?: boolean,
  ): void;
  contactGripTarget(source: THREE.Group): THREE.Group | null;
  keyborbKeyboard(): THREE.Group | null;
  updateKeyborbInput(deltaSeconds: number): void;
  pressKeyborb(controller: THREE.Group, key: THREE.Mesh, pinch?: boolean): void;
  commitKeyborb(controller: THREE.Group, key: THREE.Mesh): void;
  showHover(object: THREE.Object3D | null): void;
  widgetOwning(object: THREE.Object3D | null | undefined): [WidgetKey, Widget] | undefined;
  pictureUrlPasteToken: string;
}

export interface XrSessionController {
  /** Removes every controller listener and detaches the controller roots from the scene. */
  dispose(): void;
}

/** XR controller roots, their select and squeeze wiring, and their connect and disconnect state. */
export const createXrSession = (deps: XrSessionDeps): XrSessionController => {
  const controllerListeners: Array<{
    root: THREE.Group;
    onSelect: (event: Event) => void;
    onSelectEnd: (event: Event) => void;
    onSelectComplete: (event: Event) => void;
    onSqueeze: (event: Event) => void;
    onSqueezeEnd: (event: Event) => void;
    onConnected: (event: Event) => void;
    onDisconnected: (event: Event) => void;
    onPoseEvent: () => void;
  }> = [];
  const setupControllers = (): void => {
    const renderer = deps.renderer();
    if (!renderer) return;
    for (let i = 0; i < 2; i += 1) {
      const root = renderer.xr.getController(i);
      const rayLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, 0, -deps.rayLength),
        ]),
        new THREE.LineBasicMaterial({ color: deps.accent.hex, transparent: true, opacity: 0.65 }),
      );
      rayLine.raycast = () => undefined;
      const contact = new THREE.Mesh(
        new THREE.SphereGeometry(deps.cursorRadius, 8, 6),
        new THREE.MeshBasicMaterial({ color: deps.accent.hex }),
      );
      contact.raycast = () => undefined;
      contact.visible = false;
      const offset = new THREE.Vector3();
      const active = { value: false };
      deps.deskPointers.set(root, { offset, active });
      projectDeskPointer(rayLine.material, deps.deskWindowViewer, offset, active, true);
      projectDeskPointer(contact.material, deps.deskWindowViewer, offset, active, false);
      root.add(rayLine, contact);
      deps.pointerParts.push(rayLine, contact);
      const onSelect = (): void => {
        if (!root.visible || deps.disconnectedControllers.has(root) || deps.gripActive()) return;
        if (deps.handInput.activeHand(root) && deps.mutableState.keyborbEnabled) {
          if (!deps.sampleHand(root)?.tracked) return;
          const blocked = deps.suppressKeyboardRays();
          const target = blocked ? null : deps.targetFromController(root);
          if (
            !deps.priorityHandActions.has(String(getAction(target?.object)?.type)) &&
            (target?.object?.userData.keyborb || deps.keyborbInput.near(root) || blocked)
          ) {
            const mode = deps.inputMode();
            const targetId = deps.mutableState.inputTargetId;
            deps.updateKeyborbInput(0);
            if (mode !== deps.inputMode() || targetId !== deps.mutableState.inputTargetId) return;
            const key = deps.keyborbInput.nativePress(
              root,
              target?.object?.userData.keyborb ? (target.object as THREE.Mesh) : null,
            );
            if (key?.userData.modifier) deps.pressKeyborb(root, key);
            else if (key) deps.showHover(null);
            return;
          }
        }
        if (!deps.handInput.activeHand(root) && deps.suppressKeyboardRays()) {
          const key = deps.keyborbInput.hovered(root);
          if (key) deps.pressKeyborb(root, key, false);
          return;
        }
        if (!deps.handSelectionAllowed(root)) return;
        if (!root.visible || deps.suppressKeyboardRays()) return;
        if (
          deps.heldControllers.has(root) ||
          deps.controllerGamepads.get(root)?.buttons[1]?.pressed ||
          deps.disconnectedControllers.has(root)
        )
          return;
        const pressedAction = getAction(deps.targetFromController(root)?.object)?.type;
        if (pressedAction === 'pasteClipboard')
          deps.pendingPaste.set(
            root,
            deps.inputMode() === 'picture-url'
              ? deps.pictureUrlPasteToken
              : (deps.mutableState.inputTargetId ?? deps.mutableState.selectedTerminalId),
          );
        else if (pressedAction === 'copyToHost') deps.pendingPaste.set(root, COPY_TO_HOST);
        deps.onControllerSelect(root);
      };
      const onSelectEnd = (): void => {
        const lost = Boolean(deps.handInput.activeHand(root) && !deps.sampleHand(root)?.tracked);
        // The headset can report the release during a tracking gap while Keyborb still holds the key.
        if (deps.keyborbInput.nativeRelease(root)) {
          const key = deps.keyborbInput.commit(root);
          if (key && deps.keyborbKeyboard()) deps.commitKeyborb(root, key);
          deps.pokeSources.delete(root);
          deps.modifierPresses.delete(root);
        }
        deps.stripScrolls.delete(root);
        if (lost) return;
        deps.pendingPaste.delete(root);
        if (!deps.pokeSources.has(root)) deps.modifierPresses.delete(root);
        if (deps.mouseCaptures.has(root) && !deps.gripActive()) {
          deps.moveMouse(root, deps.targetFromController(root));
        }
        deps.releaseMouse(root);
        const selection = deps.textSelection();
        // A cancelled XR gesture emits selectend without the user-activation select event.
        if (selection?.source === root && selection.phase === 'dragging')
          deps.cancelTextSelection();
      };
      const onSelectComplete = (): void => {
        if (!deps.handSelectionAllowed(root)) return;
        if (!root.visible || deps.suppressKeyboardRays()) return;
        if (deps.pendingPaste.has(root)) {
          const id = deps.pendingPaste.get(root);
          deps.pendingPaste.delete(root);
          if (id === COPY_TO_HOST) {
            if (
              !deps.gripActive() &&
              !deps.disconnectedControllers.has(root) &&
              getAction(deps.targetFromController(root)?.object)?.type === 'copyToHost'
            )
              void deps.clipboardCtl.copyQuestToHost(root);
            return;
          }
          if (
            !deps.gripActive() &&
            !deps.disconnectedControllers.has(root) &&
            id &&
            getAction(deps.targetFromController(root)?.object)?.type === 'pasteClipboard'
          )
            void deps.clipboardCtl.pasteClipboard(id, root);
          return;
        }
        deps.copyTextSelection(root);
      };
      const onSqueeze = (event: Event, contactObject?: THREE.Group): void => {
        if (deps.handInput.activeHand(root) && !deps.sampleHand(root)?.pinching) return;
        if (
          !root.visible ||
          deps.disconnectedControllers.has(root) ||
          (deps.heldControllers.has(root) && !deps.contactGripArmed.has(root))
        )
          return;
        const wasNearKeyboard = deps.suppressKeyboardRays();
        const oldInputRoot = deps.inputRoot();
        deps.resetHandContact(root, true, true);
        if (contactObject && contactObject === oldInputRoot)
          contactObject = deps.inputRoot() ?? undefined;
        contactObject ??= deps.contactGripTarget(root) ?? undefined;
        deps.pendingPaste.delete(root);
        deps.releaseAllMouse();
        deps.modifierPresses.clear();
        deps.heldControllers.add(root);
        if (deps.radialMenu.root.visible && !deps.radialMenu.interactive) return;
        const target = contactObject || wasNearKeyboard ? null : deps.targetFromController(root);
        const hierarchy = deps.hierarchyTouchCtl.hierarchyGrab(root, contactObject, target);
        if (hierarchy.pane) {
          deps.contactGripArmed.delete(root);
          deps.hierarchyTouchCtl.startPanePull(root, hierarchy.pane, Boolean(target?.object));
          deps.cue('grab', root);
          return;
        }
        let object: THREE.Group | null =
          contactObject ?? (hierarchy.tree ? (deps.inputRoot() ?? null) : null);
        if (
          !object &&
          target &&
          target.kind === 'keyboard' &&
          deps.inputRoot() &&
          target.object &&
          deps.inputRoot()?.getObjectById(target.object.id)
        )
          object = deps.inputRoot();
        else if (!object && target?.object && deps.radialMenu.root.getObjectById(target.object.id))
          object = deps.radialMenu.root;
        else if (
          !object &&
          deps.hudRoot() &&
          target?.object &&
          deps.hudRoot()?.getObjectById(target.object.id)
        )
          object = deps.hudRoot();
        else if (!object && deps.widgetOwning(target?.object)) {
          object = deps.widgetOwning(target?.object)?.[1].root ?? null;
        } else if (!object && target?.terminalId && target.object) {
          const panel = deps.terminalPanels.panels.get(target.terminalId);
          if (panel?.root.getObjectById(target.object.id)) object = panel.root;
        }
        if (!object) {
          deps.contactGripArmed.add(root);
          return;
        }
        deps.contactGripArmed.delete(root);
        deps.paneFocus.cancelMotion(object);
        if (object.userData.terminalId) deps.selectTerminal(object.userData.terminalId as string);
        const other = [...deps.dragStates.entries()].find(
          ([controller, drag]) => controller !== root && drag.object === object,
        )?.[0];
        if (!deps.controllerGamepads.has(root)) {
          const gamepad = (event as Event & { data?: { gamepad?: Gamepad } }).data?.gamepad;
          if (gamepad) deps.controllerGamepads.set(root, gamepad);
        }
        deps.handInput.captureGrab(root, object, !contactObject && Boolean(target?.object));
        deps.cue('grab', root);
        if (other) {
          deps.handInput.captureGrab(other, object);
          deps.beginPairGrab(object, other, root);
        }
      };
      const onSqueezeEnd = (): void => {
        deps.contactGripArmed.delete(root);
        const object = deps.dragStates.get(root)?.object;
        deps.heldControllers.delete(root);
        deps.releaseGrab(root);
        if (object && deps.hierarchyTouchCtl.isPanePull(object)) {
          deps.hierarchyTouchCtl.finishPanePull(root, object);
          return;
        }
        if (object) deps.cue('release', root);
        if (object && ![...deps.dragStates.values()].some((drag) => drag.object === object)) {
          if (object === deps.hudRoot()) deps.saveUIPose('hud', object);
          else if (object === deps.inputRoot() && isTypingMode(deps.inputMode()))
            deps.saveKeyboardPose(object);
          if (object.userData.terminalId) deps.rememberTerminalPlacements();
          if (object.userData.widgetKey) {
            const kind = object.userData.widgetKey as WidgetKey;
            const widget = deps.widgets.get(kind);
            if (widget) deps.saveWidgetPose(kind, widget);
          }
        }
      };
      const onConnected = (event: Event): void => {
        onDisconnected();
        deps.handTrackingLost.delete(root);
        deps.handInputStates.set(root, { pinching: false, neutral: false, tracked: false });
        deps.disconnectedControllers.delete(root);
        rayLine.visible = true;
        const data = (
          event as Event & { data?: { gamepad?: Gamepad; handedness?: string; hand?: unknown } }
        ).data;
        const gamepad = data?.hand ? undefined : data?.gamepad;
        root.userData.inputSourceHand = data?.hand;
        deps.controllerHandedness.set(root, data?.handedness ?? 'none');
        if (gamepad?.buttons[4]?.pressed) deps.radialButtonDown.add(root);
        else deps.radialButtonDown.delete(root);
        if (gamepad?.buttons[5]?.pressed) deps.focusButtonDown.add(root);
        else deps.focusButtonDown.delete(root);
        if (gamepad) deps.controllerGamepads.set(root, gamepad);
        deps.syncKeyborb();
      };
      const onDisconnected = (): void => {
        deps.resetHandContact(root);
        deps.contactGripArmed.delete(root);
        if (deps.controllerHandedness.get(root) === 'right') deps.wristWatch.setVisible(false);
        deps.wristWatch.updateTouch(null);
        deps.handVisuals.get(root)?.hide();
        delete root.userData.inputSourceHand;
        deps.handTrackingLost.delete(root);
        deps.handInputStates.set(root, { pinching: false, neutral: false, tracked: false });
        deps.pendingPaste.delete(root);
        const selection = deps.textSelection();
        if (selection?.source === root) deps.cancelTextSelection(undefined, true);
        if (deps.warpEdit()?.controller === root) deps.finishWarp(false);
        deps.releaseMouse(root);
        deps.modifierPresses.delete(root);
        deps.radialButtonDown.delete(root);
        deps.disconnectedControllers.add(root);
        deps.heldControllers.delete(root);
        rayLine.visible = false;
        contact.visible = false;
        deps.controllerGamepads.delete(root);
        deps.controllerHandedness.delete(root);
        deps.focusButtonDown.delete(root);
        deps.releaseGrab(root);
        deps.setRecenterSince(null);
        const previous = deps.hoveredByController.get(root);
        deps.hoveredByController.delete(root);
        if (previous && ![...deps.hoveredByController.values()].includes(previous)) {
          const material = (previous as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          const modifier = previous.userData.modifier as keyof KeyModifiers | undefined;
          if (material?.color)
            material.color.setHex(
              (modifier && deps.modifierState.active[modifier]) || previous.userData.activeState
                ? deps.accent.hex
                : 0xffffff,
            );
        }
        root.userData.rayDistance = 0;
        deps.syncKeyborb();
      };
      const eventRoot = root as unknown as EventRoot;
      const onPoseEvent = (): void => {
        deps.handPosedAt.delete(root);
      };
      // Registered first so every handler below sees the event's fresh hand pose.
      for (const type of POSE_EVENTS) eventRoot.addEventListener(type, onPoseEvent);
      eventRoot.addEventListener('selectstart', onSelect);
      eventRoot.addEventListener('selectend', onSelectEnd);
      eventRoot.addEventListener('select', onSelectComplete);
      eventRoot.addEventListener('squeezestart', onSqueeze);
      const onNativeSqueezeEnd = (): void => {
        if (deps.handInput.activeHand(root) && deps.sampleHand(root)?.pinching) return;
        onSqueezeEnd();
      };
      eventRoot.addEventListener('squeezeend', onNativeSqueezeEnd);
      eventRoot.addEventListener('connected', onConnected);
      eventRoot.addEventListener('disconnected', onDisconnected);
      deps.controllerRoots.push(root);
      controllerListeners.push({
        root,
        onSelect,
        onSelectEnd,
        onSelectComplete,
        onSqueeze,
        onSqueezeEnd: onNativeSqueezeEnd,
        onConnected,
        onDisconnected,
        onPoseEvent,
      });
      deps.scene.add(root);
      deps.handGrabActions.set(root, {
        grab: (object) => onSqueeze(new Event('squeezestart'), object),
        release: onSqueezeEnd,
      });
      deps.handContacts.set(root, createHandContact());
      deps.keyboardProximity.set(root, createHandContact());
      const visual = createStandardHand({ armNearFade: deps.armNearFade });
      visual.setColor(deps.mutableState.handColor || null, deps.mutableState.armColor || null);
      deps.handVisuals.set(root, visual);
      deps.scene.add(visual.root);
      if (typeof renderer.xr.getControllerGrip === 'function') {
        const grip = renderer.xr.getControllerGrip(i);
        deps.controllerGrips.set(root, grip);
        deps.scene.add(grip);
      }
      if (typeof renderer.xr.getHand === 'function') {
        const hand = renderer.xr.getHand(i);
        deps.handRoots.set(root, hand);
        deps.handInputStates.set(root, { pinching: false, neutral: false, tracked: false });
        deps.scene.add(hand);
      }
    }
  };
  setupControllers();
  const dispose = (): void => {
    for (const {
      root,
      onSelect,
      onSelectEnd,
      onSelectComplete,
      onSqueeze,
      onSqueezeEnd,
      onConnected,
      onDisconnected,
      onPoseEvent,
    } of controllerListeners) {
      const eventRoot = root as unknown as EventRoot;
      for (const type of POSE_EVENTS) eventRoot.removeEventListener(type, onPoseEvent);
      eventRoot.removeEventListener('selectstart', onSelect);
      eventRoot.removeEventListener('selectend', onSelectEnd);
      eventRoot.removeEventListener('select', onSelectComplete);
      eventRoot.removeEventListener('squeezestart', onSqueeze);
      eventRoot.removeEventListener('squeezeend', onSqueezeEnd);
      eventRoot.removeEventListener('connected', onConnected);
      eventRoot.removeEventListener('disconnected', onDisconnected);
      deps.scene.remove(root);
      deps.disposeObject(root);
      root.clear();
    }
    controllerListeners.length = 0;
  };

  return { dispose };
};
