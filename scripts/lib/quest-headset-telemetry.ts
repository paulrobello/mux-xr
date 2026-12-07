/** The headset's own state for the frame probe: what one `adb shell` reads, and how to read it. */
import { type BatteryReading, parseBattery } from './quest-probe-stats';

/**
 * Runs on the headset as one `adb shell`. A line that starts with `@` opens a section. The paths
 * are the Quest 3's (Adreno 740 through KGSL, Snapdragon XR2 Gen 2 cpufreq); on another headset a
 * missing path only makes its value null.
 */
export const TELEMETRY_SCRIPT = [
  'echo @battery',
  'dumpsys battery',
  'echo @thermal',
  'dumpsys thermalservice',
  'echo @gpu',
  'cat /sys/class/kgsl/kgsl-3d0/gpubusy',
  'cat /sys/class/kgsl/kgsl-3d0/gpuclk',
  'cat /sys/devices/platform/soc/3d00000.qcom,kgsl-3d0/devfreq/3d00000.qcom,kgsl-3d0/max_freq',
  'echo @cpu',
  'head -1 /proc/stat',
  'for c in 0 1 2 3 4 5 6 7; do echo "$(cat /sys/devices/system/cpu/cpu$c/online 2>/dev/null) $(cat /sys/devices/system/cpu/cpu$c/cpufreq/scaling_cur_freq 2>/dev/null) $(cat /sys/devices/system/cpu/cpu$c/cpufreq/scaling_max_freq 2>/dev/null)"; done',
  'echo @mem',
  'grep -E "MemTotal|MemAvailable" /proc/meminfo',
  'echo @proc',
  'for p in $(ps -A -o PID,NAME | grep com.oculus.browser | cut -d" " -f1); do echo "$p $(cut -d" " -f14,15 /proc/$p/stat) $(grep VmRSS /proc/$p/status)"; done',
  'echo @end',
].join('; ');

export interface ThermalSensor {
  name: string;
  celsius: number;
  /** The sensor's throttling status. 0 is below every threshold. */
  status: number;
}

export interface HeadsetSample {
  battery: BatteryReading;
  /** Android's thermal status for the whole device: 0 is none, 6 is shutdown. */
  thermalStatus: number | null;
  sensors: ThermalSensor[];
  /** The sensor that throttles first: by status, then by temperature. */
  hottest: ThermalSensor | null;
  /** Degrees Celsius of the Quest 3 sensor groups; null where the headset has no such sensor. */
  skinC: number | null;
  socC: number | null;
  gpuC: number | null;
  cpuC: number | null;
  /** Busy over powered time before the read. Null while the GPU is suspended. */
  gpuBusyPercent: number | null;
  gpuClockMHz: number | null;
  /** The clock the thermal state allows. It drops below the hardware maximum under throttling. */
  gpuMaxMHz: number | null;
  /** CPU ticks since boot, at 100 ticks a second. */
  cpuTicks: { busy: number; idle: number } | null;
  cores: Array<{ online: boolean; mhz: number | null; maxMHz: number | null }>;
  availableMB: number | null;
  /** CPU ticks since boot of every Quest Browser process, and their resident memory. */
  browserTicks: number | null;
  browserRssMB: number | null;
}

export type HeadsetTelemetry = HeadsetSample & {
  /** Device CPU time that was busy since the previous sample. */
  cpuBusyPercent: number | null;
  /** Browser CPU time since the previous sample, in percent of one core. */
  browserCpuPercent: number | null;
};

function sections(raw: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current = '';
  for (const line of raw.split('\n')) {
    if (line.startsWith('@')) current = line.slice(1).trim();
    else if (current) {
      const lines = found.get(current) ?? [];
      lines.push(line);
      found.set(current, lines);
    }
  }
  return found;
}

const first = (...lines: Array<string | undefined>): string =>
  lines.find((line) => line !== undefined && line.trim() !== '')?.trim() ?? '';

const scaled = (text: string, scale: number): number | null => {
  const value = text === '' ? Number.NaN : Number(text);
  return Number.isFinite(value) ? value / scale : null;
};

export interface ThermalSnapshot {
  thermalStatus: number | null;
  sensors: ThermalSensor[];
}

const TEMPERATURE =
  /Temperature[{]mValue=(-?[0-9.]+), mType=[0-9]+, mName=([^,}]+), mStatus=([0-9]+)[}]/;

/**
 * Reads the temperatures the thermal HAL reports for this dump. The service also prints a cached
 * list that it only refreshes while the headset is awake, and that held 40 C sensors beside a
 * 26 C battery on a sleeping headset.
 */
