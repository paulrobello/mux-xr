import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createHandInput, type DragState } from '../../../src/xr/controllers/hand-input';
import type { WidgetKey } from '../../../src/xr/widget-registry';

const makeDeps = () => {
  const controller = new THREE.Group();
  const hand = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  return {
    controller,
    hand,
    handRoots: new Map<THREE.Group, THREE.Group>(),
    dragStates: new Map<THREE.Group, DragState>(),
    touchedWidgets: new Set<WidgetKey>(),
    controllerGamepads: new Map<THREE.Group, Gamepad>(),
    controllerHandedness: new Map<THREE.Group, string>(),
    inputRoot: vi.fn((): THREE.Group | null => null),
    clearInputPoseSpawn: vi.fn(),
    trackedHead: vi.fn(() => camera),
    headPosition: vi.fn(() => new THREE.Vector3(0, 1.6, 0)),
    rayFrame: vi.fn(
      (): { quaternion: THREE.Quaternion; yaw: number; pitch: number; held: boolean } => ({
        quaternion: new THREE.Quaternion(),
        yaw: 0,
        pitch: 0,
        held: true,
      }),
    ),
  };
};

const asHand = (hand: THREE.Group): THREE.Group => {
  (hand as THREE.Group & { joints?: Record<string, THREE.Object3D> }).joints = {
    wrist: new THREE.Group(),
  };
  return hand;
};

describe('hand-input controller', () => {
  it('activeHand returns the tracked hand only for a hand input source', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    expect(handInput.activeHand(deps.controller)).toBeUndefined();
    deps.controller.userData.inputSourceHand = {};
    expect(handInput.activeHand(deps.controller)).toBeUndefined();
    deps.handRoots.set(deps.controller, deps.hand);
    expect(handInput.activeHand(deps.controller)).toBe(deps.hand);
  });

  it('manipulationSpace returns the wrist joint for a hand and the controller otherwise', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    expect(handInput.manipulationSpace(deps.controller)).toBe(deps.controller);
    deps.controller.userData.inputSourceHand = {};
    const hand = asHand(deps.hand);
    deps.handRoots.set(deps.controller, hand);
    const joints = (hand as THREE.Group & { joints?: Record<string, THREE.Object3D> }).joints;
    expect(handInput.manipulationSpace(deps.controller)).toBe(joints?.wrist);
  });

  it('shoulderOffset estimates the shoulder on the controller side of the head', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    deps.controllerHandedness.set(deps.controller, 'left');
    expect(handInput.shoulderOffset(deps.controller).x).toBeCloseTo(-0.18);
    deps.controllerHandedness.set(deps.controller, 'right');
    expect(handInput.shoulderOffset(deps.controller).x).toBeCloseTo(0.18);
  });

  it('handReach measures the wrist level distance from the head minus the shoulder offset', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    const space = new THREE.Group();
    space.position.set(1, 2, 3);
    space.updateMatrixWorld();
    expect(handInput.handReach(space, new THREE.Vector3())).toBeCloseTo(Math.hypot(1, 3));
    expect(handInput.handReach(space, new THREE.Vector3(0.5, 0, 0))).toBeCloseTo(
      Math.hypot(0.5, 3),
    );
  });

  it('captureGrab records a near contact grab without a reel when no hand is attached', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    const object = new THREE.Group();
    object.position.set(0.2, 0.1, -0.4);
    handInput.captureGrab(deps.controller, object);
    const drag = deps.dragStates.get(deps.controller);
    expect(drag?.object).toBe(object);
    expect(drag?.far).toBe(false);
    expect(drag?.reel).toBeUndefined();
    expect(drag?.gamepad).toBeUndefined();
  });

  it('captureGrab far grab with a hand starts a reel and stores the gamepad', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    deps.controller.userData.inputSourceHand = {};
    deps.handRoots.set(deps.controller, deps.hand);
    const gamepad = { axes: [], buttons: [] } as unknown as Gamepad;
    deps.controllerGamepads.set(deps.controller, gamepad);
    // Off the head's axis, so the wrist has level reach (a hand under the head has almost none).
    deps.controller.position.set(0.5, 1.0, -0.5);
    const object = new THREE.Group();
    object.position.set(0.5, 1.0, -2.5);
    handInput.captureGrab(deps.controller, object, true);
    const drag = deps.dragStates.get(deps.controller);
    expect(drag?.far).toBe(true);
    expect(drag?.reel).toBeDefined();
    expect(drag?.gamepad).toBe(gamepad);
    expect(deps.rayFrame).not.toHaveBeenCalled();
  });

  it('re-capturing the same object keeps it reeling even at a short offset', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    deps.controller.userData.inputSourceHand = {};
    deps.handRoots.set(deps.controller, deps.hand);
    // Off the head's axis, so the wrist has level reach (a hand under the head has almost none).
    deps.controller.position.set(0.5, 1.0, -0.5);
    const object = new THREE.Group();
    object.position.set(0.5, 1.0, -2.5);
    handInput.captureGrab(deps.controller, object, true);
    object.position.set(0.5, 1.0, -0.8);
    handInput.captureGrab(deps.controller, object, true);
    // A fresh start would refuse a 0.3 m offset (REEL_MIN_START is 0.5); the rebase keeps it.
    expect(deps.dragStates.get(deps.controller)?.reel).toBeDefined();
  });

  it('captureGrab marks a grabbed multi-instance widget placed and frees its slot', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    const object = new THREE.Group();
    object.userData.widgetKind = 'picture';
    object.userData.widgetSlot = 'picture:1';
    handInput.captureGrab(deps.controller, object);
    expect(object.userData.picturePlaced).toBe(true);
    expect(object.userData.widgetSlot).toBeUndefined();
  });

  it('captureGrab records the touched widget key', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    const object = new THREE.Group();
    object.userData.widgetKey = 'kanban-strip';
    handInput.captureGrab(deps.controller, object);
    expect(deps.touchedWidgets.has('kanban-strip')).toBe(true);
  });

  it('captureGrab clears the input pose spawn only when grabbing the input root', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    const root = new THREE.Group();
    deps.inputRoot.mockReturnValue(root);
    const other = new THREE.Group();
    handInput.captureGrab(deps.controller, other);
    expect(deps.clearInputPoseSpawn).not.toHaveBeenCalled();
    handInput.captureGrab(deps.controller, root);
    expect(deps.clearInputPoseSpawn).toHaveBeenCalledOnce();
  });

  it('dispose releases nothing and grabs keep recording in the scene-owned drag map', () => {
    const deps = makeDeps();
    const handInput = createHandInput(deps);
    const object = new THREE.Group();
    handInput.captureGrab(deps.controller, object);
    handInput.dispose();
    expect(deps.dragStates.get(deps.controller)?.object).toBe(object);
  });
});
