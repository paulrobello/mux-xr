import * as THREE from 'three';
import type { TerminalPanel } from '../scene';

/**
 * Everything the panel-motion controller needs from the scene closure. Getters keep live values,
 * matching the closure reads the extracted controllers replace.
 */
export interface PanelMotionDeps {
  panels(): ReadonlyMap<string, TerminalPanel>;
  /** The shared drag map; an entry aimed at a panel root cancels that panel's motion. */
  dragStates(): ReadonlyMap<THREE.Group, { object: THREE.Group }>;
  /** True while focus mode holds a panel; motions land instantly instead of tweening. */
  focusActive(): boolean;
}

export interface PanelMotionTarget {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: number;
}

export interface PanelMotionStartOptions {
  duration?: number;
  onLand?: () => void;
}

export interface PanelMotion {
  /**
   * Tweens the root from its current transform to `to`, replacing any in-flight motion for the
   * id. A grab of the panel cancels at the current pose; a removed panel drops its motion.
   */
  start(id: string, root: THREE.Group, to: PanelMotionTarget, opts?: PanelMotionStartOptions): void;
  /** Cancels the id's in-flight motion without landing; a direct transform write calls this first. */
  cancel(id: string): void;
  /** Advances every in-flight motion; the scene registers this once on its frame updaters. */
  update(deltaSeconds: number): void;
  /** Cancels every in-flight motion. */
  cancelAll(): void;
}

/** One panel's in-flight world-space tween. */
interface Motion {
  root: THREE.Group;
  from: PanelMotionTarget;
  to: PanelMotionTarget;
  elapsed: number;
  duration: number;
  onLand: (() => void) | null;
}

const RESTORE_DURATION = 0.35;
const ease = (value: number): number => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

/**
 * The single per-frame transform writer for terminal panel roots. Layout restores go through it,
 * so a tween and a direct writer never fight one panel's pose; entrances animate opacity in the
 * terminal-panels controller instead, which touches no transform.
 */
export const createPanelMotion = (deps: PanelMotionDeps): PanelMotion => {
  const motions = new Map<string, Motion>();

  const start: PanelMotion['start'] = (id, root, to, opts) => {
    if (deps.focusActive()) return;
    motions.set(id, {
      root,
      from: {
        position: root.position.clone(),
        quaternion: root.quaternion.clone(),
        scale: (root.scale.x + root.scale.y + root.scale.z) / 3,
      },
      to,
      elapsed: 0,
      duration: opts?.duration ?? RESTORE_DURATION,
      onLand: opts?.onLand ?? null,
    });
  };

  const cancel = (id: string): void => {
    motions.delete(id);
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
      motion.elapsed = Math.min(motion.duration, motion.elapsed + delta);
      const amount = ease(motion.elapsed / motion.duration);
      motion.root.position.lerpVectors(motion.from.position, motion.to.position, amount);
      motion.root.quaternion.slerpQuaternions(motion.from.quaternion, motion.to.quaternion, amount);
      motion.root.scale.setScalar(THREE.MathUtils.lerp(motion.from.scale, motion.to.scale, amount));
      if (motion.elapsed >= motion.duration) {
        motions.delete(id);
        motion.onLand?.();
      }
    }
  };

  const cancelAll = (): void => {
    motions.clear();
  };

  return { start, cancel, update, cancelAll };
};
