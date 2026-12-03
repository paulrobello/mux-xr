import { fromBinary, toBinary } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';
import { CELL_BORDER_FEATURES, createCellBorderState } from '../src/terminal/cell-borders';
import { createTerminalPainter } from '../src/terminal/painter';
import { createCellBorderSupportMessage } from '../src/terminal/protocol';
import {
  type BorderSet,
  type BorderStroke,
  EMPTY_SET,
} from '../src/terminal/vendor/cell-border-geometry';
import { ClientMessageSchema } from '../src/terminal/vendor/terminal_pb';

const set = (strokes: number): { id: number; set?: typeof EMPTY_SET } => ({
  id: strokes,
  set:
    strokes > 0
      ? {
          ...EMPTY_SET,
          strokes: Array.from({ length: 12 }, (_, i) => ({
            width: strokes,
            color: { kind: 'default_fg', value: 0 },
            centered: false,
            above: i >= 6,
            priority: 0,
            style: 'solid',
          })),
        }
      : undefined,
});

const update = (
  rows: Array<[number, number]>,
): {
  sets: Array<{ id: number; set?: typeof EMPTY_SET }>;
  rows: Array<{ row: number; runs: Array<{ col: number; len: number; set: number }> }>;
} => ({
  sets: [set(1)],
  rows: rows.map(([row, col]) => ({ row, runs: [{ col, len: 2, set: 1 }] })),
});

describe('cell border state', () => {
  it('a snapshot clears earlier rows and reports the affected screen rows with neighbours', () => {
    const state = createCellBorderState();
    expect(state.isEmpty).toBe(true);
    const affected = state.apply(update([[2, 1]]), true, 5, 5, false, 24, 80);
    expect(state.isEmpty).toBe(false);
    expect(affected).toEqual([1, 2, 3]);
    expect(state.get(7, 1, false)).toBeDefined();
    expect(state.get(7, 0, false)).toBeUndefined();
  });

  it('clamps affected rows to the grid and drops rows past it', () => {
    const state = createCellBorderState();
    const affected = state.apply(
      update([
        [0, 0],
        [23, 0],
      ]),
      true,
      0,
      0,
      false,
      24,
      80,
    );
    expect(affected).toEqual([0, 1, 22, 23]);
    expect(state.get(23, 1, false)).toBeDefined();
    expect(state.get(24, 1, false)).toBeUndefined();
  });

  it('a row update without a snapshot keeps history rows and swaps the named row', () => {
    const state = createCellBorderState();
    state.apply(update([[2, 1]]), true, 5, 5, false, 24, 80);
    state.apply(update([[-1, 0]]), false, 5, 5, false, 24, 80);
    expect(state.get(7, 1, false)).toBeDefined();
    expect(state.get(4, 0, false)).toBeDefined();
    const cleared = createCellBorderState();
    cleared.apply(update([[2, 1]]), true, 0, 0, false, 24, 80);
    cleared.apply({ sets: [], rows: [{ row: 2, runs: [] }] }, false, 0, 0, false, 24, 80);
    expect(cleared.get(2, 1, false)).toBeUndefined();
  });

  it('routes screen rows to the alternate grid while the alternate buffer is active', () => {
    const state = createCellBorderState();
    state.apply(update([[1, 0]]), true, 0, 0, true, 24, 80);
    expect(state.get(1, 0, true)).toBeDefined();
    expect(state.get(1, 0, false)).toBeUndefined();
    state.reset();
    expect(state.isEmpty).toBe(true);
  });

  it('trim shifts the normal grid only, as upstream does', () => {
    const state = createCellBorderState();
    state.apply(update([[0, 0]]), true, 3, 3, false, 24, 80);
    state.apply(update([[-2, 1]]), false, 3, 3, false, 24, 80);
    state.trim(1);
    expect(state.get(2, 0, false)).toBeDefined();
    state.trim(3);
    expect(state.get(2, 0, false)).toBeUndefined();
  });
});

describe('cell border declaration message', () => {
  it('encodes the feature list on the cellBorderSupport case', () => {
    const message = createCellBorderSupportMessage(CELL_BORDER_FEATURES);
    const decoded = fromBinary(ClientMessageSchema, toBinary(ClientMessageSchema, message));
    if (decoded.message.case !== 'cellBorderSupport') throw new Error('wrong case');
    expect(decoded.message.value.features).toBe(
      'pen,rect,half,center,palette,priority,style,round,outside,radius',
    );
  });
});