export function parseThermalService(dump: string): ThermalSnapshot {
  const status = /^Thermal Status:[ \t]*([0-9]+)/m.exec(dump);
  const lines = dump.split('\n');
  const start = lines.indexOf('Current temperatures from HAL:');
  const sensors: ThermalSensor[] = [];
  for (const line of start < 0 ? [] : lines.slice(start + 1)) {
    if (!/^[ \t]/.test(line)) break;
    const match = TEMPERATURE.exec(line);
    if (match)
      sensors.push({ name: match[2], celsius: Number(match[1]), status: Number(match[3]) });
  }
  return { thermalStatus: status ? Number(status[1]) : null, sensors };
}

const groupMax = (sensors: ThermalSensor[], test: (name: string) => boolean): number | null => {
  const group = sensors.filter((sensor) => test(sensor.name));
  return group.length ? Math.max(...group.map((sensor) => sensor.celsius)) : null;
};

export function parseTelemetry(raw: string): HeadsetSample {
  const found = sections(raw);
  const { thermalStatus, sensors } = parseThermalService((found.get('thermal') ?? []).join('\n'));
  const hottest = sensors.reduce<ThermalSensor | null>(
    (lead, sensor) =>
      lead &&
      (lead.status > sensor.status ||
        (lead.status === sensor.status && lead.celsius >= sensor.celsius))
        ? lead
        : sensor,
    null,
  );
  const gpu = found.get('gpu')?.filter((line) => line.trim() !== '') ?? [];
  const gpuBusy = /^[ \t]*([0-9]+)[ \t]+([0-9]+)[ \t]*$/.exec(gpu[0] ?? '');
  const powered = gpuBusy ? Number(gpuBusy[2]) : 0;
  const cpuLines = found.get('cpu') ?? [];
  const total = /^cpu[ \t]+([0-9 \t]+)$/.exec(cpuLines[0] ?? '');
  const fields = total
    ? total[1]
        .trim()
        .split(/[ \t]+/)
        .map(Number)
    : [];
  const memory = (found.get('mem') ?? []).join('\n');
  let browserTicks = 0;
  let browserKb = 0;
  let browserSeen = false;
  for (const line of found.get('proc') ?? []) {
    const process = /^([0-9]+)[ \t]+([0-9]+)[ \t]+([0-9]+)[ \t]+VmRSS:[ \t]+([0-9]+)/.exec(line);
    if (!process) continue;
    browserSeen = true;
    browserTicks += Number(process[2]) + Number(process[3]);
    browserKb += Number(process[4]);
  }
  const hasCpu = fields.length >= 5;
  return {
    battery: parseBattery((found.get('battery') ?? []).join('\n')),
    thermalStatus,
    sensors,
    hottest,
    skinC: groupMax(sensors, (name) => name === 'surf-virt-usr'),
    socC: groupMax(sensors, (name) => name === 'soc-usr'),
    gpuC: groupMax(sensors, (name) => name.startsWith('gpuss-')),
    cpuC: groupMax(sensors, (name) => name.startsWith('cpu-') || name.startsWith('cpuss-')),
    gpuBusyPercent: gpuBusy && powered > 0 ? (Number(gpuBusy[1]) / powered) * 100 : null,
    gpuClockMHz: scaled(first(gpu[1]), 1e6),
    gpuMaxMHz: scaled(first(gpu[2]), 1e6),
    cpuTicks: hasCpu
      ? {
          busy: fields[0] + fields[1] + fields[2] + fields[5] + fields[6] + (fields[7] ?? 0),
          idle: fields[3] + fields[4],
        }
      : null,
    cores: cpuLines.slice(1).map((line) => {
      const core = /^([0-9]*)[ \t]+([0-9]*)[ \t]*([0-9]*)$/.exec(line.trimEnd());
      return {
        online: core?.[1] === '1',
        mhz: core ? scaled(core[2], 1000) : null,
        maxMHz: core ? scaled(core[3], 1000) : null,
      };
    }),
    availableMB: scaled(/MemAvailable:[ \t]+([0-9]+)/.exec(memory)?.[1] ?? '', 1024),
    browserTicks: browserSeen ? browserTicks : null,
    browserRssMB: browserSeen ? browserKb / 1024 : null,
  };
}

/** Adds the rates between two samples. The first sample of a run has none. */
export function telemetryRates(
  previous: HeadsetSample | null,
  current: HeadsetSample,
  seconds: number | null,
): HeadsetTelemetry {
  const before = previous?.cpuTicks ?? null;
  const after = current.cpuTicks;
  const busy = before && after ? after.busy - before.busy : null;
  const idle = before && after ? after.idle - before.idle : null;
  const browserBefore = previous?.browserTicks ?? null;
  const browserCpuPercent =
    browserBefore !== null && current.browserTicks !== null && seconds !== null && seconds > 0
      ? ((current.browserTicks - browserBefore) / (100 * seconds)) * 100
      : null;
  return {
    ...current,
    cpuBusyPercent:
      busy !== null && idle !== null && busy + idle > 0 ? (busy / (busy + idle)) * 100 : null,
    browserCpuPercent,
  };
}

