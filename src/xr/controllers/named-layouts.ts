import * as THREE from 'three';
import type { BackgroundMode } from '../../contracts';
import { validPose } from '../../pose-validation';
import type { NamedLayoutPane, NamedLayoutsStore } from '../../stores/named-layouts-store';
import { applyUIPose, type SavedUIPose } from '../../stores/ui-poses';
import type { TerminalPanel } from '../scene';
import type { PanelMotion, PanelMotionTarget } from './panel-motion';

/**
 * Everything the named-layouts controller needs from the scene closure. Getters keep live values,
 * matching the closure reads the extracted controllers replace.
 */
export interface NamedLayoutsDeps {
  store: NamedLayoutsStore;
  /** The normalized streamer endpoint layouts persist under, or null when unknown. */
  serverKey(): string | null;
  /** The live terminal panels, keyed by pane id. */
  panels(): ReadonlyMap<string, TerminalPanel>;
  /** Captures a panel's current world pose the way focus mode and grabs see it. */
  capturePose(panel: TerminalPanel): SavedUIPose;
  /** Applies a saved pose instantly; the restore path focus mode also reads. */
  applyPose(id: string, pose: SavedUIPose): void;
  /** Records a saved pose into the scene caches without moving the panel; tweens land later. */
  recordPose(id: string, pose: SavedUIPose): void;
  /** Runs the post-restore floor pass for a panel whose tween just landed. */
  settlePose(id: string): void;
  /** The shared single-writer motion registry; restore tweens and entrances both live here. */
  motion: PanelMotion;
  /** True while focus mode holds a panel; applies then land instantly instead of tweening. */
  focusActive(): boolean;
  fontZoomOf(panel: TerminalPanel): number;
  applyFontZoom(panel: TerminalPanel, zoom: number): void;
  glassOpacityOf(panel: TerminalPanel): number;
  applyGlassOpacity(id: string, value: number): void;
  /** The current background mode id, or null when unknown. */
  background(): BackgroundMode | null;
  setBackground(mode: BackgroundMode): void;
  scene: THREE.Scene;
  /** Builds the title label a placeholder carries. */
  createPlaceholderLabel(text: string): THREE.Object3D;
  disposeObject(object: THREE.Object3D): void;
  /** Rebuilds the Arrange surface so its layout rows follow the store. */
  refreshArrange(): void;
  notify(): void;
}

export interface NamedLayoutsController {
  /** Snapshots every attached panel under the name, or false when the save is invalid. */
  saveCurrentLayout(name: string): boolean;
  /**
   * Restores matched panels with a short world-space tween toward their saved poses, places
   * placeholders at saved poses for panes that are not attached, and switches the background only
   * when the layout saved one and it differs. Null for an unknown name. A grab of a panel cancels
   * its tween at the current pose; a second apply replaces the first's tweens.
   */
  applyLayout(name: string): { applied: number; placeholders: number } | null;
  /** Advances every in-flight restore tween; registered on the scene's frame updaters. */
  update(deltaSeconds: number): void;
  /** Removes the saved record only; panels already placed stay where they are. */
  deleteLayout(name: string): boolean;
  layoutNames(): string[];
  /** Removes every placeholder and cancels every in-flight tween. */
  dispose(): void;
}

export const PLACEHOLDER_NAME = 'named-layout-placeholder';
export const PLACEHOLDER_BACKING_NAME = 'named-layout-placeholder-backing';

const RESTORE_DURATION = 0.35;
const SCALE_LIMITS: [number, number] = [0.3, 1.8];

