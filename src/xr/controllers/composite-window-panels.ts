import { applyUIEnvironment, createScalableLabel, type UIEnvironment } from '@par/xr-workspace';
import * as THREE from 'three';
import type { PaneDescriptor, TerminalSurface } from '../../contracts';
import type { AccentState } from '../accent-state';
import {
  keepLayoutAboveFloor,
  keepLayoutInsideRadius,
  workspaceFloorY,
  workspacePaneSafeRadius,
} from '../floor-layout';
import { actionData, type PanelAction, setAction } from '../panel-actions';
import { createLabelButton } from '../panel-ui';
import type { WorkspaceSceneState } from '../scene';
import { createTerminalMaterial } from '../terminal-material';
import { createTerminalTexture, type TerminalTexture } from '../terminal-texture';
import { createTerminalFrameAccentGeometry, createTerminalFrameGeometry } from '../terminal-warp';
import { type WindowPaneRect, windowPaneRects } from '../window-layout';

/**
 * One whole-window composite panel: a single grabbable root that shows every pane of one mux
 * window at the daemon's split proportions. Leaves whose pane is already open as an individual
 * pop-out panel reuse that surface; the rest stream through composite-owned surfaces created
 * by the scene's surface factory, so a pane never gains a second pane-controller surface.
 */
export interface CompositeWindowPanel {
  windowId: string;
  root: THREE.Group;
  leaves: Map<string, CompositeLeaf>;
}

/** One pane sub-surface inside a composite panel. */
export interface CompositeLeaf {
  pane: PaneDescriptor;
  surface: TerminalSurface;
  /** True when the composite created the surface and must dispose it on close. */
  owned: boolean;
  unsubscribe: () => void;
  textureSource: TerminalTexture;
  revision: number;
  screen: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  highlight: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  label: THREE.Mesh;
}

/**
 * Everything the composite-window-panels controller needs from the scene closure. Getters keep
 * live values, matching the closure reads the code replaces.
 */
export interface CompositeWindowPanelsDeps {
  scene: THREE.Scene;
  renderer(): THREE.WebGLRenderer | null;
  mutableState: WorkspaceSceneState;
  accent: AccentState;
  uiEnvironment: UIEnvironment;
  panelSize: { width: number; height: number };
  availablePanes(): readonly PaneDescriptor[];
  /** The pop-out surface a pane already streams through, when one exists. */
  sharedSurface(id: string): TerminalSurface | undefined;
  /** Scene surface factory for composite-owned surfaces; null leaves shared reuse only. */
  createSurface: ((pane: PaneDescriptor) => TerminalSurface | undefined) | null;
  disposeObject(object: THREE.Object3D): void;
  updateLabel(object: THREE.Mesh, label: string): void;
  notify(): void;
  /** The viewer pose placement clamps use: the XR camera while presenting, else the desktop camera. */
  viewer(): THREE.Camera;
}

export interface CompositeWindowPanelsController {
  /** Opens the composite for a window; false when no leaf could attach. */
  open(windowId: string): boolean;
  close(windowId: string): void;
  closeAll(): void;
  /** Closes composites whose window lost a leaf and refreshes labels from the snapshot. */
  prune(panes: readonly PaneDescriptor[]): void;
  /** Claims composite leaf and close actions; false when the action is not composite's. */
  handleAction(action: PanelAction, hit: THREE.Object3D): boolean;
  /** The typed-input surface for a leaf input target, or null for regular pane ids. */
  leafInputSurface(paneId: string | null): TerminalSurface | null;
  /** The pane id of the current leaf input target, or null when typing goes to the selection. */
  leafTargetId(): string | null;
  /** The composite roots, for ray reach and contact-grip candidate lists. */
  roots(): THREE.Group[];
  dispose(): void;
}

const COMPOSITE_WIDTH = 1.7;
const COMPOSITE_HEIGHT = 0.85;
const LEAF_GAP = 0.008;

