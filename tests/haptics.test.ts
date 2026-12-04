import { createHaptics, HAPTIC_PRESETS } from '@par/xr-workspace';
import { describe, expect, it, vi } from 'vitest';

const source = (gamepad: unknown) => ({ gamepad }) as unknown as XRInputSource;

describe('haptics', () => {
  it('pulses the first haptic actuator with a clamped intensity', () => {
    const pulse = vi.fn(async () => true);
    const haptics = createHaptics();
    expect(haptics.pulse(source({ hapticActuators: [{ pulse }] }), 1.7, 30)).toBe(true);
    expect(pulse).toHaveBeenLastCalledWith(1, 30);
    haptics.pulse(source({ hapticActuators: [{ pulse }] }), -1, 30);
    expect(pulse).toHaveBeenLastCalledWith(0, 30);
  });

  it('falls back to the vibration actuator and accepts a bare gamepad', () => {
    const playEffect = vi.fn(async () => 'complete');
    const pad = { vibrationActuator: { playEffect } } as unknown as Gamepad;
    expect(createHaptics().pulse(pad, 0.4, 20)).toBe(true);
    expect(playEffect).toHaveBeenCalledWith('dual-rumble', {
      duration: 20,
      strongMagnitude: 0.4,
      weakMagnitude: 0.4,
    });
  });

  it('reports false without a usable actuator and never throws', async () => {
    const haptics = createHaptics();
    expect(haptics.pulse(null, 1, 10)).toBe(false);
    expect(haptics.pulse(undefined, 1, 10)).toBe(false);
    expect(haptics.pulse(source(null), 1, 10)).toBe(false);
    expect(haptics.pulse(source({}), 1, 10)).toBe(false);
    const throwing = {
      hapticActuators: [
        {
          pulse: () => {
            throw new Error('busy');
          },
        },
      ],
    };
    expect(haptics.pulse(source(throwing), 1, 10)).toBe(false);
    const rejecting = vi.fn(() => Promise.reject(new Error('no')));
    expect(haptics.pulse(source({ hapticActuators: [{ pulse: rejecting }] }), 1, 10)).toBe(true);
    await Promise.resolve();
  });

  it('rate-limits each target by minIntervalMs', () => {
    let time = 0;
    const haptics = createHaptics({ minIntervalMs: 40, now: () => time });
    const left = vi.fn();
    const right = vi.fn();
    const a = source({ hapticActuators: [{ pulse: left }] });
    const b = source({ hapticActuators: [{ pulse: right }] });
    expect(haptics.pulse(a, 1, 10)).toBe(true);
    expect(haptics.pulse(b, 1, 10)).toBe(true);
    time = 20;
    expect(haptics.pulse(a, 1, 10)).toBe(false);
    time = 41;
    expect(haptics.pulse(a, 1, 10)).toBe(true);
    expect(left).toHaveBeenCalledTimes(2);
    expect(right).toHaveBeenCalledTimes(1);
  });

  it('pulses every source and counts the ones that accepted', () => {
    const pulse = vi.fn();
    const count = createHaptics().pulseAll(
      [
        source({ hapticActuators: [{ pulse }] }),
        source(null),
        source({ hapticActuators: [{ pulse }] }),
      ],
      0.5,
      20,
    );
    expect(count).toBe(2);
    expect(pulse).toHaveBeenCalledTimes(2);
  });

  it('plays presets', () => {
    const pulse = vi.fn();
    expect(createHaptics().preset(source({ hapticActuators: [{ pulse }] }), 'error')).toBe(true);
    expect(pulse).toHaveBeenCalledWith(...HAPTIC_PRESETS.error);
  });
});
