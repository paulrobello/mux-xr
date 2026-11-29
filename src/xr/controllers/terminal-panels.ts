import { applyUIEnvironment, createScalableLabel, type UIEnvironment } from '@par/xr-workspace';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  KeyModifiers,
  TerminalDiagnostics,
  TerminalMouseInput,
  TerminalSurface,
  TerminalView,
} from '../../contracts';
import { getControlHelp, getControlHelpFor } from '../../control-help';
import type { createTerminalWarpStore } from '../../stores/terminal-warp-store';
import type { SavedUIPose } from '../../stores/ui-poses';
import { paneHeading, processBadge } from '../../terminal/lifecycle';
import type { AccentState } from '../accent-state';
import type { BellFeedStore } from '../bell-feed';
import { clusteredRaycast } from '../clustered-raycast';
import {
  keepLayoutAboveFloor,
  keepLayoutInsideRadius,
  workspaceFloorY,
  workspacePaneSafeRadius,
} from '../floor-layout';
import type { PaneFocus } from '../pane-focus';
import { actionData, setAction } from '../panel-actions';
import { createLabelButton } from '../panel-ui';
import type { TerminalPanel, WorkspaceSceneState } from '../scene';
import type { InputMode } from '../scene-context';
import { createTerminalMaterial, setTerminalBackgroundOpacity } from '../terminal-material';
import { createTerminalTexture } from '../terminal-texture';
import { createTerminalFrameAccentGeometry, createTerminalFrameGeometry } from '../terminal-warp';

type ScrollStripMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

/** One held mouse cell per pointer source, keyed by controller or pointer id. */
export interface TerminalMouseCapture {
  id: string;
  col: number;
  row: number;
  button: TerminalMouseInput['button'];
  modifiers?: KeyModifiers;
}

/**
 * Everything the terminal-panels controller needs from the scene closure. Getters keep live
 * values, matching the closure reads the code replaces.
 */
export interface TerminalPanelsDeps {
  scene: THREE.Scene;
  renderer(): THREE.WebGLRenderer | null;
  mutableState: WorkspaceSceneState;
  accent: AccentState;
  uiEnvironment: UIEnvironment;
  paneFocus: PaneFocus;
  warpStore: ReturnType<typeof createTerminalWarpStore>;
  warpKey(surface: TerminalView & TerminalDiagnostics): string;
  filterVersion(): number;
  bellFeed(): BellFeedStore;
  mouseCaptures(): Map<THREE.Group | number, TerminalMouseCapture>;
  terminalScreens: THREE.Mesh[];
  terminalPoseCache: Map<string, SavedUIPose>;
  terminalRestoredPoses: Map<string, SavedUIPose>;
  dragStates: ReadonlyMap<THREE.Group, { object: THREE.Group }>;
  disposeObject(object: THREE.Object3D): void;
  updateLabel(object: THREE.Mesh, label: string): void;
  inputRoot(): THREE.Group | null;
  inputMode(): InputMode;
  refreshInputRoot(mode: InputMode): void;
  clearInputCapture(): void;
  clearInputRoot(): void;
  notify(): void;
  clearArmedPasteForPane(id: string): void;
  cancelTextSelection(id?: string, draggingOnly?: boolean): void;
  releaseMouse(source: THREE.Group | number): void;
  releaseGrab(controller: THREE.Group): void;
  warpEdit(): { id: string } | null;
  finishWarp(commit: boolean): void;
  syncPanelGrid(panel: TerminalPanel, requestFloorCorrection?: boolean): void;
  showScrollStrips(panel: TerminalPanel): void;
  setSelectedVisual(): void;
  syncFocusQuadLayer(): void;
  poseViewer(): THREE.Camera;
  panelSize: { width: number; height: number };
  scrollStrip: { width: number; opacity: number };
}

export interface TerminalPanelsController {
  /** The registered panels, shared with the closure the way `dragStates` is shared. */
  readonly panels: Map<string, TerminalPanel>;
  /** Takes the full surface: the panel stores it and reads every other facet through it. */
  addTerminal(surface: TerminalSurface): void;
  removeTerminal(id: string): void;
  applyTerminalOpacity(panel: TerminalPanel): void;
  cellAtUV(panel: TerminalPanel, uv: THREE.Vector2): { col: number; row: number };
  syncPanelFrame(panel: TerminalPanel): void;
  /** Advances entrance fades; the scene registers this once on its frame updaters. */
  update(deltaSeconds: number): void;
  /** No timers or listeners of its own; panel cleanup runs through `removeTerminal`. */
  dispose(): void;
}

