import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  createHandGestureRecognizer,
  type Handedness,
  type HandGestureSnapshot,
} from '../packages/xr-workspace/src/hand-gestures';
import standardPoses from '../packages/xr-workspace/src/standard-hand-controller-poses.json';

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

interface FingerRigOptions {
  indexCurl?: number;
  middleCurl?: number;
  ringCurl?: number;
  pinkyCurl?: number;
  thumbTipOffset?: THREE.Vector3;
  thumbTucked?: boolean;
  scale?: number;
  rotation?: THREE.Euler;
  translation?: THREE.Vector3;
}

function buildFinger(
  positions: Map<XRHandJoint, THREE.Vector3>,
  name: 'index-finger' | 'middle-finger' | 'ring-finger' | 'pinky-finger',
  lateralX: number,
  curl: number,
): void {
  const metacarpal = new THREE.Vector3(lateralX, 0, -0.035);
  const proximal = new THREE.Vector3(lateralX, 0, -0.09);
  const bendAngle = Math.acos(THREE.MathUtils.clamp(1 - 2 * curl, -1, 1));
  const dir1 = new THREE.Vector3(0, -Math.sin(bendAngle * 0.65), -Math.cos(bendAngle * 0.65));
  const intermediate = proximal.clone().addScaledVector(dir1, 0.04);
  const dir2 = new THREE.Vector3(0, -Math.sin(bendAngle * 1.3), -Math.cos(bendAngle * 1.3));
  const distal = intermediate.clone().addScaledVector(dir2, 0.025);
  const tip = distal.clone().addScaledVector(dir2, 0.022);
  positions.set(`${name}-metacarpal`, metacarpal);
  positions.set(`${name}-phalanx-proximal`, proximal);
  positions.set(`${name}-phalanx-intermediate`, intermediate);
  positions.set(`${name}-phalanx-distal`, distal);
  positions.set(`${name}-tip`, tip);
}

function makeHandRig(side: Handedness, initial: FingerRigOptions = {}, useFillPoses = true) {
  const spaces = HAND_JOINTS.map((jointName) => ({ jointName }) as unknown as XRJointSpace);
  const xrHand = new Map<XRHandJoint, XRJointSpace>(
    HAND_JOINTS.map((jointName, index) => [jointName, spaces[index]]),
  ) as unknown as XRHand;

  const matrices = new Map<XRHandJoint, Float32Array>();
  let current: FingerRigOptions = { ...initial };

  const rebuild = (next: FingerRigOptions): void => {
    current = { ...next };
    const sign = side === 'left' ? 1 : -1;
    const scale = current.scale ?? 1;
    const rotation = new THREE.Quaternion().setFromEuler(
      current.rotation ?? new THREE.Euler(0, 0, 0),
    );
    const translation = current.translation ?? new THREE.Vector3(0, 1.2, -0.4);

    const localPos = new Map<XRHandJoint, THREE.Vector3>();
    localPos.set('wrist', new THREE.Vector3(0, 0, 0));

    buildFinger(localPos, 'index-finger', 0.028 * sign, current.indexCurl ?? 0);
    buildFinger(localPos, 'middle-finger', 0.0 * sign, current.middleCurl ?? 0);
    buildFinger(localPos, 'ring-finger', -0.024 * sign, current.ringCurl ?? 0);
    buildFinger(localPos, 'pinky-finger', -0.046 * sign, current.pinkyCurl ?? 0);

    if (current.thumbTucked) {
      localPos.set('thumb-metacarpal', new THREE.Vector3(0.03 * sign, -0.015, -0.035));
      localPos.set('thumb-phalanx-proximal', new THREE.Vector3(0.015 * sign, -0.025, -0.065));
      localPos.set('thumb-phalanx-distal', new THREE.Vector3(0.004 * sign, -0.03, -0.085));
      localPos.set('thumb-tip', new THREE.Vector3(-0.005 * sign, -0.032, -0.098));
    } else if (current.thumbTipOffset) {
      const tip = (localPos.get('index-finger-tip') as THREE.Vector3)
        .clone()
        .add(current.thumbTipOffset);
      localPos.set('thumb-metacarpal', new THREE.Vector3(0.032 * sign, -0.01, -0.035));
      localPos.set('thumb-phalanx-proximal', new THREE.Vector3(0.045 * sign, -0.005, -0.06));
      localPos.set(
        'thumb-phalanx-distal',
        tip.clone().lerp(new THREE.Vector3(0.045 * sign, 0, -0.06), 0.5),
      );
      localPos.set('thumb-tip', tip);
    } else {
      localPos.set('thumb-metacarpal', new THREE.Vector3(0.034 * sign, 0, -0.035));
      localPos.set('thumb-phalanx-proximal', new THREE.Vector3(0.055 * sign, 0.02, -0.055));
      localPos.set('thumb-phalanx-distal', new THREE.Vector3(0.072 * sign, 0.035, -0.07));
      localPos.set('thumb-tip', new THREE.Vector3(0.085 * sign, 0.048, -0.082));
    }

    const mat = new THREE.Matrix4();
    const unitScale = new THREE.Vector3(1, 1, 1);
    for (const joint of HAND_JOINTS) {
      const p = (localPos.get(joint) ?? new THREE.Vector3())
        .clone()
        .multiplyScalar(scale)
        .applyQuaternion(rotation)
        .add(translation);
      mat.compose(p, rotation, unitScale);
      matrices.set(joint, new Float32Array(mat.elements));
    }
  };

  rebuild(initial);

  const fillPoses = vi.fn((list: XRSpace[], _base: XRSpace, out: Float32Array): boolean => {
    for (let i = 0; i < list.length; i++) {
      const space = list[i] as XRJointSpace;
      const m = matrices.get(space.jointName);
      if (!m) return false;
      out.set(m, i * 16);
    }
    return true;
  });

  const getJointPose = vi.fn((space: XRJointSpace) => {
    const m = matrices.get(space.jointName);
    return m ? { transform: { matrix: m } } : undefined;
  });

  const frame = {
    ...(useFillPoses ? { fillPoses } : {}),
    getJointPose,
  } as unknown as XRFrame;

  const referenceSpace = {} as XRReferenceSpace;

  return {
    xrHand,
    frame,
    referenceSpace,
    fillPoses,
    getJointPose,
    setPose: rebuild,
  };
}

