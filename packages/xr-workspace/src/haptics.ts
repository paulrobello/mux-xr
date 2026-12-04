/** An XR input source, or a bare gamepad, whose controller can pulse. */
export type HapticTarget = XRInputSource | Gamepad;

export type HapticPreset = 'tick' | 'press' | 'confirm' | 'error' | 'hit';

/** Intensity (0 to 1) and length in milliseconds of each preset. */
export const HAPTIC_PRESETS: Readonly<Record<HapticPreset, readonly [number, number]>> = {
  tick: [0.15, 8],
  press: [0.3, 15],
  confirm: [0.6, 40],
  error: [0.8, 60],
  hit: [1, 90],
};

export interface HapticsOptions {
  /** A target pulsed more recently than this is skipped. Defaults to 0. */
  minIntervalMs?: number;
  /** For tests. Defaults to `performance.now`. */
  now?: () => number;
}

export interface Haptics {
  /** Pulses one controller; true when an actuator accepted the request. Never throws. */
  pulse(target: HapticTarget | null | undefined, intensity: number, durationMs: number): boolean;
  /** Pulses every controller in `targets`; returns how many accepted. */
  pulseAll(targets: Iterable<HapticTarget>, intensity: number, durationMs: number): number;
  preset(target: HapticTarget | null | undefined, kind: HapticPreset): boolean;
}

interface HapticGamepad {
  hapticActuators?: ArrayLike<{ pulse?(value: number, duration: number): unknown }>;
  vibrationActuator?: {
    playEffect?(type: string, params: Record<string, number>): unknown;
  } | null;
}

function quietly(result: unknown): void {
  if (result && typeof (result as Promise<unknown>).catch === 'function')
    (result as Promise<unknown>).catch(() => undefined);
}

function gamepadOf(target: HapticTarget): HapticGamepad | null | undefined {
  return 'gamepad' in target ? target.gamepad : (target as HapticGamepad);
}

function fire(pad: HapticGamepad, intensity: number, durationMs: number): boolean {
  try {
    const actuator = pad.hapticActuators?.[0];
    if (typeof actuator?.pulse === 'function') {
      quietly(actuator.pulse(intensity, durationMs));
      return true;
    }
    const vibration = pad.vibrationActuator;
    if (typeof vibration?.playEffect === 'function') {
      quietly(
        vibration.playEffect('dual-rumble', {
          duration: durationMs,
          strongMagnitude: intensity,
          weakMagnitude: intensity,
        }),
      );
      return true;
    }
  } catch {}
  return false;
}

/**
 * Best-effort controller haptics: the first `hapticActuators` entry, else the Gamepad
 * `vibrationActuator`. Intensity is clamped to 0..1, failures are swallowed and each target is
 * rate-limited by `minIntervalMs`.
 */
export function createHaptics(options: HapticsOptions = {}): Haptics {
  const minInterval = Math.max(0, options.minIntervalMs ?? 0);
  const now = options.now ?? (() => performance.now());
  const last = new WeakMap<object, number>();
  const haptics: Haptics = {
    pulse(target, intensity, durationMs) {
      if (!target) return false;
      const pad = gamepadOf(target);
      if (!pad || !(durationMs > 0)) return false;
      const time = minInterval > 0 ? now() : 0;
      if (minInterval > 0) {
        const previous = last.get(target);
        if (previous !== undefined && time - previous < minInterval) return false;
      }
      const value = Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 0;
      if (!fire(pad, value, durationMs)) return false;
      if (minInterval > 0) last.set(target, time);
      return true;
    },
    pulseAll(targets, intensity, durationMs) {
      let pulsed = 0;
      for (const target of targets) if (haptics.pulse(target, intensity, durationMs)) pulsed++;
      return pulsed;
    },
    preset(target, kind) {
      const [intensity, durationMs] = HAPTIC_PRESETS[kind];
      return haptics.pulse(target, intensity, durationMs);
    },
  };
  return haptics;
}
