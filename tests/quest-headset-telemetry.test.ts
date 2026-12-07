import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  formatTelemetry,
  formatTelemetrySummary,
  type HeadsetSample,
  type HeadsetTelemetry,
  parseTelemetry,
  summarizeTelemetry,
  telemetryRates,
} from '../scripts/lib/quest-headset-telemetry';

const dump = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'quest3-telemetry.txt'),
  'utf8',
);

const counters = (busy: number, idle: number, browserTicks: number): HeadsetSample => ({
  ...parseTelemetry(dump),
  cpuTicks: { busy, idle },
  browserTicks,
});

describe('parseTelemetry', () => {
  it('reads the battery, the thermal status and the hottest sensor of a Quest 3 dump', () => {
    const sample = parseTelemetry(dump);
    expect(sample.battery).toEqual({
      level: 100,
      temperatureC: 26,
      acPowered: true,
      usbPowered: false,
    });
    expect(sample.thermalStatus).toBe(0);
    expect(sample.sensors).toHaveLength(53);
    expect(sample.hottest).toEqual({ name: 'cpu-0-1-1', celsius: 30.310001, status: 0 });
  });

  it('groups the skin, SoC, GPU and CPU sensors by their Quest 3 names', () => {
    const sample = parseTelemetry(dump);
    expect(sample).toMatchObject({
      skinC: 27.336,
      socC: 29.778002,
      gpuC: 30.29,
      cpuC: 30.310001,
    });
  });

  it('prefers a throttling sensor over a hotter one', () => {
    const throttled = dump
      .replace('Thermal Status: 0', 'Thermal Status: 2')
      .replace(
        'mValue=30.014002, mType=1, mName=gpuss-0, mStatus=0',
        'mValue=44.5, mType=1, mName=gpuss-0, mStatus=3',
      );
    const sample = parseTelemetry(throttled);
    expect(sample.thermalStatus).toBe(2);
    expect(sample.hottest).toEqual({ name: 'gpuss-0', celsius: 44.5, status: 3 });
    expect(sample.gpuC).toBe(44.5);
  });

  it('reports no GPU load while the GPU is suspended, with its clock and cap', () => {
    const sample = parseTelemetry(dump);
    expect(sample).toMatchObject({
      gpuBusyPercent: null,
      gpuClockMHz: 492,
      gpuMaxMHz: 690,
    });
  });

  it('derives GPU load from the busy and the powered time', () => {
    expect(
      parseTelemetry(dump.replace('      0       0', ' 41859 1034379')).gpuBusyPercent,
    ).toBeCloseTo(4.047, 3);
  });

  it('lists every core with its online state, clock and cap', () => {
    const sample = parseTelemetry(dump);
    expect(sample.cores).toHaveLength(8);
    expect(sample.cores[0]).toEqual({ online: true, mhz: 691.2, maxMHz: 2054.4 });
    expect(sample.cores[5]).toEqual({ online: true, mhz: 1651.2, maxMHz: 2361.6 });
    expect(sample.cores[6]).toEqual({ online: false, mhz: null, maxMHz: null });
    expect(sample.cpuTicks).toEqual({ busy: 11964026, idle: 244586105 });
  });

  it('sums the browser processes and reads free memory', () => {
    const sample = parseTelemetry(dump);
    expect(sample.browserTicks).toBe(820507);
    expect(sample.browserRssMB).toBeCloseTo(918472 / 1024, 5);
    expect(sample.availableMB).toBeCloseTo(3381744 / 1024, 5);
  });

  it('answers null for every value a dump does not carry', () => {
    const sample = parseTelemetry('@end\n');
    expect(sample).toMatchObject({
      thermalStatus: null,
      hottest: null,
      skinC: null,
      gpuBusyPercent: null,
      gpuClockMHz: null,
      gpuMaxMHz: null,
      cpuTicks: null,
      browserTicks: null,
      browserRssMB: null,
      availableMB: null,
    });
    expect(sample.sensors).toEqual([]);
    expect(sample.cores).toEqual([]);
    expect(sample.battery).toEqual({
      level: null,
      temperatureC: null,
      acPowered: null,
      usbPowered: null,
    });
  });
});

