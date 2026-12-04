import * as THREE from 'three';

export type Handedness = 'left' | 'right';

export interface HandGestureSnapshot {
  readonly tracked: boolean;
  readonly sourceKind: 'hand' | 'controller' | 'none';
  readonly handedness: Handedness;
  readonly wristPosition: THREE.Vector3;
  readonly wristQuaternion: THREE.Quaternion;
  readonly palmNormal: THREE.Vector3;
  readonly aimOrigin: THREE.Vector3;
  readonly aimDirection: THREE.Vector3;
  readonly pinchActive: boolean;
  readonly pinchStrength: number;
  readonly pinchMidpoint: THREE.Vector3;
  readonly fistActive: boolean;
  readonly fistStrength: number;
  readonly pistolPoseActive: boolean;
  readonly triggerCurl: number;
  readonly openPalmUp: boolean;
  readonly thumbIndexSpanActive: boolean;
  readonly thumbTip: THREE.Vector3;
  readonly indexTip: THREE.Vector3;
  readonly thumbIndexSpanMeters: number;
}

export interface HandGestureOptions {
  pinchEnterMeters?: number;
  pinchExitMeters?: number;
  fistCurlEnter?: number;
  fistCurlExit?: number;
  thumbIndexMinSpanMeters?: number;
  thumbIndexMaxSpanMeters?: number;
}

export interface HandGestureRecognizer {
  updateFromHand(
    hand: XRHand,
    frame: XRFrame,
    referenceSpace: XRReferenceSpace,
    handedness: Handedness,
  ): HandGestureSnapshot;
  updateFromController(
    source: XRInputSource,
    frame: XRFrame,
    referenceSpace: XRReferenceSpace,
    handedness: Handedness,
  ): HandGestureSnapshot;
  reset(handedness?: Handedness): void;
}

type BatchFrame = XRFrame & {
  fillPoses?(spaces: XRSpace[], baseSpace: XRSpace, transforms: Float32Array): boolean;
};

interface MutableHandGestureSnapshot {
  tracked: boolean;
  sourceKind: 'hand' | 'controller' | 'none';
  handedness: Handedness;
  readonly wristPosition: THREE.Vector3;
  readonly wristQuaternion: THREE.Quaternion;
  readonly palmNormal: THREE.Vector3;
  readonly aimOrigin: THREE.Vector3;
  readonly aimDirection: THREE.Vector3;
  pinchActive: boolean;
  pinchStrength: number;
  readonly pinchMidpoint: THREE.Vector3;
  fistActive: boolean;
  fistStrength: number;
  pistolPoseActive: boolean;
  triggerCurl: number;
  openPalmUp: boolean;
  thumbIndexSpanActive: boolean;
  readonly thumbTip: THREE.Vector3;
  readonly indexTip: THREE.Vector3;
  thumbIndexSpanMeters: number;
}

interface HysteresisState {
  pinchActive: boolean;
  fistActive: boolean;
  pistolPoseActive: boolean;
}

interface JointBatch {
  spaces: XRJointSpace[];
  slotByJoint: Int8Array;
  poses: Float32Array;
  handSize: number;
}

const HAND_JOINTS: readonly XRHandJoint[] = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  'index-finger-metacarpal',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-metacarpal',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-metacarpal',
  'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal',
  'ring-finger-tip',
  'pinky-finger-metacarpal',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal',
  'pinky-finger-tip',
];

const JOINT_COUNT = HAND_JOINTS.length;
const IDX_WRIST = 0;
const IDX_THUMB_METACARPAL = 1;
const IDX_THUMB_PROXIMAL = 2;
const IDX_THUMB_DISTAL = 3;
const IDX_THUMB_TIP = 4;
const IDX_INDEX_METACARPAL = 5;
const IDX_INDEX_PROXIMAL = 6;
const IDX_INDEX_INTERMEDIATE = 7;
const IDX_INDEX_TIP = 9;
const IDX_MIDDLE_METACARPAL = 10;
const IDX_MIDDLE_PROXIMAL = 11;
const IDX_MIDDLE_INTERMEDIATE = 12;
const IDX_MIDDLE_TIP = 14;
const IDX_RING_METACARPAL = 15;
const IDX_RING_PROXIMAL = 16;
const IDX_RING_INTERMEDIATE = 17;
const IDX_RING_TIP = 19;
const IDX_PINKY_METACARPAL = 20;
const IDX_PINKY_PROXIMAL = 21;
const IDX_PINKY_INTERMEDIATE = 22;
const IDX_PINKY_TIP = 24;