export interface NumberRange {
  min: number;
  mean: number;
  max: number;
}

export interface TelemetrySummary {
  samples: number;
  thermalStatusMax: number | null;
  skinC: NumberRange | null;
  socC: NumberRange | null;
  gpuC: NumberRange | null;
  cpuC: NumberRange | null;
  gpuBusyPercent: NumberRange | null;
  gpuClockMHz: NumberRange | null;
  gpuMaxMHz: NumberRange | null;
  cpuBusyPercent: NumberRange | null;
  browserCpuPercent: NumberRange | null;
  availableMB: NumberRange | null;
  batteryC: NumberRange | null;
}

const range = (values: Array<number | null>): NumberRange | null => {
  const present = values.filter((value): value is number => value !== null);
  if (!present.length) return null;
  return {
    min: Math.min(...present),
    mean: present.reduce((sum, value) => sum + value, 0) / present.length,
    max: Math.max(...present),
  };
};

export function summarizeTelemetry(samples: readonly HeadsetTelemetry[]): TelemetrySummary {
  const column = (pick: (sample: HeadsetTelemetry) => number | null): NumberRange | null =>
    range(samples.map(pick));
  return {
    samples: samples.length,
    thermalStatusMax: range(samples.map((sample) => sample.thermalStatus))?.max ?? null,
    skinC: column((sample) => sample.skinC),
    socC: column((sample) => sample.socC),
    gpuC: column((sample) => sample.gpuC),
    cpuC: column((sample) => sample.cpuC),
    gpuBusyPercent: column((sample) => sample.gpuBusyPercent),
    gpuClockMHz: column((sample) => sample.gpuClockMHz),
    gpuMaxMHz: column((sample) => sample.gpuMaxMHz),
    cpuBusyPercent: column((sample) => sample.cpuBusyPercent),
    browserCpuPercent: column((sample) => sample.browserCpuPercent),
    availableMB: column((sample) => sample.availableMB),
    batteryC: column((sample) => sample.battery.temperatureC),
  };
}

const show = (value: number | null, digits = 0): string =>
  value === null ? '-' : value.toFixed(digits);

const span = (range: NumberRange | null, digits = 0): string =>
  range === null
    ? '-'
    : range.min === range.max
      ? show(range.min, digits)
      : `${show(range.min, digits)}-${show(range.max, digits)}`;

const percent = (value: number | null): string => (value === null ? '-' : `${value}%`);

const percentSpan = (range: NumberRange | null): string =>
  range === null ? '-' : `${span(range)}%`;

/** One line of headset state for a record that carries it. A dash is a value the headset gave none for. */
export function formatTelemetry(telemetry: HeadsetTelemetry): string {
  return (
    `skin ${show(telemetry.skinC, 1)} soc ${show(telemetry.socC, 1)} gpu ${show(telemetry.gpuC, 1)} cpu ${show(telemetry.cpuC, 1)} C` +
    `  thermal ${show(telemetry.thermalStatus)}  gpu busy ${percent(telemetry.gpuBusyPercent)} at ${show(telemetry.gpuClockMHz)}/${show(telemetry.gpuMaxMHz)} MHz` +
    `  cpu ${percent(telemetry.cpuBusyPercent)} browser ${percent(telemetry.browserCpuPercent)}` +
    `  free ${show(telemetry.availableMB)} MB  battery ${percent(telemetry.battery.level)} ${show(telemetry.battery.temperatureC, 1)} C`
  );
}

/** One line of headset ranges for a pane count in the closing summary. */
export function formatTelemetrySummary(summary: TelemetrySummary): string {
  return (
    `skin ${span(summary.skinC, 1)} soc ${span(summary.socC, 1)} gpu ${span(summary.gpuC, 1)} cpu ${span(summary.cpuC, 1)} C` +
    `  thermal<=${show(summary.thermalStatusMax)}  gpu busy ${percentSpan(summary.gpuBusyPercent)} cap ${span(summary.gpuMaxMHz)} MHz` +
    `  cpu ${percentSpan(summary.cpuBusyPercent)} browser ${percentSpan(summary.browserCpuPercent)}` +
    `  free>=${show(summary.availableMB?.min ?? null)} MB  battery ${span(summary.batteryC, 1)} C  (reads ${summary.samples})`
  );
}