function makeStandardPoseFrame(
  side: Handedness,
  kind: 'open' | 'fist',
  rotation = new THREE.Euler(0, 0, 0),
) {
  const data = standardPoses[side][kind] as Record<string, number[]>;
  const spaces = HAND_JOINTS.map((jointName) => ({ jointName }) as unknown as XRJointSpace);
  const xrHand = new Map<XRHandJoint, XRJointSpace>(
    HAND_JOINTS.map((jointName, index) => [jointName, spaces[index]]),
  ) as unknown as XRHand;

  const worldMatrices = new Map<XRHandJoint, THREE.Matrix4>();
  const rootRot = new THREE.Quaternion().setFromEuler(rotation);
  const rootMat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 1.1, -0.35),
    rootRot,
    new THREE.Vector3(1, 1, 1),
  );

  for (let i = 0; i < HAND_JOINTS.length; i++) {
    const name = HAND_JOINTS[i];
    const v = data[name];
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(v[0], v[1], v[2]),
      new THREE.Quaternion(v[3], v[4], v[5], v[6]),
      new THREE.Vector3(1, 1, 1),
    );
    const parentName = i === 0 ? null : name.endsWith('-metacarpal') ? 'wrist' : HAND_JOINTS[i - 1];
    const parentMat = parentName ? (worldMatrices.get(parentName) as THREE.Matrix4) : rootMat;
    worldMatrices.set(name, parentMat.clone().multiply(local));
  }

  const frame = {
    fillPoses: (list: XRSpace[], _base: XRSpace, out: Float32Array): boolean => {
      for (let i = 0; i < list.length; i++) {
        const space = list[i] as XRJointSpace;
        const m = worldMatrices.get(space.jointName);
        if (!m) return false;
        out.set(m.elements, i * 16);
      }
      return true;
    },
  } as unknown as XRFrame;

  return { xrHand, frame, referenceSpace: {} as XRReferenceSpace };
}

