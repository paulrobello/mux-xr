import * as THREE from 'three';
import type { BackgroundMode } from '../../contracts';
import { validPose } from '../../pose-validation';
import type { NamedLayoutPane, NamedLayoutsStore } from '../../stores/named-layouts-store';
import { applyUIPose, type SavedUIPose } from '../../stores/ui-poses';
import type { TerminalPanel } from '../scene';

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
  /** The shared drag map; an entry aimed at a panel root interrupts that panel's tween. */
  dragStates(): ReadonlyMap<THREE.Group, { object: THREE.Group }>;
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

/** One panel's in-flight world-space tween from where it sits to its saved pose. */
interface RestoreMotion {
  root: THREE.Group;
  from: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: number };
  to: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: number };
  elapsed: number;
}

const ease = (value: number): number => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

/** Named, headset-local terminal panel layouts for the XR workspace. */
export const createNamedLayouts = (deps: NamedLayoutsDeps): NamedLayoutsController => {
  let placeholders: THREE.Group[] = [];
  const motions = new Map<string, RestoreMotion>();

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
  const startMotion = (id: string, panel: TerminalPanel, pose: SavedUIPose): void => {
    if (!validPose(pose, 100)) return;
    motions.set(id, {
      root: panel.root,
      from: {
        position: panel.root.position.clone(),
        quaternion: panel.root.quaternion.clone(),
        scale: (panel.root.scale.x + panel.root.scale.y + panel.root.scale.z) / 3,
      },
      to: {
        position: new THREE.Vector3(...pose.position),
        quaternion: new THREE.Quaternion(...pose.quaternion),
        scale: THREE.MathUtils.clamp(pose.scale, ...SCALE_LIMITS),
      },
      elapsed: 0,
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
            startMotion(pane.paneId, panel, pane.pose);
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
    if (!motions.size) return;
    const delta = Math.max(0, deltaSeconds);
    for (const [id, motion] of [...motions]) {
      if (deps.panels().get(id)?.root !== motion.root) {
        motions.delete(id);
        continue;
      }
      // A grab of the panel cancels its tween at the current pose; no snap-back, no fight.
      const grabbed = [...deps.dragStates().values()].some((drag) => drag.object === motion.root);
      if (grabbed) {
        motions.delete(id);
        continue;
      }
      motion.elapsed = Math.min(RESTORE_DURATION, motion.elapsed + delta);
      const amount = ease(motion.elapsed / RESTORE_DURATION);
      motion.root.position.lerpVectors(motion.from.position, motion.to.position, amount);
      motion.root.quaternion.slerpQuaternions(motion.from.quaternion, motion.to.quaternion, amount);
      motion.root.scale.setScalar(THREE.MathUtils.lerp(motion.from.scale, motion.to.scale, amount));
      if (motion.elapsed >= RESTORE_DURATION) {
        motions.delete(id);
        deps.settlePose(id);
      }
    }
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
    motions.clear();
  };

  return { saveCurrentLayout, applyLayout, update, deleteLayout, layoutNames, dispose };
};