export const createCompositeWindowPanels = (
  deps: CompositeWindowPanelsDeps,
): CompositeWindowPanelsController => {
  const composites = new Map<string, CompositeWindowPanel>();
  let inputLeaf: { windowId: string; paneId: string } | null = null;

  const disposeLeaf = (leaf: CompositeLeaf): void => {
    leaf.unsubscribe();
    leaf.textureSource.dispose();
    leaf.screen.material.map = null;
    deps.disposeObject(leaf.screen);
    deps.disposeObject(leaf.highlight);
    deps.disposeObject(leaf.label);
  };

  const close = (windowId: string): void => {
    const composite = composites.get(windowId);
    if (!composite) return;
    const closedLeafId = inputLeaf?.windowId === windowId ? inputLeaf.paneId : null;
    if (inputLeaf?.windowId === windowId) inputLeaf = null;
    for (const leaf of composite.leaves.values()) {
      if (leaf.owned) {
        leaf.surface.disconnect();
        leaf.surface.dispose();
      }
      disposeLeaf(leaf);
    }
    deps.scene.remove(composite.root);
    deps.disposeObject(composite.root);
    composites.delete(windowId);
    if (closedLeafId && deps.mutableState.inputTargetId === closedLeafId)
      deps.mutableState.inputTargetId = null;
    deps.notify();
  };

  /** Builds one leaf's meshes and its surface subscription. */
  const buildLeaf = (
    windowId: string,
    pane: PaneDescriptor,
    rect: WindowPaneRect,
  ): CompositeLeaf => {
    const existing = deps.sharedSurface(pane.id);
    const owned = !existing;
    const surface = existing ?? deps.createSurface?.(pane);
    if (!surface) throw new Error(`No surface available for ${pane.title}`);
    if (owned) {
      surface.setColorMode(deps.mutableState.terminalColorMode);
      surface.connect();
    }
    const innerWidth = COMPOSITE_WIDTH - 2 * LEAF_GAP;
    const innerHeight = COMPOSITE_HEIGHT - 2 * LEAF_GAP;
    const width = Math.max(0.02, rect.w * innerWidth - LEAF_GAP);
    const height = Math.max(0.02, rect.h * innerHeight - LEAF_GAP);
    const textureSource = createTerminalTexture(surface, deps.renderer() ?? undefined);
    textureSource.setFiltering(deps.mutableState.filtering);
    const highlight = new THREE.Mesh(
      new THREE.PlaneGeometry(width + 0.02, height + 0.02),
      new THREE.MeshBasicMaterial({
        color: deps.accent.hex,
        transparent: true,
        opacity: 0.85,
        forceSinglePass: true,
      }),
    );
    highlight.name = `composite-leaf-highlight-${pane.id}`;
    highlight.position.set(
      (rect.x + rect.w / 2 - 0.5) * COMPOSITE_WIDTH,
      -(rect.y + rect.h / 2 - 0.5) * COMPOSITE_HEIGHT,
      -0.002,
    );
    highlight.visible = false;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      createTerminalMaterial(textureSource.texture),
    );
    screen.name = `composite-leaf-screen-${pane.id}`;
    screen.position.copy(highlight.position);
    screen.position.z = 0;
    setAction(screen, { type: 'compositeLeaf', windowId, paneId: pane.id });
    screen.userData.compositeLeafId = pane.id;
    screen.userData.helpText = `${pane.title} · Send typed input to this pane`;
    const labelWidth = Math.max(0.24, Math.min(1.2, width * 0.9));
    const label = createScalableLabel(pane.title, labelWidth, 0.05, {
      background: '#102832',
    });
    label.name = `composite-leaf-label-${pane.id}`;
    label.position.set(screen.position.x, screen.position.y + height / 2 - 0.045, 0.002);
    const unsubscribe = surface.subscribe(() => {
      if (surface.revision !== leaf.revision) {
        leaf.revision = surface.revision;
        textureSource.update();
        if (screen.material.map !== textureSource.texture)
          screen.material.map = textureSource.texture;
      }
      if (surface.pane.title !== leaf.pane.title) {
        leaf.pane.title = surface.pane.title;
        deps.updateLabel(label, leaf.pane.title);
      }
      if (surface.pane.cols !== leaf.pane.cols || surface.pane.rows !== leaf.pane.rows) {
        leaf.pane.cols = surface.pane.cols;
        leaf.pane.rows = surface.pane.rows;
      }
    });
    const leaf: CompositeLeaf = {
      pane,
      surface,
      owned,
      unsubscribe,
      textureSource,
      revision: surface.revision,
      screen,
      highlight,
      label,
    };
    return leaf;
  };

  const open = (windowId: string): boolean => {
    if (composites.has(windowId)) return true;
    const panes = deps.availablePanes().filter((pane) => pane.windowId === windowId);
    const rects = windowPaneRects(panes);
    const windowName = panes[0]?.windowName || windowId;
    const root = new THREE.Group();
    root.name = `composite-panel-${windowId}`;
    root.userData.compositeWindowId = windowId;
    root.userData.scaleLimits = [0.3, 1.8];
    root.position.set(0, 1.45, -2.0);
    const frame = new THREE.Mesh(
      createTerminalFrameGeometry(
        { width: COMPOSITE_WIDTH, height: COMPOSITE_HEIGHT, radians: 0 },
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
          forceSinglePass: true,
        }),
        deps.uiEnvironment.texture,
      ),
    );
    frame.name = 'composite-frame';
    frame.position.z = -0.025;
    frame.raycast = () => undefined;
    root.add(frame);
    const frameAccent = new THREE.Mesh(
      createTerminalFrameAccentGeometry(
        { width: COMPOSITE_WIDTH, height: COMPOSITE_HEIGHT, radians: 0 },
        { chin: deps.mutableState.windowPreferences.frameChin },
      ),
      new THREE.MeshBasicMaterial({
        color: deps.accent.hex,
        transparent: true,
        side: THREE.DoubleSide,
        forceSinglePass: true,
      }),
    );
    frameAccent.name = 'composite-frame-accent';
    frameAccent.raycast = () => undefined;
    frame.add(frameAccent);
    const titleLabel = createLabelButton(
      `${windowName} · split layout`,
      0.8,
      0.09,
      actionData({ type: 'noop' }),
    );
    titleLabel.name = 'composite-title';
    titleLabel.position.set(0, COMPOSITE_HEIGHT / 2 + 0.07, 0.02);
    const closeButton = createLabelButton(
      'Close',
      0.3,
      0.08,
      actionData({ type: 'closeComposite', windowId }),
    );
    closeButton.name = 'composite-close';
    closeButton.position.set(0, -COMPOSITE_HEIGHT / 2 - 0.13, 0.02);
    root.add(titleLabel, closeButton);
    const composite: CompositeWindowPanel = { windowId, root, leaves: new Map() };
    composites.set(windowId, composite);
    let attached = 0;
    for (const pane of panes) {
      const rect = rects.get(pane.id);
      if (!rect) continue;
      try {
        const leaf = buildLeaf(windowId, pane, rect);
        composite.leaves.set(pane.id, leaf);
        root.add(leaf.highlight, leaf.screen, leaf.label);
        attached += 1;
      } catch {
        // A pane with no available surface is skipped; the composite still opens for the rest.
      }
    }
    if (!attached) {
      composites.delete(windowId);
      deps.disposeObject(root);
      return false;
    }
    if (inputLeaf && !composites.get(inputLeaf.windowId)?.leaves.has(inputLeaf.paneId))
      inputLeaf = null;
    deps.scene.add(root);
    const viewerPosition = new THREE.Vector3();
    deps.viewer().getWorldPosition(viewerPosition);
    keepLayoutInsideRadius(
      [root],
      workspacePaneSafeRadius(deps.mutableState.background, deps.mutableState.xrMode),
    );
    keepLayoutAboveFloor(
      [root],
      workspaceFloorY(deps.mutableState.background, deps.mutableState.xrMode),
      viewerPosition,
    );
    deps.notify();
    return true;
  };

  const prune = (panes: readonly PaneDescriptor[]): void => {
    const listed = new Set(panes.map((pane) => pane.id));
    for (const [windowId, composite] of [...composites]) {
      for (const [paneId, leaf] of composite.leaves) {
        if (listed.has(paneId)) {
          const fresh = panes.find((pane) => pane.id === paneId);
          if (fresh && fresh.title !== leaf.pane.title) {
            leaf.pane.title = fresh.title;
            deps.updateLabel(leaf.label, fresh.title);
          }
          continue;
        }
        composite.leaves.delete(paneId);
        if (leaf.owned) {
          leaf.surface.disconnect();
          leaf.surface.dispose();
        }
        disposeLeaf(leaf);
        composite.root.remove(leaf.highlight, leaf.screen, leaf.label);
      }
      if (!composite.leaves.size) close(windowId);
    }
  };

  const handleAction = (action: PanelAction, hit: THREE.Object3D): boolean => {
    if (action.type === 'compositeLeaf') {
      const windowId = String(action.windowId ?? '');
      const paneId = String(action.paneId ?? '');
      const composite = composites.get(windowId);
      const leaf = composite?.leaves.get(paneId);
      if (!composite || !leaf) return true;
      inputLeaf = { windowId, paneId };
      for (const [id, entry] of composite.leaves) entry.highlight.visible = id === paneId;
      deps.mutableState.inputTargetId = paneId;
      deps.mutableState.inputTargetTitle = leaf.pane.title;
      hit.userData.helpText = `${leaf.pane.title} · typed input target`;
      deps.notify();
      return true;
    }
    if (action.type === 'closeComposite') {
      close(String(action.windowId ?? ''));
      return true;
    }
    return false;
  };

  const leafInputSurface = (paneId: string | null): TerminalSurface | null => {
    if (!paneId || !inputLeaf || inputLeaf.paneId !== paneId) return null;
    return composites.get(inputLeaf.windowId)?.leaves.get(paneId)?.surface ?? null;
  };

  const leafTargetId = (): string | null => inputLeaf?.paneId ?? null;

  const roots = (): THREE.Group[] => [...composites.values()].map((composite) => composite.root);

  const closeAll = (): void => {
    for (const windowId of [...composites.keys()]) close(windowId);
  };

  const dispose = (): void => {
    for (const windowId of [...composites.keys()]) close(windowId);
  };

  return {
    open,
    close,
    closeAll,
    prune,
    handleAction,
    leafInputSurface,
    leafTargetId,
    roots,
    dispose,
  };
};