/** Named, headset-local terminal panel layouts for the XR workspace. */
export const createNamedLayouts = (deps: NamedLayoutsDeps): NamedLayoutsController => {
  let placeholders: THREE.Group[] = [];

  const removePlaceholders = (): void => {
    for (const placeholder of placeholders) {
      deps.scene.remove(placeholder);
      deps.disposeObject(placeholder);
    }
    placeholders = [];
  };

  const addPlaceholder = (pane: NamedLayoutPane): void => {
    const root = new THREE.Group();
    root.name = PLACEHOLDER_NAME;
    root.userData.namedLayoutPlaceholder = pane.paneId;
    const backing = new THREE.Mesh(
      new THREE.PlaneGeometry(1.42, 0.8),
      new THREE.MeshBasicMaterial({ color: 0x30343c, transparent: true, opacity: 0.35 }),
    );
    backing.name = PLACEHOLDER_BACKING_NAME;
    backing.raycast = () => undefined;
    root.add(backing);
    const label = deps.createPlaceholderLabel(pane.title || 'Unavailable pane');
    label.position.set(0, 0.5, 0.02);
    root.add(label);
    if (pane.pose) applyUIPose(root, pane.pose, [0.3, 1.8], 100);
    deps.scene.add(root);
    placeholders.push(root);
  };

  /** Replaces a panel's tween with one landing exactly where a direct restore would leave it. */
  const startRestoreMotion = (id: string, panel: TerminalPanel, pose: SavedUIPose): void => {
    if (!validPose(pose, 100)) return;
    const to: PanelMotionTarget = {
      position: new THREE.Vector3(...pose.position),
      quaternion: new THREE.Quaternion(...pose.quaternion),
      scale: THREE.MathUtils.clamp(pose.scale, ...SCALE_LIMITS),
    };
    deps.motion.start(id, panel.root, to, {
      duration: RESTORE_DURATION,
      onLand: () => deps.settlePose(id),
    });
  };

  const saveCurrentLayout = (name: string): boolean => {
    const server = deps.serverKey();
    if (!server) return false;
    const attached = [...deps.panels().values()];
    if (!attached.length) return false;
    const panes = attached.map((panel) => {
      const pane = panel.surface.pane;
      return {
        paneId: panel.id,
        workspaceId: pane.workspaceId,
        sessionId: pane.sessionId,
        windowId: pane.windowId,
        title: pane.title,
        pose: deps.capturePose(panel),
        fontZoom: deps.fontZoomOf(panel),
        glassOpacity: deps.glassOpacityOf(panel),
      };
    });
    const saved = deps.store.save(server, name, { panes, background: deps.background() });
    if (saved) {
      deps.refreshArrange();
      deps.notify();
    }
    return saved;
  };

  const applyLayout = (name: string): { applied: number; placeholders: number } | null => {
    const server = deps.serverKey();
    if (!server) return null;
    const layout = deps.store.read(server, name);
    if (!layout) return null;
    removePlaceholders();
    let applied = 0;
    let placed = 0;
    for (const pane of layout.panes) {
      const panel = deps.panels().get(pane.paneId);
      if (
        panel &&
        panel.surface.pane.workspaceId === pane.workspaceId &&
        panel.surface.pane.sessionId === pane.sessionId &&
        panel.surface.pane.windowId === pane.windowId
      ) {
        if (pane.pose) {
          // Focus mode owns focused-root transforms, so a restore there lands instantly the way
          // it did before tweens existed; the tween path stays grab-only.
          if (deps.focusActive()) deps.applyPose(pane.paneId, pane.pose);
          else {
            deps.recordPose(pane.paneId, pane.pose);
            startRestoreMotion(pane.paneId, panel, pane.pose);
          }
        }
        if (pane.fontZoom !== undefined) deps.applyFontZoom(panel, pane.fontZoom);
        if (pane.glassOpacity !== undefined) deps.applyGlassOpacity(pane.paneId, pane.glassOpacity);
        applied += 1;
      } else {
        addPlaceholder(pane);
        placed += 1;
      }
    }
    if (layout.background && layout.background !== deps.background())
      deps.setBackground(layout.background);
    deps.refreshArrange();
    deps.notify();
    return { applied, placeholders: placed };
  };

  const update = (deltaSeconds: number): void => {
    deps.motion.update(deltaSeconds);
  };

  const deleteLayout = (name: string): boolean => {
    const server = deps.serverKey();
    if (!server) return false;
    const removed = deps.store.remove(server, name);
    if (removed) {
      deps.refreshArrange();
      deps.notify();
      return true;
    }
    return false;
  };

  const layoutNames = (): string[] => {
    const server = deps.serverKey();
    if (!server) return [];
    return deps.store.list(server).map((entry) => entry.name);
  };

  const dispose = (): void => {
    removePlaceholders();
    deps.motion.cancelAll();
  };

  return { saveCurrentLayout, applyLayout, update, deleteLayout, layoutNames, dispose };
};