describe('painter border pass', () => {
  const LINE_HEIGHT = 21;
  const CELL_WIDTH = 11;

  const fixture = (): {
    canvas: HTMLCanvasElement;
    context: Record<string, unknown>;
    fills: Array<[number, number, number, number]>;
    texts: string[];
    ops: string[];
  } => {
    const fills: Array<[number, number, number, number]> = [];
    const texts: string[] = [];
    const ops: string[] = [];
    const context: Record<string, unknown> = {
      fillStyle: '',
      strokeStyle: '',
      font: '',
      textBaseline: '',
      globalAlpha: 1,
      setTransform: vi.fn(),
      fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
        fills.push([x, y, w, h]);
        ops.push('fill');
      }),
      fillText: vi.fn((chars: string) => {
        texts.push(chars);
        ops.push('text');
      }),
      strokeRect: vi.fn(),
    };
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    return { canvas, context, fills, texts, ops };
  };

  const terminalLike = (chars: string): Parameters<typeof createTerminalPainter>[1] => {
    const cell = {
      getChars: () => chars,
      getWidth: () => (chars ? 1 : 0),
      isFgRGB: () => false,
      isFgPalette: () => false,
      getFgColor: () => 0,
      isBgRGB: () => false,
      isBgPalette: () => false,
      getBgColor: () => 0,
      isBold: () => 0,
      isItalic: () => 0,
      isUnderline: () => 0,
      isInverse: () => 0,
    };
    return {
      buffer: {
        active: {
          type: 'normal',
          viewportY: 0,
          baseY: 0,
          cursorY: 0,
          cursorX: 0,
          getNullCell: () => cell,
          getLine: () => ({ getCell: () => cell }),
        },
      },
      getSelectionPosition: () => undefined,
    } as unknown as Parameters<typeof createTerminalPainter>[1];
  };

  const strokeSet = (above: boolean): BorderSet => ({
    strokes: twelve(above),
    joints: 0,
    radius: 0,
  });

  const twelve = (above: boolean): BorderStroke[] =>
    Array.from({ length: 12 }, () => ({
      width: 16,
      color: { kind: 'default_fg', value: 0 },
      centered: false,
      above,
      priority: 0,
      style: 'solid',
    }));

  it('draws below-text borders before glyphs and above-text borders after them', () => {
    const { canvas, fills, ops } = fixture();
    const painter = createTerminalPainter(canvas, terminalLike('A'), {
      borders: () => ({ get: () => strokeSet(false), color: () => 'rgb(255,0,0)' }),
    });
    painter.paint(4, 3, 'comfort', 1);
    const firstText = ops.indexOf('text');
    expect(firstText).toBeGreaterThan(-1);
    const strokes = fills.filter((f) => f[3] < LINE_HEIGHT);
    expect(strokes.length).toBeGreaterThan(0);
    // All stroke-height fills after the only text call belong to the above pass.
    const aboveStrokeFills = fills
      .slice(firstText + ops.slice(0, firstText).filter((o) => o === 'fill').length + 1)
      .filter((f) => f[3] < LINE_HEIGHT);
    expect(aboveStrokeFills.length).toBeGreaterThan(0);
    expect(strokes.length).toBeGreaterThan(aboveStrokeFills.length);
  });

  it('a null border provider costs nothing and paints only row backgrounds', () => {
    const { canvas, fills } = fixture();
    const painter = createTerminalPainter(canvas, terminalLike(''), {
      borders: () => null,
    });
    painter.paint(4, 3, 'comfort', 1);
    expect(fills.every((f) => f[3] === LINE_HEIGHT && f[2] === 4 * CELL_WIDTH)).toBe(true);
    expect(fills).toHaveLength(3);
  });

  it('invalidateRows marks exactly the named rows for the next paint', () => {
    const { canvas, fills } = fixture();
    const painter = createTerminalPainter(canvas, terminalLike(''), { borders: () => null });
    painter.paint(4, 3, 'comfort', 1);
    const baseline = fills.length;
    painter.invalidateRows([1]);
    painter.paint(4, 3, 'comfort', 1);
    expect(fills.length).toBe(baseline + 1);
    expect(fills.at(-1)?.[1]).toBe(LINE_HEIGHT);
  });
});
