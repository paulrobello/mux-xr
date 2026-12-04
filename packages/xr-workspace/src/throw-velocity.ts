import * as THREE from 'three';

/** Linear and angular velocity snapshot returned by a {@link VelocityTracker}. */
export interface VelocitySample {
  readonly linear: THREE.Vector3;
  readonly angular: THREE.Vector3;
  readonly speed: number;
}

/** Configuration for {@link createVelocityTracker}. */
export interface VelocityTrackerOptions {
  /** Ring buffer capacity in pose samples (default 8, minimum 2). */
  windowSize?: number;
  /** Trailing valid samples dropped by `releaseVelocity()` when enough samples exist (default 1). */
  dropRecentFramesOnRelease?: number;
  /** Maximum age in seconds relative to the latest pushed timestamp (default 0.14). */
  maxSampleAgeSeconds?: number;
}

/** Zero-allocation pose velocity tracker for VR throw and flick release estimation. */
export interface VelocityTracker {
  push(position: THREE.Vector3, quaternion: THREE.Quaternion, timeSeconds: number): void;
  current(target?: VelocitySample): VelocitySample;
  /** Weighted peak over the valid window excluding final release-deceleration frames. */
  releaseVelocity(target?: VelocitySample): VelocitySample;
  reset(): void;
}

interface MutableVelocitySample {
  linear: THREE.Vector3;
  angular: THREE.Vector3;
  speed: number;
}

interface SampleSlot {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  timeSeconds: number;
  linearVel: THREE.Vector3;
  angularVel: THREE.Vector3;
  speed: number;
  valid: boolean;
}

const DEFAULT_WINDOW_SIZE = 8;
const MIN_WINDOW_SIZE = 2;
const DEFAULT_DROP_RECENT_FRAMES = 1;
const DEFAULT_MAX_SAMPLE_AGE_SECONDS = 0.14;
const MIN_DT_SECONDS = 1e-5;
const MAX_THROW_SPEED_MPS = 25;
const ANGULAR_EPSILON = 1e-8;
const SPEED_BIAS_EPSILON = 1e-6;

function createSample(): MutableVelocitySample {
  return {
    linear: new THREE.Vector3(),
    angular: new THREE.Vector3(),
    speed: 0,
  };
}

function createSlot(): SampleSlot {
  return {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    timeSeconds: 0,
    linearVel: new THREE.Vector3(),
    angularVel: new THREE.Vector3(),
    speed: 0,
    valid: false,
  };
}

function zeroSample(out: MutableVelocitySample): VelocitySample {
  out.linear.set(0, 0, 0);
  out.angular.set(0, 0, 0);
  out.speed = 0;
  return out;
}

function isFiniteVector3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function isFiniteQuaternion(q: THREE.Quaternion): boolean {
  return (
    Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w)
  );
}

