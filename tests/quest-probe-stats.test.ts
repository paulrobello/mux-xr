import { describe, expect, it } from 'vitest';
import {
  LONG_FRAME_MS,
  parseBattery,
  percentile,
  summarizeIntervals,
} from '../scripts/lib/quest-probe-stats';

const steady = (fps: number, seconds: number) =>
  Array.from({ length: seconds }, () => ({
    frames: fps,
    intervals: Array.from({ length: fps - 1 }, () => 1000 / fps),
  }));

const QUEST_BATTERY_DUMP = `Current Battery Service state:
  AC powered: true
  USB powered: false
  Wireless powered: false
  Dock powered: false
  Max charging current: 3000000
  status: 5
  health: 2
  present: true
  level: 100
  scale: 100
  voltage: 4307
  temperature: 320
  technology: Li-ion
`;

describe('percentile', () => {
  it('uses the nearest rank and answers 0 without values', () => {
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([30, 10, 20], 0.5)).toBe(20);
    expect(percentile([1, 2, 3, 4], 0.95)).toBe(4);
    expect(percentile([1, 2, 3, 4], 0.99)).toBe(4);
  });
});

describe('summarizeIntervals', () => {
  it('reports no frames and zero rates for an empty slice', () => {
    expect(summarizeIntervals([])).toMatchObject({
      seconds: 0,
      frames: 0,
      fpsMean: 0,
      fpsMin: 0,
      intervalP50: 0,
      intervalMax: 0,
      longFrames: 0,
      longFramesPerSecond: 0,
    });
  });

  it('pools the intervals of every second and keeps the worst second', () => {
    expect(
      summarizeIntervals([
        { frames: 3, intervals: [10, 12] },
        { frames: 2, intervals: [40] },
      ]),
    ).toMatchObject({
      seconds: 2,
      frames: 5,
      fpsMean: 2.5,
      fpsMin: 2,
      intervalP50: 12,
      intervalP95: 40,
      intervalMax: 40,
      longFrames: 1,
      longFramesPerSecond: 0.5,
    });
  });

  it('reads the display rate of a steady run from the median interval', () => {
    const stats = summarizeIntervals(steady(72, 60));
    expect(stats.intervalP50).toBeCloseTo(1000 / 72, 6);
    expect(stats.fpsMean).toBeCloseTo(72, 6);
    expect(stats.longFrames).toBe(0);
  });

  it('counts a gap only when it is longer than the long-frame line', () => {
    const stats = summarizeIntervals([
      { frames: 3, intervals: [LONG_FRAME_MS, LONG_FRAME_MS + 0.1] },
    ]);
    expect(stats.longFrames).toBe(1);
    expect(stats.longFramesPerSecond).toBe(1);
  });
});

describe('parseBattery', () => {
  it('reads the headset battery dump', () => {
    expect(parseBattery(QUEST_BATTERY_DUMP)).toEqual({
      level: 100,
      temperatureC: 32,
      acPowered: true,
      usbPowered: false,
    });
  });

  it('answers null for every field it cannot find', () => {
    expect(parseBattery('')).toEqual({
      level: null,
      temperatureC: null,
      acPowered: null,
      usbPowered: null,
    });
  });
});