function makeControllerFixture(options: {
  gripPosition?: THREE.Vector3;
  gripQuaternion?: THREE.Quaternion;
  rayPosition?: THREE.Vector3;
  rayQuaternion?: THREE.Quaternion;
  trigger?: number;
  grip?: number;
  omitGripPose?: boolean;
  omitRayPose?: boolean;
  handedness?: Handedness;
}) {
  const gripSpace = { kind: 'grip' } as unknown as XRSpace;
  const targetRaySpace = { kind: 'ray' } as unknown as XRSpace;
  const gripPos = options.gripPosition ?? new THREE.Vector3(0.2, 1.1, -0.3);
  const gripQuat = options.gripQuaternion ?? new THREE.Quaternion();
  const rayPos = options.rayPosition ?? gripPos;
  const rayQuat = options.rayQuaternion ?? gripQuat;

  const source = {
    handedness: options.handedness ?? 'right',
    targetRayMode: 'tracked-pointer',
    gripSpace,
    targetRaySpace,
    profiles: [],
    gamepad: {
      buttons: [
        { pressed: (options.trigger ?? 0) >= 0.7, value: options.trigger ?? 0 },
        { pressed: (options.grip ?? 0) >= 0.7, value: options.grip ?? 0 },
      ],
    } as unknown as Gamepad,
  } as unknown as XRInputSource;

  const makeTransform = (pos: THREE.Vector3, quat: THREE.Quaternion) => ({
    position: { x: pos.x, y: pos.y, z: pos.z },
    orientation: { x: quat.x, y: quat.y, z: quat.z, w: quat.w },
    matrix: new Float32Array(
      new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1)).elements,
    ),
  });
  const gripTransform = makeTransform(gripPos, gripQuat);
  const rayTransform = makeTransform(rayPos, rayQuat);

  const frame = {
    getPose: (space: XRSpace) => {
      if (space === gripSpace && !options.omitGripPose) {
        return { transform: gripTransform };
      }
      if (space === targetRaySpace && !options.omitRayPose) {
        return { transform: rayTransform };
      }
      return undefined;
    },
  } as unknown as XRFrame;

  return { source, frame, referenceSpace: {} as XRReferenceSpace };
}