const DEFAULT_PINCH_ENTER_METERS = 0.026;
const DEFAULT_PINCH_EXIT_METERS = 0.042;
const DEFAULT_FIST_CURL_ENTER = 0.72;
const DEFAULT_FIST_CURL_EXIT = 0.56;
const DEFAULT_THUMB_INDEX_MIN_SPAN_METERS = 0.055;
const DEFAULT_THUMB_INDEX_MAX_SPAN_METERS = 0.19;

const PISTOL_THREE_FINGER_CURL = 0.65;
const PISTOL_INDEX_EXTENDED_MAX = 0.55;
const OPEN_PALM_MAX_CURL = 0.35;
const OPEN_PALM_MIN_NORMAL_Y = 0.65;
const THUMB_UPRIGHT_MAX_CURL = 0.55;
const THUMB_UPRIGHT_MIN_DIST_RATIO = 0.58;
const SPAN_INDEX_MAX_CURL = 0.65;

const CONTROLLER_PRESS_ENTER = 0.65;
const CONTROLLER_PRESS_EXIT = 0.35;
const CONTROLLER_OPEN_PALM_MAX_INPUT = 0.3;
const CONTROLLER_SPAN_HALF_METERS = 0.06;

function createSnapshot(handedness: Handedness): MutableHandGestureSnapshot {
  return {
    tracked: false,
    sourceKind: 'none',
    handedness,
    wristPosition: new THREE.Vector3(),
    wristQuaternion: new THREE.Quaternion(),
    palmNormal: new THREE.Vector3(),
    aimOrigin: new THREE.Vector3(),
    aimDirection: new THREE.Vector3(),
    pinchActive: false,
    pinchStrength: 0,
    pinchMidpoint: new THREE.Vector3(),
    fistActive: false,
    fistStrength: 0,
    pistolPoseActive: false,
    triggerCurl: 0,
    openPalmUp: false,
    thumbIndexSpanActive: false,
    thumbTip: new THREE.Vector3(),
    indexTip: new THREE.Vector3(),
    thumbIndexSpanMeters: 0,
  };
}

function clearSnapshot(snapshot: MutableHandGestureSnapshot, handedness: Handedness): void {
  snapshot.tracked = false;
  snapshot.sourceKind = 'none';
  snapshot.handedness = handedness;
  snapshot.wristPosition.set(0, 0, 0);
  snapshot.wristQuaternion.identity();
  snapshot.palmNormal.set(0, 0, 0);
  snapshot.aimOrigin.set(0, 0, 0);
  snapshot.aimDirection.set(0, 0, 0);
  snapshot.pinchActive = false;
  snapshot.pinchStrength = 0;
  snapshot.pinchMidpoint.set(0, 0, 0);
  snapshot.fistActive = false;
  snapshot.fistStrength = 0;
  snapshot.pistolPoseActive = false;
  snapshot.triggerCurl = 0;
  snapshot.openPalmUp = false;
  snapshot.thumbIndexSpanActive = false;
  snapshot.thumbTip.set(0, 0, 0);
  snapshot.indexTip.set(0, 0, 0);
  snapshot.thumbIndexSpanMeters = 0;
}

function clearHysteresis(state: HysteresisState): void {
  state.pinchActive = false;
  state.fistActive = false;
  state.pistolPoseActive = false;
}

function createJointBatch(hand: XRHand): JointBatch {
  const spaces: XRJointSpace[] = [];
  const slotByJoint = new Int8Array(JOINT_COUNT);
  slotByJoint.fill(-1);
  for (let index = 0; index < JOINT_COUNT; index++) {
    const space = hand.get(HAND_JOINTS[index]);
    if (!space) continue;
    slotByJoint[index] = spaces.length;
    spaces.push(space);
  }
  return {
    spaces,
    slotByJoint,
    poses: new Float32Array(Math.max(1, spaces.length) * 16),
    handSize: typeof hand.size === 'number' ? hand.size : spaces.length,
  };
}