/** Creates a fixed-capacity ring-buffer tracker that computes linear and angular throw velocity. */
export function createVelocityTracker(options?: VelocityTrackerOptions): VelocityTracker {
  const rawWindow = options?.windowSize ?? DEFAULT_WINDOW_SIZE;
  const windowSize = Number.isFinite(rawWindow)
    ? Math.max(MIN_WINDOW_SIZE, Math.floor(rawWindow))
    : DEFAULT_WINDOW_SIZE;

  const rawDrop = options?.dropRecentFramesOnRelease ?? DEFAULT_DROP_RECENT_FRAMES;
  const dropRecentFramesOnRelease = Number.isFinite(rawDrop)
    ? Math.max(0, Math.floor(rawDrop))
    : DEFAULT_DROP_RECENT_FRAMES;

  const rawMaxAge = options?.maxSampleAgeSeconds ?? DEFAULT_MAX_SAMPLE_AGE_SECONDS;
  const maxSampleAgeSeconds = Number.isFinite(rawMaxAge)
    ? Math.max(0, rawMaxAge)
    : DEFAULT_MAX_SAMPLE_AGE_SECONDS;

  const slots: SampleSlot[] = [];
  for (let i = 0; i < windowSize; i += 1) {
    slots.push(createSlot());
  }
  const validIndices = new Int32Array(windowSize);

  const currentDefault = createSample();
  const releaseDefault = createSample();
  const scratchLinear = new THREE.Vector3();
  const scratchAngular = new THREE.Vector3();
  const scratchPrevInv = new THREE.Quaternion();
  const scratchDeltaQuat = new THREE.Quaternion();

  let head = 0;
  let count = 0;

  return {
    push(position, quaternion, timeSeconds) {
      if (
        !Number.isFinite(timeSeconds) ||
        !isFiniteVector3(position) ||
        !isFiniteQuaternion(quaternion)
      ) {
        return;
      }

      if (count > 0) {
        const prevSlot = slots[(head - 1 + windowSize) % windowSize];
        const dt = timeSeconds - prevSlot.timeSeconds;
        if (dt <= MIN_DT_SECONDS) {
          return;
        }

        const slot = slots[head];
        slot.position.copy(position);
        slot.quaternion.copy(quaternion).normalize();
        slot.timeSeconds = timeSeconds;

        scratchLinear.subVectors(slot.position, prevSlot.position);
        const rawSpeed = scratchLinear.length() / dt;
        if (!Number.isFinite(rawSpeed) || rawSpeed > MAX_THROW_SPEED_MPS) {
          slot.linearVel.set(0, 0, 0);
          slot.angularVel.set(0, 0, 0);
          slot.speed = 0;
          slot.valid = false;
        } else {
          slot.linearVel.copy(scratchLinear).divideScalar(dt);
          slot.speed = Math.min(MAX_THROW_SPEED_MPS, rawSpeed);

          scratchPrevInv.copy(prevSlot.quaternion).invert();
          scratchDeltaQuat.copy(slot.quaternion).multiply(scratchPrevInv).normalize();
          if (scratchDeltaQuat.w < 0) {
            scratchDeltaQuat.set(
              -scratchDeltaQuat.x,
              -scratchDeltaQuat.y,
              -scratchDeltaQuat.z,
              -scratchDeltaQuat.w,
            );
          }
          const sinHalfAngle = Math.hypot(
            scratchDeltaQuat.x,
            scratchDeltaQuat.y,
            scratchDeltaQuat.z,
          );
          if (sinHalfAngle <= ANGULAR_EPSILON) {
            slot.angularVel.set(0, 0, 0);
          } else {
            const w = THREE.MathUtils.clamp(scratchDeltaQuat.w, 0, 1);
            const angle = 2 * Math.atan2(sinHalfAngle, w);
            const angularScale = angle / (sinHalfAngle * dt);
            slot.angularVel.set(
              scratchDeltaQuat.x * angularScale,
              scratchDeltaQuat.y * angularScale,
              scratchDeltaQuat.z * angularScale,
            );
          }
          slot.valid = true;
        }
      } else {
        const slot = slots[head];
        slot.position.copy(position);
        slot.quaternion.copy(quaternion).normalize();
        slot.timeSeconds = timeSeconds;
        slot.linearVel.set(0, 0, 0);
        slot.angularVel.set(0, 0, 0);
        slot.speed = 0;
        slot.valid = false;
      }

      head = (head + 1) % windowSize;
      if (count < windowSize) {
        count += 1;
      }
    },

    current(target) {
      const out = (target as MutableVelocitySample | undefined) ?? currentDefault;
      if (count < 2) {
        return zeroSample(out);
      }

      const latestTime = slots[(head - 1 + windowSize) % windowSize].timeSeconds;
      for (let i = count - 1; i >= 0; i -= 1) {
        const slot = slots[(head - count + i + windowSize) % windowSize];
        if (latestTime - slot.timeSeconds > maxSampleAgeSeconds) {
          break;
        }
        if (!slot.valid) {
          continue;
        }
        out.linear.copy(slot.linearVel);
        out.angular.copy(slot.angularVel);
        out.speed = Math.min(MAX_THROW_SPEED_MPS, slot.speed);
        return out;
      }

      return zeroSample(out);
    },

    releaseVelocity(target) {
      const out = (target as MutableVelocitySample | undefined) ?? releaseDefault;
      if (count < 2) {
        return zeroSample(out);
      }

      const latestTime = slots[(head - 1 + windowSize) % windowSize].timeSeconds;
      let validCount = 0;
      for (let i = 0; i < count; i += 1) {
        const idx = (head - count + i + windowSize) % windowSize;
        const slot = slots[idx];
        if (latestTime - slot.timeSeconds <= maxSampleAgeSeconds && slot.valid) {
          validIndices[validCount] = idx;
          validCount += 1;
        }
      }

      if (validCount === 0) {
        return zeroSample(out);
      }

      const dropCount = Math.min(dropRecentFramesOnRelease, validCount - 1);
      const usableCount = validCount - dropCount;

      let maxLinearSpeed = 0;
      let maxAngularSpeed = 0;
      for (let i = 0; i < usableCount; i += 1) {
        const slot = slots[validIndices[i]];
        if (slot.speed > maxLinearSpeed) {
          maxLinearSpeed = slot.speed;
        }
        const angularSpeed = slot.angularVel.length();
        if (angularSpeed > maxAngularSpeed) {
          maxAngularSpeed = angularSpeed;
        }
      }

      scratchLinear.set(0, 0, 0);
      scratchAngular.set(0, 0, 0);
      let totalWeight = 0;
      const biasLinear = maxLinearSpeed > SPEED_BIAS_EPSILON;
      const biasAngular = !biasLinear && maxAngularSpeed > SPEED_BIAS_EPSILON;

      for (let i = 0; i < usableCount; i += 1) {
        const slot = slots[validIndices[i]];
        const recency = (i + 1) / usableCount;
        const recencyWeight = recency * recency;
        let weight = recencyWeight;
        if (biasLinear) {
          const ratio = slot.speed / maxLinearSpeed;
          weight = recencyWeight * (0.15 + 0.85 * ratio * ratio);
        } else if (biasAngular) {
          const ratio = slot.angularVel.length() / maxAngularSpeed;
          weight = recencyWeight * (0.15 + 0.85 * ratio * ratio);
        }
        if (weight <= 0) {
          continue;
        }
        scratchLinear.addScaledVector(slot.linearVel, weight);
        scratchAngular.addScaledVector(slot.angularVel, weight);
        totalWeight += weight;
      }

      if (totalWeight <= 0) {
        return zeroSample(out);
      }

      out.linear.copy(scratchLinear).divideScalar(totalWeight);
      out.angular.copy(scratchAngular).divideScalar(totalWeight);
      let speed = out.linear.length();
      if (speed > MAX_THROW_SPEED_MPS) {
        out.linear.multiplyScalar(MAX_THROW_SPEED_MPS / speed);
        speed = MAX_THROW_SPEED_MPS;
      }
      out.speed = speed;
      return out;
    },

    reset() {
      head = 0;
      count = 0;
      for (let i = 0; i < windowSize; i += 1) {
        const slot = slots[i];
        slot.position.set(0, 0, 0);
        slot.quaternion.set(0, 0, 0, 1);
        slot.timeSeconds = 0;
        slot.linearVel.set(0, 0, 0);
        slot.angularVel.set(0, 0, 0);
        slot.speed = 0;
        slot.valid = false;
      }
      zeroSample(currentDefault);
      zeroSample(releaseDefault);
    },
  };
}