describe('hand gesture recognizer', () => {
  it('enforces pinch hysteresis at 0.024m enter, 0.035m hold, and 0.045m exit', () => {
    const recognizer = createHandGestureRecognizer();
    const rig = makeHandRig('right', {
      thumbTipOffset: new THREE.Vector3(0.06, 0, 0),
    });

    const open = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(open.tracked).toBe(true);
    expect(open.sourceKind).toBe('hand');
    expect(open.pinchActive).toBe(false);
    expect(open.pinchStrength).toBe(0);

    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.024, 0, 0) });
    const entered = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(entered.pinchActive).toBe(true);
    expect(entered.pinchStrength).toBe(1);
    const expectedMid = entered.thumbTip.clone().add(entered.indexTip).multiplyScalar(0.5);
    expect(entered.pinchMidpoint.distanceTo(expectedMid)).toBeLessThan(1e-6);

    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.035, 0, 0) });
    const held = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(held.pinchActive).toBe(true);
    expect(held.pinchStrength).toBeGreaterThan(0);
    expect(held.pinchStrength).toBeLessThan(1);

    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.045, 0, 0) });
    const exited = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(exited.pinchActive).toBe(false);
    expect(exited.pinchStrength).toBe(0);

    // Returning inside the hysteresis band must not re-enter until crossing pinchEnterMeters.
    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.035, 0, 0) });
    const staysOff = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(staysOff.pinchActive).toBe(false);
  });

  it('enforces fist hysteresis and disambiguates pistol pose from fist including trigger pull', () => {
    const recognizer = createHandGestureRecognizer();
    const rig = makeHandRig('right', {
      indexCurl: 0.05,
      middleCurl: 0.9,
      ringCurl: 0.9,
      pinkyCurl: 0.9,
    });

    const pistol = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(pistol.pistolPoseActive).toBe(true);
    expect(pistol.fistActive).toBe(false);
    expect(pistol.triggerCurl).toBeLessThan(0.15);
    expect(pistol.aimDirection.dot(new THREE.Vector3(0, 0, -1))).toBeGreaterThan(0.99);

    // Pull index trigger while thumb remains upright: pistolPoseActive stays true, triggerCurl tracks curl.
    rig.setPose({
      indexCurl: 0.78,
      middleCurl: 0.9,
      ringCurl: 0.9,
      pinkyCurl: 0.9,
    });
    const triggerPulled = recognizer.updateFromHand(
      rig.xrHand,
      rig.frame,
      rig.referenceSpace,
      'right',
    );
    expect(triggerPulled.pistolPoseActive).toBe(true);
    expect(triggerPulled.fistActive).toBe(false);
    expect(triggerPulled.triggerCurl).toBeGreaterThan(0.7);

    // Tuck thumb into fist while all four fingers are curled -> switches to fistActive.
    rig.setPose({
      indexCurl: 0.9,
      middleCurl: 0.9,
      ringCurl: 0.9,
      pinkyCurl: 0.9,
      thumbTucked: true,
    });
    const fist = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(fist.fistActive).toBe(true);
    expect(fist.pistolPoseActive).toBe(false);
    expect(fist.fistStrength).toBeGreaterThanOrEqual(0.72);

    // Hold fist inside hysteresis band (mean ~0.64 >= 0.56).
    rig.setPose({
      indexCurl: 0.64,
      middleCurl: 0.64,
      ringCurl: 0.64,
      pinkyCurl: 0.64,
      thumbTucked: true,
    });
    const fistHeld = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(fistHeld.fistActive).toBe(true);

    // Extending index out of fist immediately disambiguates to pistol pose.
    rig.setPose({
      indexCurl: 0.1,
      middleCurl: 0.9,
      ringCurl: 0.9,
      pinkyCurl: 0.9,
    });
    const backToPistol = recognizer.updateFromHand(
      rig.xrHand,
      rig.frame,
      rig.referenceSpace,
      'right',
    );
    expect(backToPistol.pistolPoseActive).toBe(true);
    expect(backToPistol.fistActive).toBe(false);

    // Releasing below fistCurlExit exits fist cleanly.
    rig.setPose({ indexCurl: 0.2, middleCurl: 0.2, ringCurl: 0.2, pinkyCurl: 0.2 });
    const released = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
    expect(released.fistActive).toBe(false);
    expect(released.pistolPoseActive).toBe(false);
  });

  it('detects curl and gesture classification invariantly across hand scales and rotations', () => {
    for (const scale of [0.7, 1.4]) {
      const recognizer = createHandGestureRecognizer();
      const rig = makeHandRig('left', {
        indexCurl: 0.05,
        middleCurl: 0.9,
        ringCurl: 0.9,
        pinkyCurl: 0.9,
        scale,
        rotation: new THREE.Euler(0.6, -1.1, 0.4),
      });
      const pistol = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left');
      expect(pistol.pistolPoseActive).toBe(true);
      expect(pistol.fistActive).toBe(false);

      recognizer.reset();
      rig.setPose({
        indexCurl: 0.9,
        middleCurl: 0.9,
        ringCurl: 0.9,
        pinkyCurl: 0.9,
        thumbTucked: true,
        scale,
        rotation: new THREE.Euler(-0.8, 1.5, -0.5),
      });
      const fist = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left');
      expect(fist.fistActive).toBe(true);
      expect(fist.pistolPoseActive).toBe(false);
    }
  });

  it.each(['left', 'right'] as const)(
    'computes palmNormal and openPalmUp accurately for %s hands including real Quest poses',
    (side) => {
      const recognizer = createHandGestureRecognizer();
      // In WebXR wrist space, -Y is palm. Rotating 180° around Z points -Y to world +Y (palm up).
      const palmUpRig = makeHandRig(side, {
        rotation: new THREE.Euler(0, 0, Math.PI),
      });
      const palmUp = recognizer.updateFromHand(
        palmUpRig.xrHand,
        palmUpRig.frame,
        palmUpRig.referenceSpace,
        side,
      );
      expect(palmUp.palmNormal.y).toBeGreaterThan(0.95);
      expect(palmUp.openPalmUp).toBe(true);

      // Rotating back to 0° points palm down (-Y).
      palmUpRig.setPose({ rotation: new THREE.Euler(0, 0, 0) });
      const palmDown = recognizer.updateFromHand(
        palmUpRig.xrHand,
        palmUpRig.frame,
        palmUpRig.referenceSpace,
        side,
      );
      expect(palmDown.palmNormal.y).toBeLessThan(-0.95);
      expect(palmDown.openPalmUp).toBe(false);

      // Verify against captured Quest open & fist joint poses.
      const questOpenUp = makeStandardPoseFrame(side, 'open', new THREE.Euler(0, 0, Math.PI));
      const questPalmUp = recognizer.updateFromHand(
        questOpenUp.xrHand,
        questOpenUp.frame,
        questOpenUp.referenceSpace,
        side,
      );
      expect(questPalmUp.palmNormal.y).toBeGreaterThan(0.65);
      expect(questPalmUp.openPalmUp).toBe(true);
      expect(questPalmUp.fistActive).toBe(false);

      const questFist = makeStandardPoseFrame(side, 'fist', new THREE.Euler(0, 0, Math.PI));
      const questFistSnap = recognizer.updateFromHand(
        questFist.xrHand,
        questFist.frame,
        questFist.referenceSpace,
        side,
      );
      expect(questFistSnap.fistActive).toBe(true);
      expect(questFistSnap.pistolPoseActive).toBe(false);
      expect(questFistSnap.openPalmUp).toBe(false);
    },
  );

  it('enforces thumbIndexSpanActive bounds (0.04m false, 0.11m true, 0.22m false)', () => {
    const recognizer = createHandGestureRecognizer();
    const rig = makeHandRig('left', {
      middleCurl: 0.85,
      ringCurl: 0.85,
      pinkyCurl: 0.85,
      thumbTipOffset: new THREE.Vector3(0.04, 0, 0),
    });

    const tooClose = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left');
    expect(tooClose.thumbIndexSpanMeters).toBeCloseTo(0.04, 4);
    expect(tooClose.thumbIndexSpanActive).toBe(false);
    expect(tooClose.thumbTip.distanceTo(tooClose.indexTip)).toBeCloseTo(0.04, 4);

    rig.setPose({
      middleCurl: 0.85,
      ringCurl: 0.85,
      pinkyCurl: 0.85,
      thumbTipOffset: new THREE.Vector3(0.11, 0, 0),
    });
    const inRange = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left');
    expect(inRange.thumbIndexSpanMeters).toBeCloseTo(0.11, 4);
    expect(inRange.thumbIndexSpanActive).toBe(true);

    rig.setPose({
      middleCurl: 0.85,
      ringCurl: 0.85,
      pinkyCurl: 0.85,
      thumbTipOffset: new THREE.Vector3(0.22, 0, 0),
    });
    const tooWide = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left');
    expect(tooWide.thumbIndexSpanMeters).toBeCloseTo(0.22, 4);
    expect(tooWide.thumbIndexSpanActive).toBe(false);
  });

  it('falls back cleanly to getJointPose when fillPoses is absent or returns false', () => {
    const recognizerBatched = createHandGestureRecognizer();
    const recognizerFallback = createHandGestureRecognizer();
    const batchedRig = makeHandRig(
      'right',
      { indexCurl: 0.1, middleCurl: 0.9, ringCurl: 0.9, pinkyCurl: 0.9 },
      true,
    );
    const fallbackRig = makeHandRig(
      'right',
      { indexCurl: 0.1, middleCurl: 0.9, ringCurl: 0.9, pinkyCurl: 0.9 },
      false,
    );

    const a = recognizerBatched.updateFromHand(
      batchedRig.xrHand,
      batchedRig.frame,
      batchedRig.referenceSpace,
      'right',
    );
    const b = recognizerFallback.updateFromHand(
      fallbackRig.xrHand,
      fallbackRig.frame,
      fallbackRig.referenceSpace,
      'right',
    );

    expect(batchedRig.fillPoses).toHaveBeenCalledTimes(1);
    expect(batchedRig.getJointPose).not.toHaveBeenCalled();
    expect(fallbackRig.getJointPose).toHaveBeenCalledTimes(25);
    expect(b.pistolPoseActive).toBe(a.pistolPoseActive);
    expect(b.palmNormal.distanceTo(a.palmNormal)).toBeLessThan(1e-6);
    expect(b.aimOrigin.distanceTo(a.aimOrigin)).toBeLessThan(1e-6);
    expect(b.aimDirection.distanceTo(a.aimDirection)).toBeLessThan(1e-6);

    // Also verify fallback when fillPoses returns false.
    batchedRig.fillPoses.mockReturnValueOnce(false);
    const c = recognizerBatched.updateFromHand(
      batchedRig.xrHand,
      batchedRig.frame,
      batchedRig.referenceSpace,
      'right',
    );
    expect(batchedRig.getJointPose).toHaveBeenCalledTimes(25);
    expect(c.pistolPoseActive).toBe(true);
  });

  it('maps updateFromController trigger, grip, pistolPoseActive, openPalmUp, and synthetic span', () => {
    const recognizer = createHandGestureRecognizer();

    // Neutral pointing controller: pistolPoseActive true, trigger/grip inactive.
    const neutral = makeControllerFixture({ handedness: 'right', trigger: 0, grip: 0 });
    const neutralSnap = recognizer.updateFromController(
      neutral.source,
      neutral.frame,
      neutral.referenceSpace,
      'right',
    );
    expect(neutralSnap.tracked).toBe(true);
    expect(neutralSnap.sourceKind).toBe('controller');
    expect(neutralSnap.pistolPoseActive).toBe(true);
    expect(neutralSnap.pinchActive).toBe(false);
    expect(neutralSnap.fistActive).toBe(false);
    expect(neutralSnap.thumbIndexSpanActive).toBe(false);
    expect(neutralSnap.openPalmUp).toBe(false);

    // Trigger hysteresis: enter at 0.8, hold at 0.5, exit at 0.2.
    const trigHigh = makeControllerFixture({ handedness: 'right', trigger: 0.8, grip: 0 });
    const trigHighSnap = recognizer.updateFromController(
      trigHigh.source,
      trigHigh.frame,
      trigHigh.referenceSpace,
      'right',
    );
    expect(trigHighSnap.pinchActive).toBe(true);
    expect(trigHighSnap.pinchStrength).toBeCloseTo(0.8);
    expect(trigHighSnap.triggerCurl).toBeCloseTo(0.8);
    expect(trigHighSnap.pistolPoseActive).toBe(true);

    const trigMid = makeControllerFixture({ handedness: 'right', trigger: 0.5, grip: 0 });
    expect(
      recognizer.updateFromController(
        trigMid.source,
        trigMid.frame,
        trigMid.referenceSpace,
        'right',
      ).pinchActive,
    ).toBe(true);

    const trigLow = makeControllerFixture({ handedness: 'right', trigger: 0.2, grip: 0 });
    expect(
      recognizer.updateFromController(
        trigLow.source,
        trigLow.frame,
        trigLow.referenceSpace,
        'right',
      ).pinchActive,
    ).toBe(false);

    // Grip held with open trigger (< 0.3) -> fistActive + thumbIndexSpanActive with ±0.06m along local Y.
    const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0.5, -0.2));
    const origin = new THREE.Vector3(0.25, 1.15, -0.35);
    const spanCtrl = makeControllerFixture({
      handedness: 'right',
      gripPosition: origin,
      gripQuaternion: rot,
      grip: 0.9,
      trigger: 0.1,
    });
    const spanSnap = recognizer.updateFromController(
      spanCtrl.source,
      spanCtrl.frame,
      spanCtrl.referenceSpace,
      'right',
    );
    expect(spanSnap.fistActive).toBe(true);
    expect(spanSnap.fistStrength).toBeCloseTo(0.9);
    expect(spanSnap.pistolPoseActive).toBe(true);
    expect(spanSnap.thumbIndexSpanActive).toBe(true);
    expect(spanSnap.thumbIndexSpanMeters).toBeCloseTo(0.12);
    const localY = new THREE.Vector3(0, 1, 0).applyQuaternion(rot);
    expect(spanSnap.thumbTip.distanceTo(origin.clone().addScaledVector(localY, 0.06))).toBeLessThan(
      1e-6,
    );
    expect(
      spanSnap.indexTip.distanceTo(origin.clone().addScaledVector(localY, -0.06)),
    ).toBeLessThan(1e-6);

    // Controller palm up without grip/trigger -> openPalmUp true, pistolPoseActive false.
    recognizer.reset('right');
    const rightPalmUpQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      -Math.PI / 2,
    );
    const rightPalmUp = makeControllerFixture({
      handedness: 'right',
      gripQuaternion: rightPalmUpQuat,
      grip: 0,
      trigger: 0,
    });
    const rightPalmUpSnap = recognizer.updateFromController(
      rightPalmUp.source,
      rightPalmUp.frame,
      rightPalmUp.referenceSpace,
      'right',
    );
    expect(rightPalmUpSnap.palmNormal.y).toBeGreaterThan(0.95);
    expect(rightPalmUpSnap.openPalmUp).toBe(true);
    expect(rightPalmUpSnap.pistolPoseActive).toBe(false);

    const leftPalmUpQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      Math.PI / 2,
    );
    const leftPalmUp = makeControllerFixture({
      handedness: 'left',
      gripQuaternion: leftPalmUpQuat,
      grip: 0,
      trigger: 0,
    });
    const leftPalmUpSnap = recognizer.updateFromController(
      leftPalmUp.source,
      leftPalmUp.frame,
      leftPalmUp.referenceSpace,
      'left',
    );
    expect(leftPalmUpSnap.palmNormal.y).toBeGreaterThan(0.95);
    expect(leftPalmUpSnap.openPalmUp).toBe(true);

    // Untracked controller returns tracked: false, sourceKind: 'none'.
    const lost = makeControllerFixture({ omitGripPose: true, omitRayPose: true });
    const lostSnap = recognizer.updateFromController(
      lost.source,
      lost.frame,
      lost.referenceSpace,
      'right',
    );
    expect(lostSnap.tracked).toBe(false);
    expect(lostSnap.sourceKind).toBe('none');
  });

  it('isolates left/right state and clears state cleanly on reset()', () => {
    const recognizer = createHandGestureRecognizer();
    const leftRig = makeHandRig('left', { thumbTipOffset: new THREE.Vector3(0.02, 0, 0) });
    const rightRig = makeHandRig('right', { thumbTipOffset: new THREE.Vector3(0.02, 0, 0) });

    const leftSnap = recognizer.updateFromHand(
      leftRig.xrHand,
      leftRig.frame,
      leftRig.referenceSpace,
      'left',
    );
    const rightSnap = recognizer.updateFromHand(
      rightRig.xrHand,
      rightRig.frame,
      rightRig.referenceSpace,
      'right',
    );
    expect(leftSnap).not.toBe(rightSnap);
    expect(leftSnap.pinchActive).toBe(true);
    expect(rightSnap.pinchActive).toBe(true);

    recognizer.reset('left');
    expect(leftSnap.tracked).toBe(false);
    expect(leftSnap.sourceKind).toBe('none');
    expect(leftSnap.pinchActive).toBe(false);
    expect(rightSnap.tracked).toBe(true);
    expect(rightSnap.pinchActive).toBe(true);

    // After resetting left, entering at 0.035m (inside exit threshold) must stay false.
    leftRig.setPose({ thumbTipOffset: new THREE.Vector3(0.035, 0, 0) });
    const leftAfterReset = recognizer.updateFromHand(
      leftRig.xrHand,
      leftRig.frame,
      leftRig.referenceSpace,
      'left',
    );
    expect(leftAfterReset.pinchActive).toBe(false);

    recognizer.reset();
    expect(rightSnap.tracked).toBe(false);
    expect(rightSnap.pinchActive).toBe(false);
  });

  it('performs zero per-frame allocations across 1,000 consecutive updateFromHand calls', () => {
    const recognizer = createHandGestureRecognizer();
    const rig = makeHandRig('right');

    // Warm-up call: populates the WeakMap<XRHand, JointBatch> cache once.
    const first: HandGestureSnapshot = recognizer.updateFromHand(
      rig.xrHand,
      rig.frame,
      rig.referenceSpace,
      'right',
    );
    expect(rig.fillPoses).toHaveBeenCalledTimes(1);
    const firstSpaces = rig.fillPoses.mock.calls[0][0];
    const firstTransforms = rig.fillPoses.mock.calls[0][2];

    const handGetSpy = vi.spyOn(rig.xrHand as unknown as Map<XRHandJoint, XRJointSpace>, 'get');
    const vecCloneSpy = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const quatCloneSpy = vi.spyOn(THREE.Quaternion.prototype, 'clone');
    const matCloneSpy = vi.spyOn(THREE.Matrix4.prototype, 'clone');
    const float32Spy = vi.spyOn(globalThis, 'Float32Array');
    const int8Spy = vi.spyOn(globalThis, 'Int8Array');
    const uint8Spy = vi.spyOn(globalThis, 'Uint8Array');

    rig.fillPoses.mockClear();

    for (let i = 0; i < 1000; i++) {
      const next = recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'right');
      expect(next).toBe(first);
      expect(next.wristPosition).toBe(first.wristPosition);
      expect(next.wristQuaternion).toBe(first.wristQuaternion);
      expect(next.palmNormal).toBe(first.palmNormal);
      expect(next.aimOrigin).toBe(first.aimOrigin);
      expect(next.aimDirection).toBe(first.aimDirection);
      expect(next.pinchMidpoint).toBe(first.pinchMidpoint);
      expect(next.thumbTip).toBe(first.thumbTip);
      expect(next.indexTip).toBe(first.indexTip);
    }

    expect(rig.fillPoses).toHaveBeenCalledTimes(1000);
    for (const call of rig.fillPoses.mock.calls) {
      expect(call[0]).toBe(firstSpaces);
      expect(call[2]).toBe(firstTransforms);
    }
    expect(handGetSpy).not.toHaveBeenCalled();
    expect(vecCloneSpy).not.toHaveBeenCalled();
    expect(quatCloneSpy).not.toHaveBeenCalled();
    expect(matCloneSpy).not.toHaveBeenCalled();
    expect(float32Spy).not.toHaveBeenCalled();
    expect(int8Spy).not.toHaveBeenCalled();
    expect(uint8Spy).not.toHaveBeenCalled();

    vi.restoreAllMocks();
  });

  it('respects custom HandGestureOptions thresholds and resets state on tracking loss', () => {
    const recognizer = createHandGestureRecognizer({
      pinchEnterMeters: 0.015,
      pinchExitMeters: 0.025,
      fistCurlEnter: 0.85,
      fistCurlExit: 0.7,
      thumbIndexMinSpanMeters: 0.08,
      thumbIndexMaxSpanMeters: 0.14,
    });
    const rig = makeHandRig('left', { thumbTipOffset: new THREE.Vector3(0.02, 0, 0) });

    // 0.02m does not trigger custom pinchEnterMeters = 0.015m.
    expect(
      recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left').pinchActive,
    ).toBe(false);

    // 0.014m enters pinch.
    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.014, 0, 0) });
    expect(
      recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left').pinchActive,
    ).toBe(true);

    // Loss of wrist tracking clears snapshot and hysteresis state.
    const emptyHand = new Map() as unknown as XRHand;
    const lost = recognizer.updateFromHand(emptyHand, rig.frame, rig.referenceSpace, 'left');
    expect(lost.tracked).toBe(false);
    expect(lost.sourceKind).toBe('none');
    expect(lost.pinchActive).toBe(false);

    // Re-acquiring at 0.02m stays inactive since hysteresis was cleared on tracking loss.
    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.02, 0, 0) });
    expect(
      recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left').pinchActive,
    ).toBe(false);

    // Custom span bounds [0.08, 0.14].
    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.06, 0, 0) });
    expect(
      recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left')
        .thumbIndexSpanActive,
    ).toBe(false);
    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.11, 0, 0) });
    expect(
      recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left')
        .thumbIndexSpanActive,
    ).toBe(true);
    rig.setPose({ thumbTipOffset: new THREE.Vector3(0.16, 0, 0) });
    expect(
      recognizer.updateFromHand(rig.xrHand, rig.frame, rig.referenceSpace, 'left')
        .thumbIndexSpanActive,
    ).toBe(false);
  });

  it('performs zero per-frame allocations across 1,000 consecutive updateFromController calls', () => {
    const recognizer = createHandGestureRecognizer();
    const ctrl = makeControllerFixture({ handedness: 'left', grip: 0.9, trigger: 0.1 });
    const first = recognizer.updateFromController(
      ctrl.source,
      ctrl.frame,
      ctrl.referenceSpace,
      'left',
    );

    const vecCloneSpy = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const quatCloneSpy = vi.spyOn(THREE.Quaternion.prototype, 'clone');
    const matCloneSpy = vi.spyOn(THREE.Matrix4.prototype, 'clone');
    const float32Spy = vi.spyOn(globalThis, 'Float32Array');

    for (let i = 0; i < 1000; i++) {
      const next = recognizer.updateFromController(
        ctrl.source,
        ctrl.frame,
        ctrl.referenceSpace,
        'left',
      );
      expect(next).toBe(first);
      expect(next.wristPosition).toBe(first.wristPosition);
      expect(next.thumbTip).toBe(first.thumbTip);
      expect(next.indexTip).toBe(first.indexTip);
    }

    expect(vecCloneSpy).not.toHaveBeenCalled();
    expect(quatCloneSpy).not.toHaveBeenCalled();
    expect(matCloneSpy).not.toHaveBeenCalled();
    expect(float32Spy).not.toHaveBeenCalled();

    vi.restoreAllMocks();
  });
});