describe('telemetryRates', () => {
  it('turns counter differences into CPU percentages', () => {
    const telemetry = telemetryRates(counters(1000, 3000, 500), counters(1100, 3900, 900), 10);
    expect(telemetry.cpuBusyPercent).toBe(10);
    expect(telemetry.browserCpuPercent).toBe(40);
  });

  it('has no rates for the first sample or without counters', () => {
    expect(telemetryRates(null, counters(1, 1, 1), 10)).toMatchObject({
      cpuBusyPercent: null,
      browserCpuPercent: null,
    });
    const bare = parseTelemetry('@end\n');
    expect(telemetryRates(bare, bare, 10)).toMatchObject({
      cpuBusyPercent: null,
      browserCpuPercent: null,
    });
  });
});

describe('summarizeTelemetry', () => {
  it('ranges each series over the samples that carry it', () => {
    const low = telemetryRates(null, { ...parseTelemetry(dump), skinC: 31 }, 10);
    const high = telemetryRates(
      low,
      { ...parseTelemetry(dump), skinC: 33, thermalStatus: 2, gpuBusyPercent: 50 },
      10,
    );
    expect(summarizeTelemetry([low, high])).toMatchObject({
      samples: 2,
      thermalStatusMax: 2,
      skinC: { min: 31, mean: 32, max: 33 },
      gpuBusyPercent: { min: 50, mean: 50, max: 50 },
      gpuClockMHz: { min: 492, mean: 492, max: 492 },
      gpuMaxMHz: { min: 690, mean: 690, max: 690 },
    });
  });

  it('answers null ranges without samples', () => {
    expect(summarizeTelemetry([])).toMatchObject({
      samples: 0,
      thermalStatusMax: null,
      skinC: null,
    });
  });
});

describe('telemetry lines', () => {
  it('prints one record, with a dash for each value the headset gave none for', () => {
    expect(formatTelemetry(telemetryRates(null, parseTelemetry(dump), 10))).toBe(
      'skin 27.3 soc 29.8 gpu 30.3 cpu 30.3 C  thermal 0  gpu busy - at 492/690 MHz  cpu - browser -  free 3302 MB  battery 100% 26.0 C',
    );
  });

  it('prints a pane count as ranges, and one value for a series that never moved', () => {
    const base = telemetryRates(null, parseTelemetry(dump), 10);
    const low: HeadsetTelemetry = {
      ...base,
      skinC: 31,
      gpuBusyPercent: 50,
      cpuBusyPercent: 10,
      browserCpuPercent: 20,
    };
    const high: HeadsetTelemetry = {
      ...base,
      skinC: 33,
      gpuBusyPercent: 90,
      cpuBusyPercent: 30,
      browserCpuPercent: 60,
      battery: { ...base.battery, temperatureC: 34 },
    };
    expect(formatTelemetrySummary(summarizeTelemetry([low, high]))).toBe(
      'skin 31.0-33.0 soc 29.8 gpu 30.3 cpu 30.3 C  thermal<=0  gpu busy 50-90% cap 690 MHz  cpu 10-30% browser 20-60%  free>=3302 MB  battery 26.0-34.0 C  (reads 2)',
    );
  });

  it('prints dashes when no read produced a value', () => {
    expect(
      formatTelemetrySummary(
        summarizeTelemetry([telemetryRates(null, parseTelemetry('@end\n'), 10)]),
      ),
    ).toBe(
      'skin - soc - gpu - cpu - C  thermal<=-  gpu busy - cap - MHz  cpu - browser -  free>=- MB  battery - C  (reads 1)',
    );
  });
});
