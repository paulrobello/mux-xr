/** Frame-interval statistics for the headset frame probe in `scripts/quest-frame-probe.ts`. */

/** Display gaps longer than this are long frames, the same line `classify-capacity-trace.ts` draws. */
export const LONG_FRAME_MS = 30;

/** The percentile at the nearest rank. 0 without values. */
export function percentile(values: readonly number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/** One sampled second: the frames it presented and the intervals between them, in milliseconds. */
export interface ProbeIntervalSecond {
  frames: number;
  intervals: readonly number[];
  /** True when something besides the scene cost the headset CPU during this second. */
  disturbed?: boolean;
}

export interface IntervalStats {
  seconds: number;
  frames: number;
  /** Frames a second over the slice, and the fewest any second presented. */
  fpsMean: number;
  fpsMin: number;
  intervalP50: number;
  intervalP95: number;
  intervalP99: number;
  intervalMax: number;
  /** Intervals longer than LONG_FRAME_MS, and how many a second. */
  longFrames: number;
  longFramesPerSecond: number;
}

/** Pools the seconds of one slice, such as every second with the same number of panes open. */
export function summarizeIntervals(seconds: readonly ProbeIntervalSecond[]): IntervalStats {
  const intervals = seconds.flatMap((second) => second.intervals);
  const frames = seconds.reduce((total, second) => total + second.frames, 0);
  const longFrames = intervals.filter((value) => value > LONG_FRAME_MS).length;
  const count = seconds.length;
  return {
    seconds: count,
    frames,
    fpsMean: count ? frames / count : 0,
    fpsMin: count ? Math.min(...seconds.map((second) => second.frames)) : 0,
    intervalP50: percentile(intervals, 0.5),
    intervalP95: percentile(intervals, 0.95),
    intervalP99: percentile(intervals, 0.99),
    intervalMax: percentile(intervals, 1),
    longFrames,
    longFramesPerSecond: count ? longFrames / count : 0,
  };
}

export interface BatteryReading {
  /** 0 to 100. */
  level: number | null;
  temperatureC: number | null;
  acPowered: boolean | null;
  usbPowered: boolean | null;
}

/** Reads `adb shell dumpsys battery`. Every field it cannot find is null. */
export function parseBattery(dump: string): BatteryReading {
  const field = (name: string): string | null =>
    new RegExp(`^\\s*${name}: (\\S+)`, 'm').exec(dump)?.[1] ?? null;
  const flag = (name: string): boolean | null => {
    const value = field(name);
    return value === 'true' ? true : value === 'false' ? false : null;
  };
  const number = (name: string): number | null => {
    const value = field(name);
    return value !== null && Number.isFinite(Number(value)) ? Number(value) : null;
  };
  const temperature = number('temperature');
  return {
    level: number('level'),
    // The dump gives tenths of a degree Celsius.
    temperatureC: temperature === null ? null : temperature / 10,
    acPowered: flag('AC powered'),
    usbPowered: flag('USB powered'),
  };
}
