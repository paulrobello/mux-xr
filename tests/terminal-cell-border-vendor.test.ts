/**
 * The vendored cell-border modules reproduce the core engine's committed
 * golden fixture at the pinned core tag (27 scenarios at three cell sizes)
 * exactly, rectangle for rectangle in emission order, and clip and layer
 * the result for drawing. The grid tests pin the upstream client state
 * semantics verbatim.
 */
/**
 * The TypeScript geometry port reproduces the core engine's committed golden
 * fixture (`geometry_golden.json`: 27 scenarios at three cell sizes) exactly,
 * rectangle for rectangle in emission order, and clips and layers the result
 * for drawing.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  type BorderColor,
  type BorderSet,
  type BorderStroke,
  borderGeometry,
  EMPTY_SET,
  EMPTY_STROKE,
  layerRects,
} from '../src/terminal/vendor/cell-border-geometry';
import { BorderGrid } from '../src/terminal/vendor/cell-border-grid';

interface GoldenStroke {
  width: number;
  color: string | { Rgb: number } | { Palette: number };
  centered: boolean;
  above: boolean;
  priority: number;
  style: string;
}

interface GoldenSet {
  strokes: GoldenStroke[];
  joints: string;
  outside: string | { Rgb: number } | { Palette: number };
  radius: number;
}

interface GoldenRect {
  x: number;
  y: number;
  w: number;
  h: number;
  paint: { Stroke: GoldenStroke } | { Outside: string | { Rgb: number } | { Palette: number } };
  alpha: number;
}

interface GoldenCase {
  name: string;
  set: GoldenSet;
  left: GoldenSet | null;
  right: GoldenSet | null;
  above: GoldenSet | null;
  below: GoldenSet | null;
  cell_width: number;
  cell_height: number;
  rects: GoldenRect[];
}

const JOINT_BITS: Record<string, number> = {
  CORNER_TOP_LEFT: 1,
  CORNER_TOP_RIGHT: 2,
  CORNER_BOTTOM_RIGHT: 4,
  CORNER_BOTTOM_LEFT: 8,
  CENTER_TOP_RIGHT: 16,
  CENTER_BOTTOM_RIGHT: 32,
  CENTER_BOTTOM_LEFT: 64,
  CENTER_TOP_LEFT: 128,
};

/** The fixture's serde colour to the wire colour. */
function color(
  value: string | { Rgb: number } | { Palette: number } | undefined,
): BorderColor | undefined {
  if (value === undefined || value === 'None') return undefined;
  if (value === 'DefaultFg') return { kind: 'default_fg', value: 0 };
  if (value === 'DefaultBg') return { kind: 'default_bg', value: 0 };
  if (typeof value === 'string') throw new Error(`unknown colour ${value}`);
  if ('Rgb' in value) return { kind: 'rgb', value: value.Rgb };
  return { kind: 'palette', value: value.Palette };
}

function stroke(value: GoldenStroke): BorderStroke {
  return {
    width: value.width,
    color: color(value.color),
    centered: value.centered,
    above: value.above,
    priority: value.priority,
    style: value.style.toLowerCase(),
  };
}

function set(value: GoldenSet): BorderSet {
  const joints = value.joints
    .split(' | ')
    .filter((name) => name.length > 0)
    .reduce((bits, name) => bits | (JOINT_BITS[name] ?? 0), 0);
  return {
    strokes: value.strokes.map(stroke),
    joints,
    outside: color(value.outside),
    radius: value.radius,
  };
}