/** Terminal panel registration, removal, frame and opacity state for the XR workspace. */
const ENTRANCE_FADE_DURATION = 0.25;

export const createTerminalPanels = (deps: TerminalPanelsDeps): TerminalPanelsController => {
  const panels = new Map<string, TerminalPanel>();
  /** Panels fading in since they were added; materials return to canonical opacity on land. */
  const entrances = new Map<string, { elapsed: number }>();
  const { width: PANEL_WIDTH, height: PANEL_HEIGHT } = deps.panelSize;
  const { width: SCROLL_STRIP_WIDTH, opacity: SCROLL_STRIP_OPACITY } = deps.scrollStrip;

  const cellAtUV = (panel: TerminalPanel, uv: THREE.Vector2): { col: number; row: number } => {
    panel.texture.updateMatrix();
    const sampled = uv.clone().applyMatrix3(panel.texture.matrix);
    return {
      col: THREE.MathUtils.clamp(
        Math.floor(sampled.x * panel.surface.cols),
        0,
        panel.surface.cols - 1,
      ),
      row: THREE.MathUtils.clamp(
        Math.floor((1 - sampled.y) * panel.surface.rows),
        0,
        panel.surface.rows - 1,
      ),
    };
  };
  const syncPanelFrame = (panel: TerminalPanel): void => {
    const span = {
      width: panel.width,
      height: panel.height,
      radians: THREE.MathUtils.degToRad(Math.max(0, panel.geometryCurvature)),
    };
    const options = { chin: deps.mutableState.windowPreferences.frameChin };
    panel.frame.geometry.dispose();
    panel.frame.geometry = createTerminalFrameGeometry(span, options);
    panel.frameAccent.geometry.dispose();
    panel.frameAccent.geometry = createTerminalFrameAccentGeometry(span, options);
  };
  const addTerminal = (surface: TerminalSurface): void => {
    if (panels.has(surface.pane.id)) return;
    const occupied = new Set([...panels.values()].map((panel) => panel.root.userData.initialSlot));
    let index = 0;
    while (occupied.has(index)) index += 1;
    const defaultPosition = new THREE.Vector3(
      index % 2 === 0 ? -0.87 : 0.87,
      1.5 - Math.floor(index / 2) * 0.95,
      -1.5,
    );
    const root = new THREE.Group();
    root.name = `terminal-panel-${surface.pane.id}`;
    root.userData.terminalId = surface.pane.id;
    root.userData.initialSlot = index;
    root.userData.scaleLimits = [0.3, 1.8];
    root.position.copy(defaultPosition);
    root.rotation.y = index % 2 === 0 ? 0.06 : -0.06;
    const textureSource = createTerminalTexture(surface, deps.renderer() ?? undefined);
    textureSource.setFiltering(deps.mutableState.filtering);
    const texture = textureSource.texture;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(PANEL_WIDTH, PANEL_HEIGHT),
      createTerminalMaterial(texture),
    );
    screen.name = 'terminal-surface';
    root.add(screen);
    const frame = new THREE.Mesh(
      createTerminalFrameGeometry(
        { width: PANEL_WIDTH, height: PANEL_HEIGHT, radians: 0 },
        { chin: deps.mutableState.windowPreferences.frameChin },
      ),
      applyUIEnvironment(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.62,
          metalness: 0.35,
          emissive: deps.accent.hex,
          emissiveIntensity: 0,
          side: THREE.DoubleSide,
          // Under glass opacity the default back-then-front pair marks the material changed
          // twice per draw. One pass measured 0 front and 5 back pixels of difference at 0.5.
          forceSinglePass: true,
        }),
        deps.uiEnvironment.texture,
      ),
    );
    frame.name = 'terminal-frame';
    frame.position.z = -0.025;
    // Controller rays reach the pane every frame; the bezel has over 1,500 triangles.
    frame.raycast = clusteredRaycast;
    root.add(frame);
    const frameAccent = new THREE.Mesh(
      createTerminalFrameAccentGeometry(
        { width: PANEL_WIDTH, height: PANEL_HEIGHT, radians: 0 },
        { chin: deps.mutableState.windowPreferences.frameChin },
      ),
      new THREE.MeshBasicMaterial({
        color: deps.accent.hex,
        transparent: true,
        side: THREE.DoubleSide,
        // Unlit uniform colour blends identically in any order, so the back-then-front pass is
        // wasted. Revisit if the accent gains a texture, vertex colours or lighting.
        forceSinglePass: true,
      }),
    );
    frameAccent.name = 'terminal-frame-accent';
    frameAccent.raycast = () => undefined;
    frame.add(frameAccent);
    const createScrollStrip = (name: string): ScrollStripMesh => {
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(SCROLL_STRIP_WIDTH, PANEL_HEIGHT),
        new THREE.MeshBasicMaterial({
          color: deps.accent.hex,
          transparent: true,
          opacity: SCROLL_STRIP_OPACITY,
          side: THREE.DoubleSide,
          // A flat unlit plane blends identically in one pass. The default back-then-front pair
          // also marks the material changed twice per draw, rebuilding its program parameters.
          forceSinglePass: true,
        }),
      );
      // Widgets draw at renderOrder 1 after the transparent panes, so a renderOrder-0 strip that
      // skips depth would let a photo behind the pane paint over the track.
      strip.renderOrder = 0.5;
      strip.name = name;
      setAction(strip, { type: 'scrollStrip' });
      Object.assign(strip.userData, {
        terminalId: surface.pane.id,
        excludeFromBounds: true,
        helpText: getControlHelp({ type: 'scrollStrip' }),
      });
      // The three grip marks share one mesh, one draw instead of three.
      const marks = [-0.025, 0, 0.025].map((offset) =>
        new THREE.PlaneGeometry(SCROLL_STRIP_WIDTH * 0.5, 0.006).translate(0, offset, 0),
      );
      const grip = new THREE.Mesh(
        mergeGeometries(marks),
        new THREE.MeshBasicMaterial({ color: deps.accent.hex, transparent: true, opacity: 0.7 }),
      );
      grip.renderOrder = 0.6;
      for (const mark of marks) mark.dispose();
      grip.name = 'terminal-scroll-strip-grip';
      grip.position.z = 0.001;
      grip.userData.excludeFromBounds = true;
      grip.raycast = () => undefined;
      strip.add(grip);
      root.add(strip);
      return strip;
    };
    const scrollStrips = {
      right: createScrollStrip('terminal-scroll-strip'),
      left: createScrollStrip('terminal-scroll-strip-left'),
    };
    root.userData.fontZoom = 1;
    const titleLabel = createLabelButton(
      paneHeading(surface.pane.title, surface.status, surface.process, surface.error, 28),
      0.92,
      0.08,
      {
        terminalId: surface.pane.id,
        terminalTitle: true,
      },
    );
    titleLabel.userData.helpText = surface.error ?? titleLabel.userData.helpText;
    titleLabel.position.set(0, 0.47, 0.02);
    const bellLabel = createScalableLabel('BELL', 0.18, 0.08, {
      background: '#302718',
      border: '#e4a84a',
    });
    Object.assign(bellLabel.userData, {
      terminalId: surface.pane.id,
      terminalTitle: true,
      helpText: 'Bell pending. Select this pane to clear it.',
    });
    bellLabel.name = 'terminal-bell-indicator';
    bellLabel.userData.helpText = 'Bell pending. Select this pane to clear it.';
    bellLabel.position.set(0.58, 0.47, 0.02);
    bellLabel.visible = Boolean(surface.bellPending);
    if (surface.bellPending) deps.bellFeed().pushBell(surface.pane.id, surface.pane.title);
    const connectionButton = createLabelButton(
      ['connected', 'connecting'].includes(String(surface.status)) ? 'Disconnect' : 'Reconnect',
      0.46,
      0.08,
      actionData({
        type: 'toggleConnection',
        terminalId: surface.pane.id,
        status: surface.status,
      }),
    );
    const closeButton = createLabelButton(
      'Close view',
      0.38,
      0.08,
      actionData({ type: 'closePane', terminalId: surface.pane.id }),
    );
    const bringButton = createLabelButton(
      'Bring here',
      0.36,
      0.08,
      actionData({ type: 'bringHere', terminalId: surface.pane.id }, { excludeFromBounds: true }),
    );
    root.add(titleLabel, bellLabel, connectionButton, closeButton, bringButton);
    const panel: TerminalPanel = {
      id: surface.pane.id,
      surface,
      root,
      screen,
      texture,
      textureSource,
      frame,
      frameAccent,
      scrollStrips,
      unsubscribe: () => undefined,
      defaultPosition,
      titleLabel,
      bellLabel,
      connectionButton,
      closeButton,
      bringButton,
      width: PANEL_WIDTH,
      height: 0,
      revision: surface.revision,
      status: String(surface.status),
      heldBadge: processBadge(surface.process, surface.status) ?? '',
      title: surface.pane.title,
      error: surface.error,
      renderQuality: 'full',
      pendingQuality: null,
      qualitySince: 0,
      gazeSince: null,
      gazeFullAt: Number.NEGATIVE_INFINITY,
      filterVersion: deps.filterVersion(),
      filterGaze: false,
      filterGazeAt: 0,
      curvature: deps.warpStore.get(
        deps.warpKey(surface),
        deps.mutableState.windowPreferences.defaultCurvature,
      ),
      geometryCurvature: -1,
      focusCurvature: null,
      opacity: deps.warpStore.getOpacity(
        deps.warpKey(surface),
        deps.mutableState.windowPreferences.defaultOpacity,
      ),
    };
    deps.syncPanelGrid(panel, false);
    applyTerminalOpacity(panel);
    panel.unsubscribe = surface.subscribe(() => {
      deps.syncPanelGrid(panel);
      if (surface.revision !== panel.revision) {
        panel.revision = surface.revision;
        textureSource.update();
        if (panel.texture !== textureSource.texture) {
          panel.texture = textureSource.texture;
          screen.material.map = panel.texture;
        }
      }
      const status = String(surface.status);
      const statusChanged = status !== panel.status;
      const errorChanged = surface.error !== panel.error;
      const heldBadge = processBadge(surface.process, surface.status) ?? '';
      const heldChanged = heldBadge !== panel.heldBadge;
      const bell = Boolean(surface.bellPending);
      if (bell && !panel.bellLabel.visible)
        deps.bellFeed().pushBell(surface.pane.id, surface.pane.title);
      // Every acknowledge path (selection, focus, main's selectPane) lowers bellPending.
      if (!bell && panel.bellLabel.visible) deps.bellFeed().clearPane(surface.pane.id);
      panel.bellLabel.visible = bell;
      if (statusChanged) {
        panel.status = status;
        panel.connectionButton.userData.status = status;
        panel.connectionButton.userData.helpText = getControlHelpFor(
          panel.connectionButton.userData,
        );
        deps.updateLabel(
          panel.connectionButton,
          ['connected', 'connecting'].includes(status) ? 'Disconnect' : 'Reconnect',
        );
      }
      if (surface.pane.title !== panel.title || statusChanged || errorChanged || heldChanged) {
        panel.title = surface.pane.title;
        panel.heldBadge = heldBadge;
        deps.updateLabel(
          panel.titleLabel,
          paneHeading(surface.pane.title, surface.status, surface.process, surface.error, 28),
        );
        deps.notify();
      }
      if (errorChanged) {
        panel.error = surface.error;
        panel.titleLabel.userData.helpText = surface.error;
      }
    });
    panels.set(panel.id, panel);
    deps.showScrollStrips(panel);
    deps.terminalScreens.push(screen);
    deps.scene.add(root);
    // Opening a pane must leave every other terminal where it is (the agent-board row
    // contract), so the new panel clamps itself into the safe region instead of arming the
    // whole-layout floor pass, which lifts and re-faces the other panels toward the viewer.
    const viewer = deps.poseViewer();
    viewer.updateMatrixWorld(true);
    keepLayoutInsideRadius(
      [root],
      workspacePaneSafeRadius(deps.mutableState.background, deps.mutableState.xrMode),
    );
    keepLayoutAboveFloor(
      [root],
      workspaceFloorY(deps.mutableState.background, deps.mutableState.xrMode),
      viewer.getWorldPosition(new THREE.Vector3()),
    );
    if (!deps.mutableState.selectedTerminalId) {
      deps.mutableState.selectedTerminalId = panel.id;
      deps.mutableState.focusedTerminalId = panel.id;
      deps.syncFocusQuadLayer();
    }
    deps.setSelectedVisual();
    deps.paneFocus.add(root);
    if (deps.inputRoot() && deps.inputMode() === 'arrange') deps.refreshInputRoot('arrange');
    entrances.set(panel.id, { elapsed: 0 });
    deps.notify();
  };
  const removeTerminal = (id: string): void => {
    const panel = panels.get(id);
    if (!panel) return;
    // The panel unsubscribes from its surface, so its bell's falling edge never arrives.
    deps.bellFeed().clearPane(id);
    deps.clearArmedPasteForPane(id);
    deps.cancelTextSelection(id);
    if (deps.warpEdit()?.id === id) deps.finishWarp(false);
    deps.terminalScreens.splice(deps.terminalScreens.indexOf(panel.screen), 1);
    deps.paneFocus.remove(panel.root);
    deps.mutableState.focusModeTerminalId = deps.paneFocus.activeId;
    for (const [source, capture] of deps.mouseCaptures())
      if (capture.id === id) deps.releaseMouse(source);
    panel.unsubscribe();
    entrances.delete(id);
    deps.scene.remove(panel.root);
    panel.textureSource.dispose();
    panel.screen.material.map = null;
    deps.disposeObject(panel.root);
    panels.delete(id);
    deps.terminalPoseCache.delete(id);
    deps.terminalRestoredPoses.delete(id);
    if (deps.inputRoot() && deps.inputMode() === 'arrange') deps.refreshInputRoot('arrange');
    deps.dragStates.forEach((drag, controller) => {
      if (drag.object.userData.terminalId === id) deps.releaseGrab(controller);
    });
    if (deps.mutableState.inputTargetId === id) {
      deps.clearInputCapture();
      deps.clearInputRoot();
    }
    if (deps.mutableState.selectedTerminalId === id)
      deps.mutableState.selectedTerminalId = panels.keys().next().value ?? null;
    if (deps.mutableState.focusedTerminalId === id)
      deps.mutableState.focusedTerminalId = deps.mutableState.selectedTerminalId;
    deps.syncFocusQuadLayer();
    deps.setSelectedVisual();
    deps.notify();
  };
  const applyTerminalOpacity = (panel: TerminalPanel): void =>
    deps.paneFocus.rebase(panel.root, () => applyTerminalOpacityNow(panel));
  /** Multiplies every panel material's opacity by an entrance factor in [0, 1]. */
  const applyEntranceFade = (panel: TerminalPanel, factor: number): void => {
    setTerminalBackgroundOpacity(panel.screen.material, panel.opacity * factor);
    panel.frame.material.opacity = panel.opacity * factor;
    panel.frame.material.transparent = true;
    panel.frame.material.depthWrite = factor >= 1;
    panel.frameAccent.material.opacity =
      (panel.id === deps.mutableState.selectedTerminalId ? 1 : panel.opacity) * factor;
    for (const strip of Object.values(panel.scrollStrips))
      strip.material.opacity = SCROLL_STRIP_OPACITY * factor;
  };
  const applyTerminalOpacityNow = (panel: TerminalPanel): void => {
    setTerminalBackgroundOpacity(panel.screen.material, panel.opacity);
    const frame = panel.frame.material;
    const transparent = panel.opacity < 1;
    frame.opacity = panel.opacity;
    panel.frameAccent.material.opacity =
      panel.id === deps.mutableState.selectedTerminalId ? 1 : panel.opacity;
    panel.frameAccent.material.depthWrite = !transparent;
    if (frame.transparent === transparent) return;
    frame.transparent = transparent;
    frame.depthWrite = !transparent;
    frame.needsUpdate = true;
  };
  const update = (deltaSeconds: number): void => {
    if (!entrances.size) return;
    const delta = Math.max(0, deltaSeconds);
    for (const [id, entrance] of [...entrances]) {
      const panel = panels.get(id);
      if (!panel) {
        entrances.delete(id);
        continue;
      }
      entrance.elapsed = Math.min(ENTRANCE_FADE_DURATION, entrance.elapsed + delta);
      const factor = entrance.elapsed / ENTRANCE_FADE_DURATION;
      applyEntranceFade(panel, factor);
      if (entrance.elapsed >= ENTRANCE_FADE_DURATION) {
        entrances.delete(id);
        // Canonical material state, exactly as a panel that never faded would sit.
        applyTerminalOpacityNow(panel);
      }
    }
  };

  const dispose = (): void => {};

  return {
    panels,
    addTerminal,
    removeTerminal,
    applyTerminalOpacity,
    cellAtUV,
    syncPanelFrame,
    update,
    dispose,
  };
};
