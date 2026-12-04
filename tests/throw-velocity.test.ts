import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  createVelocityTracker,
  type VelocitySample,
} from '../packages/xr-workspace/src/throw-velocity';

function makeSample(): VelocitySample {
  return {
    linear: new THREE.Vector3(),
    angular: new THREE.Vector3(),
    speed: 0,
  };
}

describe('throw velocity tracker', () => {
  it('returns zero velocity until at least two valid pose samples exist', () => {
    const tracker = createVelocityTracker();
    const emptyCurrent = tracker.current();
    expect(emptyCurrent.speed).toBe(0);
    expect(emptyCurrent.linear.length()).toBe(0);
    expect(emptyCurrent.angular.length()).toBe(0);

    const emptyRelease = tracker.releaseVelocity();
    expect(emptyRelease.speed).toBe(0);

    tracker.push(new THREE.Vector3(1, 2, 3), new THREE.Quaternion(), 0.5);
    expect(tracker.current().speed).toBe(0);
    expect(tracker.releaseVelocity().speed).toBe(0);
  });

  it('computes exact constant linear velocity and speed across ring buffer wraparound', () => {
    const tracker = createVelocityTracker({ windowSize: 4 });
    const velocity = new THREE.Vector3(3, -1.5, 2);
    const quat = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const dt = 0.011;

    for (let i = 0; i < 10; i += 1) {
      const t = i * dt;
      pos.copy(velocity).multiplyScalar(t);
      tracker.push(pos, quat, t);
    }

    const expectedSpeed = velocity.length();
    const current = tracker.current();
    expect(current.linear.x).toBeCloseTo(velocity.x, 5);
    expect(current.linear.y).toBeCloseTo(velocity.y, 5);
    expect(current.linear.z).toBeCloseTo(velocity.z, 5);
    expect(current.speed).toBeCloseTo(expectedSpeed, 5);
    expect(current.angular.length()).toBeCloseTo(0, 6);

    const release = tracker.releaseVelocity();
    expect(release.linear.x).toBeCloseTo(velocity.x, 5);
    expect(release.linear.y).toBeCloseTo(velocity.y, 5);
    expect(release.linear.z).toBeCloseTo(velocity.z, 5);
    expect(release.speed).toBeCloseTo(expectedSpeed, 5);
  });

  it('drops final release-open deceleration frame and preserves peak throw speed', () => {
    const tracker = createVelocityTracker({
      windowSize: 8,
      dropRecentFramesOnRelease: 1,
      maxSampleAgeSeconds: 0.14,
    });
    const quat = new THREE.Quaternion();
    const dt = 0.011;
    // Speeds (m/s): 1.5, 3.5, 6.0, 8.5, 10.0 (peak), then 0.8 (hand-open slowdown)
    const segmentSpeeds = [1.5, 3.5, 6.0, 8.5, 10.0, 0.8];
    const pos = new THREE.Vector3(0, 1, 0);
    let time = 1.0;
    tracker.push(pos, quat, time);

    for (const speed of segmentSpeeds) {
      time += dt;
      pos.z -= speed * dt;
      tracker.push(pos, quat, time);
    }

    const current = tracker.current();
    expect(current.speed).toBeCloseTo(0.8, 4);
    expect(current.linear.z).toBeCloseTo(-0.8, 4);

    const release = tracker.releaseVelocity();
    expect(release).not.toBe(current);
    expect(current.speed).toBeCloseTo(0.8, 4);
    expect(release.speed).toBeGreaterThan(8.5);
    expect(release.speed).toBeLessThanOrEqual(10.01);
    expect(release.linear.z).toBeCloseTo(-release.speed, 5);
  });

  it('decays release velocity when holding stationary for multiple frames after moving', () => {
    const tracker = createVelocityTracker({ windowSize: 8, dropRecentFramesOnRelease: 1 });
    const quat = new THREE.Quaternion();
    const dt = 0.011;
    let time = 0;

    tracker.push(new THREE.Vector3(0, 0, 0), quat, time);
    time += dt;
    tracker.push(new THREE.Vector3(0.11, 0, 0), quat, time); // 10 m/s swing
    for (let i = 0; i < 5; i += 1) {
      time += dt;
      tracker.push(new THREE.Vector3(0.11, 0, 0), quat, time); // stationary hold ~55ms
    }

    expect(tracker.current().speed).toBe(0);
    expect(tracker.releaseVelocity().speed).toBeLessThan(2);
  });

  it('keeps at least one valid sample when fewer samples exist than dropRecentFramesOnRelease', () => {
    const tracker = createVelocityTracker({ dropRecentFramesOnRelease: 2 });
    const q = new THREE.Quaternion();
    tracker.push(new THREE.Vector3(0, 0, 0), q, 0.0);
    tracker.push(new THREE.Vector3(0.06, 0, 0), q, 0.01);

    const release = tracker.releaseVelocity();
    expect(release.linear.x).toBeCloseTo(6, 5);
    expect(release.speed).toBeCloseTo(6, 5);
  });

  it('extracts angular velocity around Y and Z axes including quaternion double-cover flips', () => {
    const tracker = createVelocityTracker({ windowSize: 6, dropRecentFramesOnRelease: 0 });
    const pos = new THREE.Vector3(0, 1.2, -0.5);
    const omegaY = Math.PI * 2; // 2*pi rad/s around +Y
    const dt = 0.012;
    const baseTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.7);
    const step = new THREE.Quaternion();
    const currentQuat = new THREE.Quaternion();

    for (let i = 0; i < 6; i += 1) {
      const t = i * dt;
      step.setFromAxisAngle(new THREE.Vector3(0, 1, 0), omegaY * t);
      currentQuat.multiplyQuaternions(step, baseTilt);
      if (i % 2 === 1) {
        // Flip quaternion sign to verify shortest-arc continuity across q / -q double cover.
        currentQuat.set(-currentQuat.x, -currentQuat.y, -currentQuat.z, -currentQuat.w);
      }
      tracker.push(pos, currentQuat, t);
    }

    const current = tracker.current();
    expect(current.speed).toBe(0);
    expect(current.angular.x).toBeCloseTo(0, 4);
    expect(current.angular.y).toBeCloseTo(omegaY, 4);
    expect(current.angular.z).toBeCloseTo(0, 4);

    // Now test negative Z spin with a fresh tracker.
    tracker.reset();
    const omegaZ = -4.5;
    for (let i = 0; i < 4; i += 1) {
      const t = i * dt;
      currentQuat.setFromAxisAngle(new THREE.Vector3(0, 0, 1), omegaZ * t);
      tracker.push(pos, currentQuat, t);
    }

    const zCurrent = tracker.current();
    expect(zCurrent.angular.x).toBeCloseTo(0, 4);
    expect(zCurrent.angular.y).toBeCloseTo(0, 4);
    expect(zCurrent.angular.z).toBeCloseTo(omegaZ, 4);

    const zRelease = tracker.releaseVelocity();
    expect(zRelease.angular.z).toBeCloseTo(omegaZ, 4);
  });

  it('rejects duplicate, non-monotonic, non-finite, and teleport-spike samples', () => {
    const tracker = createVelocityTracker({ windowSize: 6 });
    const q = new THREE.Quaternion();

    tracker.push(new THREE.Vector3(0, 0, 0), q, 1.0);
    tracker.push(new THREE.Vector3(0.08, 0, 0), q, 1.01); // 8 m/s
    tracker.push(new THREE.Vector3(0.16, 0, 0), q, 1.02); // 8 m/s

    // Duplicate & near-duplicate timestamps (dt <= 1e-5) must be ignored.
    tracker.push(new THREE.Vector3(99, 0, 0), q, 1.02);
    tracker.push(new THREE.Vector3(99, 0, 0), q, 1.02 + 5e-6);
    expect(tracker.current().speed).toBeCloseTo(8, 5);

    // Non-monotonic timestamp must be ignored cleanly.
    tracker.push(new THREE.Vector3(5, 0, 0), q, 1.015);
    expect(tracker.current().speed).toBeCloseTo(8, 5);

    // Non-finite input must be ignored cleanly.
    tracker.push(new THREE.Vector3(Number.NaN, 0, 0), q, 1.03);
    tracker.push(new THREE.Vector3(0.24, 0, 0), q, Number.POSITIVE_INFINITY);
    expect(tracker.current().speed).toBeCloseTo(8, 5);

    // Teleport spike (> 25 m/s) must not contribute to velocity.
    tracker.push(new THREE.Vector3(5.0, 0, 0), q, 1.03); // 484 m/s spike!
    expect(tracker.current().speed).toBeCloseTo(8, 5);
    expect(tracker.releaseVelocity().speed).toBeCloseTo(8, 5);

    // Recovers cleanly once valid motion resumes from the new pose.
    tracker.push(new THREE.Vector3(5.05, 0, 0), q, 1.04); // 5 m/s
    expect(tracker.current().speed).toBeCloseTo(5, 5);

    // A pure teleport jump with no valid predecessor yields zero velocity.
    const fresh = createVelocityTracker();
    fresh.push(new THREE.Vector3(0, 0, 0), q, 0.0);
    fresh.push(new THREE.Vector3(3.0, 0, 0), q, 0.01); // 300 m/s spike
    expect(fresh.current().speed).toBe(0);
    expect(fresh.releaseVelocity().speed).toBe(0);
  });

  it('expires stale samples past maxSampleAgeSeconds and clears state on reset()', () => {
    const tracker = createVelocityTracker({
      windowSize: 8,
      maxSampleAgeSeconds: 0.14,
      dropRecentFramesOnRelease: 1,
    });
    const q = new THREE.Quaternion();

    tracker.push(new THREE.Vector3(0, 0, 0), q, 0.0);
    tracker.push(new THREE.Vector3(0.1, 0, 0), q, 0.01); // 10 m/s
    tracker.push(new THREE.Vector3(0.2, 0, 0), q, 0.02); // 10 m/s
    expect(tracker.current().speed).toBeCloseTo(10, 5);

    // Push a spike after the age window has elapsed; old valid samples are now > 0.14 s old.
    tracker.push(new THREE.Vector3(10.0, 0, 0), q, 0.25);
    expect(tracker.current().speed).toBe(0);
    expect(tracker.releaseVelocity().speed).toBe(0);

    // Reset clears everything cleanly and accepts fresh throws.
    tracker.reset();
    expect(tracker.current().speed).toBe(0);
    tracker.push(new THREE.Vector3(0, 0, 0), q, 2.0);
    tracker.push(new THREE.Vector3(0, 0.05, 0), q, 2.01);
    expect(tracker.current().linear.y).toBeCloseTo(5, 5);
    expect(tracker.current().speed).toBeCloseTo(5, 5);

    tracker.reset();
    expect(tracker.current().speed).toBe(0);
    expect(tracker.releaseVelocity().speed).toBe(0);
  });

  it('performs zero heap allocations across 1,000 push/current/releaseVelocity calls and copies inputs', () => {
    const tracker = createVelocityTracker({ windowSize: 8 });
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const axis = new THREE.Vector3(0, 1, 0);
    const callerTarget = makeSample();
    const callerLinearRef = callerTarget.linear;
    const callerAngularRef = callerTarget.angular;

    const firstDefaultCurrent = tracker.current();
    const firstDefaultCurrentLinear = firstDefaultCurrent.linear;
    const firstDefaultCurrentAngular = firstDefaultCurrent.angular;
    const firstDefaultRelease = tracker.releaseVelocity();
    const firstDefaultReleaseLinear = firstDefaultRelease.linear;
    const firstDefaultReleaseAngular = firstDefaultRelease.angular;

    const vecCloneSpy = vi.spyOn(THREE.Vector3.prototype, 'clone');
    const quatCloneSpy = vi.spyOn(THREE.Quaternion.prototype, 'clone');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');

    try {
      for (let i = 0; i < 1000; i += 1) {
        const t = i * 0.011;
        pos.set(t * 2, Math.sin(t), -t * 3);
        quat.setFromAxisAngle(axis, t * 1.5);
        tracker.push(pos, quat, t);

        // Mutating caller-owned vectors after push must not corrupt stored samples.
        pos.set(999, 999, 999);
        quat.set(0, 0, 0, 1);

        const cur = tracker.current();
        expect(cur).toBe(firstDefaultCurrent);
        expect(cur.linear).toBe(firstDefaultCurrentLinear);
        expect(cur.angular).toBe(firstDefaultCurrentAngular);

        const rel = tracker.releaseVelocity();
        expect(rel).toBe(firstDefaultRelease);
        expect(rel.linear).toBe(firstDefaultReleaseLinear);
        expect(rel.angular).toBe(firstDefaultReleaseAngular);

        const curTargeted = tracker.current(callerTarget);
        expect(curTargeted).toBe(callerTarget);
        expect(curTargeted.linear).toBe(callerLinearRef);
        expect(curTargeted.angular).toBe(callerAngularRef);

        const relTargeted = tracker.releaseVelocity(callerTarget);
        expect(relTargeted).toBe(callerTarget);
        expect(relTargeted.linear).toBe(callerLinearRef);
        expect(relTargeted.angular).toBe(callerAngularRef);
      }

      expect(vecCloneSpy).not.toHaveBeenCalled();
      expect(quatCloneSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(filterSpy).not.toHaveBeenCalled();
      expect(tracker.current().speed).toBeGreaterThan(3);
      expect(tracker.releaseVelocity().speed).toBeGreaterThan(3);
    } finally {
      vecCloneSpy.mockRestore();
      quatCloneSpy.mockRestore();
      sliceSpy.mockRestore();
      mapSpy.mockRestore();
      filterSpy.mockRestore();
    }
  });
});