/** A rectangle as the fixture spells it, so the two compare directly. */
function comparable(rect: ReturnType<typeof borderGeometry>[number]): GoldenRect {
  if (rect.paint.kind === 'outside') {
    const c = rect.paint.color;
    const outside =
      c.kind === 'default_bg'
        ? 'DefaultBg'
        : c.kind === 'rgb'
          ? { Rgb: c.value }
          : { Palette: c.value };
    return {
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      paint: { Outside: outside },
      alpha: rect.alpha,
    };
  }
  const s = rect.paint.stroke;
  const fallback = EMPTY_STROKE.color;
  const c = s.color ?? (fallback ? fallback : { kind: 'default_fg', value: 0 });
  const paintColor =
    c.kind === 'rgb' ? { Rgb: c.value } : c.kind === 'palette' ? { Palette: c.value } : 'DefaultFg';
  const style = s.style.charAt(0).toUpperCase() + s.style.slice(1);
  return {
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    paint: {
      Stroke: {
        width: s.width,
        color: paintColor,
        centered: s.centered,
        above: s.above,
        priority: s.priority,
        style,
      },
    },
    alpha: rect.alpha,
  };
}

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.resolve(here, 'fixtures', 'cell-border-geometry-golden.json');
const cases: GoldenCase[] = JSON.parse(readFileSync(fixturePath, 'utf8'));

describe('cell border geometry golden fixture', () => {
  it('has the 81 committed cases', () => {
    expect(cases).toHaveLength(81);
    expect(new Set(cases.map((c) => c.cell_width)).size).toBe(3);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const rects = borderGeometry(
      set(c.set),
      {
        left: c.left ? set(c.left) : undefined,
        right: c.right ? set(c.right) : undefined,
        above: c.above ? set(c.above) : undefined,
        below: c.below ? set(c.below) : undefined,
      },
      c.cell_width,
      c.cell_height,
    );
    expect(rects.map(comparable)).toEqual(c.rects);
  });
});

describe('layerRects', () => {
  const findCase = (name: string): GoldenCase => {
    const found = cases.find((c) => c.name === name);
    if (!found) throw new Error(`fixture lost: ${name}`);
    return found;
  };
  const centred = findCase('centred inside corner filled 16x32');
  const neighbours = {
    left: centred.left ? set(centred.left) : undefined,
    right: centred.right ? set(centred.right) : undefined,
    above: centred.above ? set(centred.above) : undefined,
    below: centred.below ? set(centred.below) : undefined,
  };

  it('clips to the cell, drops what falls outside, and orders outside, below, above', () => {
    const raw = borderGeometry(
      set(centred.set),
      neighbours,
      centred.cell_width,
      centred.cell_height,
    );
    expect(
      raw.some((r) => r.x < 0 || r.y < 0),
      'the raw output straddles the cell edge',
    ).toBe(true);
    const layered = layerRects(raw, centred.cell_width, centred.cell_height);
    const all = [...layered.outside, ...layered.below, ...layered.above];
    expect(all.length).toBeGreaterThan(0);
    for (const r of all) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(centred.cell_width);
      expect(r.y + r.h).toBeLessThanOrEqual(centred.cell_height);
      expect(r.w).toBeGreaterThan(0);
      expect(r.h).toBeGreaterThan(0);
    }
    for (const r of layered.outside) expect(r.paint.kind).toBe('outside');
    for (const r of layered.below)
      expect(r.paint.kind === 'stroke' && !r.paint.stroke.above).toBe(true);
    for (const r of layered.above)
      expect(r.paint.kind === 'stroke' && r.paint.stroke.above).toBe(true);
    expect(layered.outside.length).toBeGreaterThan(0);
  });

  it('keeps each layer in emission order, clipped to the cell', () => {
    const w = centred.cell_width;
    const h = centred.cell_height;
    const raw = borderGeometry(set(centred.set), neighbours, w, h);
    const layered = layerRects(raw, w, h);
    const clip = (r: { x: number; y: number; w: number; h: number }) => {
      const x0 = Math.max(r.x, 0);
      const y0 = Math.max(r.y, 0);
      const x1 = Math.min(r.x + r.w, w);
      const y1 = Math.min(r.y + r.h, h);
      return x1 <= x0 || y1 <= y0 ? null : [x0, y0, x1 - x0, y1 - y0];
    };
    const below = raw
      .filter((r) => r.paint.kind === 'stroke' && !r.paint.stroke.above)
      .map(clip)
      .filter((r): r is number[] => r !== null);
    expect(layered.below.map((r) => [r.x, r.y, r.w, r.h])).toEqual(below);
    const above = raw
      .filter((r) => r.paint.kind === 'stroke' && r.paint.stroke.above)
      .map(clip)
      .filter((r): r is number[] => r !== null);
    expect(layered.above.map((r) => [r.x, r.y, r.w, r.h])).toEqual(above);
  });

  it('orders an above-text stroke above and an outside fill below everything', () => {
    const aboveText = findCase('above text outline 10x20');
    const layered = layerRects(borderGeometry(set(aboveText.set), {}, 10, 20), 10, 20);
    expect(layered.above.length).toBeGreaterThan(0);
    expect(layered.below.length).toBeGreaterThan(0);
    expect(layered.above.every((r) => r.paint.kind === 'stroke' && r.paint.stroke.above)).toBe(
      true,
    );
    expect(layered.below.every((r) => r.paint.kind === 'stroke' && !r.paint.stroke.above)).toBe(
      true,
    );
    const filled = findCase('inside corner filled 10x20');
    const filledLayers = layerRects(borderGeometry(set(filled.set), {}, 10, 20), 10, 20);
    expect(filledLayers.outside.length).toBeGreaterThan(0);
    expect(
      filledLayers.outside.every(
        (r) => r.paint.kind === 'outside' && r.paint.color.kind === 'default_bg',
      ),
    ).toBe(true);
  });

  it('emits nothing for a zero cell size and clamps huge cells', () => {
    const solid = set(findCase('solid centre cross 8x16').set);
    expect(borderGeometry(solid, {}, 0, 16)).toEqual([]);
    expect(borderGeometry(solid, {}, 16, 0)).toEqual([]);
    const clamped = borderGeometry(solid, {}, 1000, 100);
    const atLimit = borderGeometry(solid, {}, 256, 100);
    expect(clamped).toEqual(atLimit);
  });
});

