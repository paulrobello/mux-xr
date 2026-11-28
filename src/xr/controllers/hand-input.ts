import * as THREE from 'three';
import { type HandReel, rebaseHandReel, startHandReel } from '../hand-reel';
import { findWidgetEntry, type WidgetKey } from '../widget-registry';

/** One grabbed object per controller; the render drag loop and pair grabs read and update these. */
export interface DragState {
  object: THREE.Group;
  localOffset: THREE.Vector3;
  relativeRotation: THREE.Quaternion;
  gamepad?: Gamepad;
  reel?: HandReel;
  far: boolean;
  shoulder: THREE.Vector3;
  facingPitch?: number;
  headingYaw?: number;
  yawRecovering?: boolean;
}

// Reach is the wrist's level distance from an estimated shoulder that follows the head's position
// with the head's grab-time heading, so walking carries the object and arm sweeps around the
// shoulder leave its depth alone.
const SHOULDER_SIDE = 0.18;

/**
 * Everything the hand-input controller needs from the scene closure. Getters keep live values,
 * matching the closure reads the code replaces.
 */
export interface HandInputDeps {
  handRoots: ReadonlyMap<THREE.Group, THREE.Group>;
  /** The shared drag map: captureGrab writes it, the render drag loop and release read it. */
  dragStates: Map<THREE.Group, DragState>;
  touchedWidgets: Set<WidgetKey>;
  controllerGamepads: ReadonlyMap<THREE.Group, Gamepad>;
  controllerHandedness: ReadonlyMap<THREE.Group, string>;
  inputRoot(): THREE.Group | null;
  clearInputPoseSpawn(): void;
  trackedHead(): THREE.Camera;
  headPosition(): THREE.Vector3;
  rayFrame(
    controller: THREE.Group,
    lastYaw?: number,
  ): { quaternion: THREE.Quaternion; yaw: number; pitch: number; held: boolean };
}

export interface HandInputController {
  activeHand(root: THREE.Group): THREE.Group | undefined;
  manipulationSpace(controller: THREE.Group): THREE.Object3D;
  shoulderOffset(controller: THREE.Group): THREE.Vector3;
  handReach(space: THREE.Object3D, shoulder: THREE.Vector3): number;
  /** `far` marks a ray grab; contact grabs and re-captures of a contact grab never reel. */
  captureGrab(controller: THREE.Group, object: THREE.Group, far?: boolean): void;
  /** Nothing to release — the controller owns no timers or listeners; the scene's dispose calls it. */
  dispose(): void;
}

/** Hand-side drag capture: which hand or controller holds what, in which manipulation space. */
export const createHandInput = (deps: HandInputDeps): HandInputController => {
  const activeHand = (root: THREE.Group): THREE.Group | undefined =>
    root.userData.inputSourceHand ? deps.handRoots.get(root) : undefined;
  const manipulationSpace = (controller: THREE.Group): THREE.Object3D => {
    const hand = activeHand(controller);
    const joints = hand
      ? (hand as THREE.Group & { joints?: Record<string, THREE.Object3D> }).joints
      : undefined;
    return joints?.wrist ?? controller;
  };
  const shoulderOffset = (controller: THREE.Group): THREE.Vector3 => {
    const view = deps.trackedHead();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
      view.getWorldQuaternion(new THREE.Quaternion()),
    );
    right.y = 0;
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    const side = deps.controllerHandedness.get(controller) === 'left' ? -1 : 1;
    return right.normalize().multiplyScalar(side * SHOULDER_SIDE);
  };
  const handReach = (space: THREE.Object3D, shoulder: THREE.Vector3): number => {
    const offset = space
      .getWorldPosition(new THREE.Vector3())
      .sub(deps.headPosition())
      .sub(shoulder);
    return Math.hypot(offset.x, offset.z);
  };
  // `far` marks a ray grab; contact grabs and re-captures of a contact grab never reel.
  const captureGrab = (controller: THREE.Group, object: THREE.Group, far?: boolean): void => {
    const previous = deps.dragStates.get(controller);
    const reach = far ?? (previous?.object === object && previous.far);
    const widgetKeyed = object.userData.widgetKey as WidgetKey | undefined;
    if (widgetKeyed) deps.touchedWidgets.add(widgetKeyed);
    if (findWidgetEntry(object.userData.widgetKind)?.multiInstance) {
      // A grabbed picture or note is user-placed: recenter leaves it, and its slot frees.
      object.userData.picturePlaced = true;
      delete object.userData.widgetSlot;
    }
    if (object === deps.inputRoot()) deps.clearInputPoseSpawn();
    const space = manipulationSpace(controller);
    space.updateMatrixWorld(true);
    object.updateMatrixWorld(true);
    const rotation = space.getWorldQuaternion(new THREE.Quaternion());
    const handReel = reach && activeHand(controller);
    const facing = Boolean(handReel && object.userData.terminalId);
    const ray = facing
      ? deps.rayFrame(controller, previous?.object === object ? previous.headingYaw : undefined)
      : undefined;
    const objectQuaternion = object.getWorldQuaternion(new THREE.Quaternion());
    const localOffset = object
      .getWorldPosition(new THREE.Vector3())
      .sub(space.getWorldPosition(new THREE.Vector3()))
      .applyQuaternion((ray ? ray.quaternion.clone() : rotation.clone()).invert());
    const shoulder = shoulderOffset(controller);
    const reachNow = handReel ? handReach(space, shoulder) : 0;
    deps.dragStates.set(controller, {
      object,
      localOffset,
      far: reach,
      shoulder,
      // A re-capture keeps reeling even after the object was reeled within the far-grab threshold.
      reel: !handReel
        ? undefined
        : previous?.object === object && previous.reel
          ? rebaseHandReel(reachNow, localOffset.length())
          : startHandReel(reachNow, localOffset.length()),
      relativeRotation: rotation.clone().invert().multiply(objectQuaternion),
      gamepad: deps.controllerGamepads.get(controller),
      facingPitch: facing
        ? new THREE.Euler().setFromQuaternion(objectQuaternion, 'YXZ').x
        : undefined,
      headingYaw: ray?.yaw,
    });
  };
  const dispose = (): void => {};

  return {
    activeHand,
    manipulationSpace,
    shoulderOffset,
    handReach,
    captureGrab,
    dispose,
  };
};