function readAnalogButton(gamepad: Gamepad | undefined, index: number): number {
  const button = gamepad?.buttons?.[index];
  if (!button) return 0;
  const raw =
    typeof button.value === 'number' && Number.isFinite(button.value)
      ? button.value
      : button.pressed
        ? 1
        : 0;
  return THREE.MathUtils.clamp(raw, 0, 1);
}

/**
 * Creates a zero-allocation WebXR hand and controller gesture recognizer supporting pinch,
 * fist, pistol-pose (with trigger curl), open-palm-up, and thumb-index span detection.
 */
export function createHandGestureRecognizer(
  options: HandGestureOptions = {},
): HandGestureRecognizer {
  const pinchEnterMeters = options.pinchEnterMeters ?? DEFAULT_PINCH_ENTER_METERS;
  const pinchExitMeters = Math.max(
    pinchEnterMeters,
    options.pinchExitMeters ?? DEFAULT_PINCH_EXIT_METERS,
  );
  const fistCurlEnter = options.fistCurlEnter ?? DEFAULT_FIST_CURL_ENTER;
  const fistCurlExit = Math.min(fistCurlEnter, options.fistCurlExit ?? DEFAULT_FIST_CURL_EXIT);
  const thumbIndexMinSpanMeters =
    options.thumbIndexMinSpanMeters ?? DEFAULT_THUMB_INDEX_MIN_SPAN_METERS;
  const thumbIndexMaxSpanMeters = Math.max(
    thumbIndexMinSpanMeters,
    options.thumbIndexMaxSpanMeters ?? DEFAULT_THUMB_INDEX_MAX_SPAN_METERS,
  );

  const snapshots: Record<Handedness, MutableHandGestureSnapshot> = {
    left: createSnapshot('left'),
    right: createSnapshot('right'),
  };
  const states: Record<Handedness, HysteresisState> = {
    left: { pinchActive: false, fistActive: false, pistolPoseActive: false },
    right: { pinchActive: false, fistActive: false, pistolPoseActive: false },
  };
  const batches = new WeakMap<XRHand, JointBatch>();

  const jointPositions = Array.from({ length: JOINT_COUNT }, () => new THREE.Vector3());
  const jointValid = new Uint8Array(JOINT_COUNT);

  const scratchMatrix = new THREE.Matrix4();
  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  const scratchBaseDir = new THREE.Vector3();
  const scratchTipDir = new THREE.Vector3();
  const scratchProxDir = new THREE.Vector3();
  const scratchDistDir = new THREE.Vector3();
  const scratchMiddle = new THREE.Vector3();
  const scratchAcross = new THREE.Vector3();
  const scratchLocalY = new THREE.Vector3();
  const rayPos = new THREE.Vector3();
  const rayQuat = new THREE.Quaternion();

  const batchFor = (hand: XRHand): JointBatch => {
    let batch = batches.get(hand);
    const currentSize = typeof hand.size === 'number' ? hand.size : -1;
    if (batch && (currentSize < 0 || batch.handSize === currentSize)) return batch;
    batch = createJointBatch(hand);
    batches.set(hand, batch);
    return batch;
  };

  const writeTransformToPose = (
    transform: XRRigidTransform,
    poses: Float32Array,
    offset: number,
  ): boolean => {
    const raw = transform as {
      matrix?: Float32Array;
      position?: { x: number; y: number; z: number };
      orientation?: { x: number; y: number; z: number; w: number };
    };
    if (raw.matrix && raw.matrix.length >= 16) {
      poses.set(raw.matrix, offset);
      return true;
    }
    if (!raw.position) return false;
    const { x, y, z } = raw.position;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
    scratchPos.set(x, y, z);
    const ori = raw.orientation;
    if (
      ori &&
      Number.isFinite(ori.x) &&
      Number.isFinite(ori.y) &&
      Number.isFinite(ori.z) &&
      Number.isFinite(ori.w)
    ) {
      scratchQuat.set(ori.x, ori.y, ori.z, ori.w);
      if (scratchQuat.lengthSq() > 1e-10) scratchQuat.normalize();
      else scratchQuat.identity();
    } else {
      scratchQuat.identity();
    }
    scratchScale.set(1, 1, 1);
    scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
    scratchMatrix.toArray(poses, offset);
    return true;
  };

  const readTransform = (
    transform: XRRigidTransform,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion,
  ): boolean => {
    const raw = transform as {
      matrix?: Float32Array;
      position?: { x: number; y: number; z: number };
      orientation?: { x: number; y: number; z: number; w: number };
    };
    if (raw.position) {
      const { x, y, z } = raw.position;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
      outPos.set(x, y, z);
      const ori = raw.orientation;
      if (
        ori &&
        Number.isFinite(ori.x) &&
        Number.isFinite(ori.y) &&
        Number.isFinite(ori.z) &&
        Number.isFinite(ori.w)
      ) {
        outQuat.set(ori.x, ori.y, ori.z, ori.w);
        if (outQuat.lengthSq() > 1e-10) outQuat.normalize();
        else outQuat.identity();
      } else if (raw.matrix && raw.matrix.length >= 16) {
        scratchMatrix.fromArray(raw.matrix);
        scratchMatrix.decompose(scratchPos, outQuat, scratchScale);
      } else {
        outQuat.identity();
      }
      return true;
    }
    if (raw.matrix && raw.matrix.length >= 16) {
      scratchMatrix.fromArray(raw.matrix);
      scratchMatrix.decompose(outPos, outQuat, scratchScale);
      return Number.isFinite(outPos.x) && Number.isFinite(outPos.y) && Number.isFinite(outPos.z);
    }
    return false;
  };

  const readHandJoints = (
    hand: XRHand,
    frame: XRFrame,
    referenceSpace: XRReferenceSpace,
  ): JointBatch | null => {
    const batch = batchFor(hand);
    if (batch.spaces.length === 0) return null;
    jointValid.fill(0);
    const batchFrame = frame as BatchFrame;
    const filled =
      typeof batchFrame.fillPoses === 'function' &&
      batchFrame.fillPoses(batch.spaces, referenceSpace, batch.poses);
    if (filled) {
      for (let index = 0; index < JOINT_COUNT; index++) {
        const slot = batch.slotByJoint[index];
        if (slot < 0) continue;
        const offset = slot * 16;
        const x = batch.poses[offset + 12];
        const y = batch.poses[offset + 13];
        const z = batch.poses[offset + 14];
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        jointPositions[index].set(x, y, z);
        jointValid[index] = 1;
      }
      return batch;
    }
    if (typeof frame.getJointPose !== 'function') return null;
    for (let index = 0; index < JOINT_COUNT; index++) {
      const slot = batch.slotByJoint[index];
      if (slot < 0) continue;
      const pose = frame.getJointPose(batch.spaces[slot], referenceSpace);
      if (!pose?.transform) continue;
      const offset = slot * 16;
      if (!writeTransformToPose(pose.transform, batch.poses, offset)) continue;
      const x = batch.poses[offset + 12];
      const y = batch.poses[offset + 13];
      const z = batch.poses[offset + 14];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      jointPositions[index].set(x, y, z);
      jointValid[index] = 1;
    }
    return batch;
  };

  const computeFingerCurl = (
    metaIdx: number,
    proxIdx: number,
    foldIdx: number,
    tipIdx: number,
  ): number => {
    if (!jointValid[proxIdx] || !jointValid[tipIdx]) return 0;
    let hasBase = false;
    if (jointValid[metaIdx]) {
      scratchBaseDir.subVectors(jointPositions[proxIdx], jointPositions[metaIdx]);
      if (scratchBaseDir.lengthSq() > 1e-10) hasBase = true;
    }
    if (!hasBase && jointValid[IDX_WRIST]) {
      scratchBaseDir.subVectors(jointPositions[proxIdx], jointPositions[IDX_WRIST]);
      if (scratchBaseDir.lengthSq() > 1e-10) hasBase = true;
    }
    if (!hasBase) return 0;
    scratchBaseDir.normalize();

    scratchTipDir.subVectors(jointPositions[tipIdx], jointPositions[proxIdx]);
    if (scratchTipDir.lengthSq() <= 1e-10) return 0;
    scratchTipDir.normalize();

    let curl = THREE.MathUtils.clamp((1 - scratchBaseDir.dot(scratchTipDir)) * 0.5, 0, 1);
    if (jointValid[foldIdx]) {
      scratchProxDir.subVectors(jointPositions[foldIdx], jointPositions[proxIdx]);
      scratchDistDir.subVectors(jointPositions[tipIdx], jointPositions[foldIdx]);
      if (scratchProxDir.lengthSq() > 1e-10 && scratchDistDir.lengthSq() > 1e-10) {
        scratchProxDir.normalize();
        scratchDistDir.normalize();
        const foldCurl = THREE.MathUtils.clamp(
          (1 - scratchProxDir.dot(scratchDistDir)) * 0.5,
          0,
          1,
        );
        if (foldCurl > curl) curl = foldCurl;
      }
    }
    return curl;
  };

  const hasFingerCurlData = (metaIdx: number, proxIdx: number, tipIdx: number): boolean =>
    Boolean(
      jointValid[proxIdx] && jointValid[tipIdx] && (jointValid[metaIdx] || jointValid[IDX_WRIST]),
    );

  const computePalmNormal = (
    handedness: Handedness,
    snapshot: MutableHandGestureSnapshot,
  ): void => {
    const middleIdx = jointValid[IDX_MIDDLE_PROXIMAL] ? IDX_MIDDLE_PROXIMAL : IDX_MIDDLE_METACARPAL;
    const indexIdx = jointValid[IDX_INDEX_PROXIMAL] ? IDX_INDEX_PROXIMAL : IDX_INDEX_METACARPAL;
    const pinkyIdx = jointValid[IDX_PINKY_PROXIMAL] ? IDX_PINKY_PROXIMAL : IDX_PINKY_METACARPAL;
    if (jointValid[middleIdx] && jointValid[indexIdx] && jointValid[pinkyIdx]) {
      scratchMiddle.subVectors(jointPositions[middleIdx], jointPositions[IDX_WRIST]);
      scratchAcross.subVectors(jointPositions[indexIdx], jointPositions[pinkyIdx]);
      if (scratchMiddle.lengthSq() > 1e-8) {
        scratchMiddle.normalize();
        scratchAcross.addScaledVector(scratchMiddle, -scratchAcross.dot(scratchMiddle));
        if (scratchAcross.lengthSq() > 1e-8) {
          scratchAcross.normalize();
          if (handedness === 'left') {
            snapshot.palmNormal.crossVectors(scratchMiddle, scratchAcross);
          } else {
            snapshot.palmNormal.crossVectors(scratchAcross, scratchMiddle);
          }
          if (snapshot.palmNormal.lengthSq() > 1e-8) {
            snapshot.palmNormal.normalize();
            return;
          }
        }
      }
    }
    snapshot.palmNormal.set(0, -1, 0).applyQuaternion(snapshot.wristQuaternion).normalize();
  };

  const isThumbUpright = (thumbCurl: number): boolean => {
    if (thumbCurl >= THUMB_UPRIGHT_MAX_CURL) return false;
    if (
      !jointValid[IDX_THUMB_TIP] ||
      !jointValid[IDX_MIDDLE_INTERMEDIATE] ||
      !jointValid[IDX_MIDDLE_PROXIMAL]
    ) {
      return true;
    }
    const palmLength = jointPositions[IDX_MIDDLE_PROXIMAL].distanceTo(jointPositions[IDX_WRIST]);
    if (palmLength <= 1e-5) return true;
    const thumbToMiddle = jointPositions[IDX_THUMB_TIP].distanceTo(
      jointPositions[IDX_MIDDLE_INTERMEDIATE],
    );
    return thumbToMiddle >= palmLength * THUMB_UPRIGHT_MIN_DIST_RATIO;
  };

  return {
    updateFromHand(hand, frame, referenceSpace, handedness) {
      const snapshot = snapshots[handedness];
      const state = states[handedness];
      if (!hand) {
        clearHysteresis(state);
        clearSnapshot(snapshot, handedness);
        return snapshot;
      }

      const batch = readHandJoints(hand, frame, referenceSpace);
      if (!batch || !jointValid[IDX_WRIST]) {
        clearHysteresis(state);
        clearSnapshot(snapshot, handedness);
        return snapshot;
      }

      const wristSlot = batch.slotByJoint[IDX_WRIST];
      scratchMatrix.fromArray(batch.poses, wristSlot * 16);
      scratchMatrix.decompose(scratchPos, snapshot.wristQuaternion, scratchScale);
      snapshot.wristPosition.copy(jointPositions[IDX_WRIST]);
      snapshot.tracked = true;
      snapshot.sourceKind = 'hand';
      snapshot.handedness = handedness;

      computePalmNormal(handedness, snapshot);

      if (jointValid[IDX_INDEX_PROXIMAL]) {
        snapshot.aimOrigin.copy(jointPositions[IDX_INDEX_PROXIMAL]);
      } else if (jointValid[IDX_INDEX_METACARPAL]) {
        snapshot.aimOrigin.copy(jointPositions[IDX_INDEX_METACARPAL]);
      } else {
        snapshot.aimOrigin.copy(snapshot.wristPosition);
      }

      if (jointValid[IDX_INDEX_METACARPAL] && jointValid[IDX_INDEX_PROXIMAL]) {
        snapshot.aimDirection.subVectors(
          jointPositions[IDX_INDEX_PROXIMAL],
          jointPositions[IDX_INDEX_METACARPAL],
        );
      } else if (jointValid[IDX_INDEX_PROXIMAL]) {
        snapshot.aimDirection.subVectors(
          jointPositions[IDX_INDEX_PROXIMAL],
          jointPositions[IDX_WRIST],
        );
      } else {
        snapshot.aimDirection.set(0, 0, 0);
      }
      if (snapshot.aimDirection.lengthSq() > 1e-10) {
        snapshot.aimDirection.normalize();
      } else {
        snapshot.aimDirection.set(0, 0, -1).applyQuaternion(snapshot.wristQuaternion).normalize();
      }

      const hasThumbTip = Boolean(jointValid[IDX_THUMB_TIP]);
      const hasIndexTip = Boolean(jointValid[IDX_INDEX_TIP]);
      if (hasThumbTip) snapshot.thumbTip.copy(jointPositions[IDX_THUMB_TIP]);
      else snapshot.thumbTip.set(0, 0, 0);
      if (hasIndexTip) snapshot.indexTip.copy(jointPositions[IDX_INDEX_TIP]);
      else snapshot.indexTip.set(0, 0, 0);

      if (hasThumbTip && hasIndexTip) {
        const span = snapshot.thumbTip.distanceTo(snapshot.indexTip);
        snapshot.thumbIndexSpanMeters = span;
        snapshot.pinchMidpoint.addVectors(snapshot.thumbTip, snapshot.indexTip).multiplyScalar(0.5);
        const pinchRange = Math.max(1e-5, pinchExitMeters - pinchEnterMeters);
        snapshot.pinchStrength = THREE.MathUtils.clamp((pinchExitMeters - span) / pinchRange, 0, 1);
        if (state.pinchActive) {
          state.pinchActive = span < pinchExitMeters;
        } else {
          state.pinchActive = span <= pinchEnterMeters;
        }
        snapshot.pinchActive = state.pinchActive;
      } else {
        snapshot.thumbIndexSpanMeters = 0;
        snapshot.pinchMidpoint.set(0, 0, 0);
        snapshot.pinchStrength = 0;
        state.pinchActive = false;
        snapshot.pinchActive = false;
      }

      const hasIndexCurl = hasFingerCurlData(
        IDX_INDEX_METACARPAL,
        IDX_INDEX_PROXIMAL,
        IDX_INDEX_TIP,
      );
      const hasMiddleCurl = hasFingerCurlData(
        IDX_MIDDLE_METACARPAL,
        IDX_MIDDLE_PROXIMAL,
        IDX_MIDDLE_TIP,
      );
      const hasRingCurl = hasFingerCurlData(IDX_RING_METACARPAL, IDX_RING_PROXIMAL, IDX_RING_TIP);
      const hasPinkyCurl = hasFingerCurlData(
        IDX_PINKY_METACARPAL,
        IDX_PINKY_PROXIMAL,
        IDX_PINKY_TIP,
      );

      const thumbCurl = computeFingerCurl(
        IDX_THUMB_METACARPAL,
        IDX_THUMB_PROXIMAL,
        IDX_THUMB_DISTAL,
        IDX_THUMB_TIP,
      );
      const indexCurl = computeFingerCurl(
        IDX_INDEX_METACARPAL,
        IDX_INDEX_PROXIMAL,
        IDX_INDEX_INTERMEDIATE,
        IDX_INDEX_TIP,
      );
      const middleCurl = computeFingerCurl(
        IDX_MIDDLE_METACARPAL,
        IDX_MIDDLE_PROXIMAL,
        IDX_MIDDLE_INTERMEDIATE,
        IDX_MIDDLE_TIP,
      );
      const ringCurl = computeFingerCurl(
        IDX_RING_METACARPAL,
        IDX_RING_PROXIMAL,
        IDX_RING_INTERMEDIATE,
        IDX_RING_TIP,
      );
      const pinkyCurl = computeFingerCurl(
        IDX_PINKY_METACARPAL,
        IDX_PINKY_PROXIMAL,
        IDX_PINKY_INTERMEDIATE,
        IDX_PINKY_TIP,
      );

      snapshot.triggerCurl = indexCurl;
      const allFingersPresent = hasIndexCurl && hasMiddleCurl && hasRingCurl && hasPinkyCurl;
      const meanCurl = allFingersPresent
        ? (indexCurl + middleCurl + ringCurl + pinkyCurl) * 0.25
        : 0;
      snapshot.fistStrength = meanCurl;

      const threeCurled =
        hasMiddleCurl &&
        hasRingCurl &&
        hasPinkyCurl &&
        middleCurl >= PISTOL_THREE_FINGER_CURL &&
        ringCurl >= PISTOL_THREE_FINGER_CURL &&
        pinkyCurl >= PISTOL_THREE_FINGER_CURL;

      if (threeCurled && hasIndexCurl && indexCurl < PISTOL_INDEX_EXTENDED_MAX) {
        state.pistolPoseActive = true;
        state.fistActive = false;
      } else if (threeCurled && state.pistolPoseActive && isThumbUpright(thumbCurl)) {
        state.pistolPoseActive = true;
        state.fistActive = false;
      } else {
        state.pistolPoseActive = false;
        if (!allFingersPresent) {
          state.fistActive = false;
        } else if (state.fistActive) {
          state.fistActive = meanCurl >= fistCurlExit;
        } else {
          state.fistActive = meanCurl >= fistCurlEnter;
        }
      }

      snapshot.pistolPoseActive = state.pistolPoseActive;
      snapshot.fistActive = state.fistActive;

      snapshot.openPalmUp =
        allFingersPresent &&
        !snapshot.pinchActive &&
        !snapshot.fistActive &&
        indexCurl < OPEN_PALM_MAX_CURL &&
        middleCurl < OPEN_PALM_MAX_CURL &&
        ringCurl < OPEN_PALM_MAX_CURL &&
        pinkyCurl < OPEN_PALM_MAX_CURL &&
        snapshot.palmNormal.y > OPEN_PALM_MIN_NORMAL_Y;

      snapshot.thumbIndexSpanActive =
        hasThumbTip &&
        hasIndexTip &&
        !snapshot.pinchActive &&
        !snapshot.fistActive &&
        (!hasIndexCurl || indexCurl < SPAN_INDEX_MAX_CURL) &&
        snapshot.thumbIndexSpanMeters >= thumbIndexMinSpanMeters &&
        snapshot.thumbIndexSpanMeters <= thumbIndexMaxSpanMeters;

      return snapshot;
    },

    updateFromController(source, frame, referenceSpace, handedness) {
      const snapshot = snapshots[handedness];
      const state = states[handedness];

      const gripPose = source.gripSpace
        ? frame.getPose(source.gripSpace, referenceSpace)
        : undefined;
      const rayPose = source.targetRaySpace
        ? frame.getPose(source.targetRaySpace, referenceSpace)
        : undefined;

      const hasGrip = Boolean(
        gripPose?.transform &&
          readTransform(gripPose.transform, snapshot.wristPosition, snapshot.wristQuaternion),
      );
      const hasRay = Boolean(
        rayPose?.transform && readTransform(rayPose.transform, rayPos, rayQuat),
      );

      if (!hasGrip && !hasRay) {
        clearHysteresis(state);
        clearSnapshot(snapshot, handedness);
        return snapshot;
      }

      if (!hasGrip) {
        snapshot.wristPosition.copy(rayPos);
        snapshot.wristQuaternion.copy(rayQuat);
      }
      if (hasRay) {
        snapshot.aimOrigin.copy(rayPos);
        snapshot.aimDirection.set(0, 0, -1).applyQuaternion(rayQuat).normalize();
      } else {
        snapshot.aimOrigin.copy(snapshot.wristPosition);
        snapshot.aimDirection.set(0, 0, -1).applyQuaternion(snapshot.wristQuaternion).normalize();
      }

      snapshot.tracked = true;
      snapshot.sourceKind = 'controller';
      snapshot.handedness = handedness;

      // In WebXR gripSpace, +X faces inward/palm for the left controller and -X for the right.
      snapshot.palmNormal
        .set(handedness === 'left' ? 1 : -1, 0, 0)
        .applyQuaternion(snapshot.wristQuaternion)
        .normalize();

      const trigger = readAnalogButton(source.gamepad, 0);
      const grip = readAnalogButton(source.gamepad, 1);

      if (state.pinchActive) {
        state.pinchActive = trigger > CONTROLLER_PRESS_EXIT;
      } else {
        state.pinchActive = trigger >= CONTROLLER_PRESS_ENTER;
      }
      if (state.fistActive) {
        state.fistActive = grip > CONTROLLER_PRESS_EXIT;
      } else {
        state.fistActive = grip >= CONTROLLER_PRESS_ENTER;
      }

      snapshot.pinchActive = state.pinchActive;
      snapshot.pinchStrength = trigger;
      snapshot.triggerCurl = trigger;
      snapshot.fistActive = state.fistActive;
      snapshot.fistStrength = grip;

      snapshot.openPalmUp =
        snapshot.palmNormal.y > OPEN_PALM_MIN_NORMAL_Y &&
        !snapshot.fistActive &&
        !snapshot.pinchActive &&
        grip < CONTROLLER_OPEN_PALM_MAX_INPUT &&
        trigger < CONTROLLER_OPEN_PALM_MAX_INPUT;

      state.pistolPoseActive = !snapshot.openPalmUp && (snapshot.fistActive || hasRay);
      snapshot.pistolPoseActive = state.pistolPoseActive;

      const spanActive = snapshot.fistActive && trigger < CONTROLLER_OPEN_PALM_MAX_INPUT;
      snapshot.thumbIndexSpanActive = spanActive;
      snapshot.pinchMidpoint.copy(snapshot.wristPosition);
      if (spanActive) {
        scratchLocalY.set(0, 1, 0).applyQuaternion(snapshot.wristQuaternion).normalize();
        snapshot.thumbTip
          .copy(snapshot.wristPosition)
          .addScaledVector(scratchLocalY, CONTROLLER_SPAN_HALF_METERS);
        snapshot.indexTip
          .copy(snapshot.wristPosition)
          .addScaledVector(scratchLocalY, -CONTROLLER_SPAN_HALF_METERS);
        snapshot.thumbIndexSpanMeters = CONTROLLER_SPAN_HALF_METERS * 2;
      } else {
        snapshot.thumbTip.copy(snapshot.wristPosition);
        snapshot.indexTip.copy(snapshot.wristPosition);
        snapshot.thumbIndexSpanMeters = 0;
      }

      return snapshot;
    },

    reset(handedness) {
      if (handedness === 'left' || handedness === 'right') {
        clearHysteresis(states[handedness]);
        clearSnapshot(snapshots[handedness], handedness);
        return;
      }
      clearHysteresis(states.left);
      clearSnapshot(snapshots.left, 'left');
      clearHysteresis(states.right);
      clearSnapshot(snapshots.right, 'right');
    },
  };
}