const row = (row: number, col: number) => ({ row, runs: [{ col, len: 1, set: 1 }] });
const sets = [{ id: 1, set: EMPTY_SET }];

describe('border grid', () => {
  it('keeps a scrolled-off row with its history and replaces the live row', () => {
    const grid = new BorderGrid();
    grid.replace({ sets, rows: [row(-1, 1), row(0, 2)] }, 2, 5, 8);
    grid.update({ sets: [], rows: [row(0, 3)] }, 3, 6, 8);
    expect(grid.get(1, 1)).toBe(EMPTY_SET);
    expect(grid.get(2, 2)).toBe(EMPTY_SET);
    expect(grid.get(3, 3)).toBe(EMPTY_SET);
    expect(grid.get(3, 2)).toBeUndefined();
  });

  it('replaces the old mapping after resize and clips out-of-range columns', () => {
    const grid = new BorderGrid();
    grid.replace({ sets, rows: [row(0, 5)] }, 2, 5, 8);
    grid.replace({ sets, rows: [row(0, 3), row(1, 2)] }, 1, 3, 3);
    expect(grid.get(2, 5)).toBeUndefined();
    expect(grid.get(1, 3)).toBeUndefined();
    expect(grid.get(2, 2)).toBe(EMPTY_SET);
  });

  it('shifts only on history eviction and clears explicit empty rows', () => {
    const grid = new BorderGrid();
    grid.replace({ sets, rows: [row(-2, 1), row(-1, 2), row(0, 3)] }, 2, 4, 8);
    grid.trim(1);
    grid.update({ sets: [], rows: [{ row: 0, runs: [] }] }, 2, 4, 8);
    expect(grid.get(0, 1)).toBeUndefined();
    expect(grid.get(0, 2)).toBe(EMPTY_SET);
    expect(grid.get(1, 3)).toBe(EMPTY_SET);
    expect(grid.get(2, 3)).toBeUndefined();
  });
});
