/**
 * Cell-border streaming state for one terminal surface, following the
 * upstream web-terminal-frontend client semantics (`components/Terminal.tsx`
 * with `lib/cell-border-grid.ts` at the pinned core tag): the server names
 * rows relative to the viewport (0 = screen top, negative = scrollback), a
 * snapshot forgets everything, history rows key into the normal buffer and
 * screen rows into the active one, and scrollback eviction trims only the
 * normal grid.
 */
import { ANSI16 } from './colors';

/** The raster's fixed theme colours, matching the painter's constants. */
const CANVAS_BACKGROUND = '#05070b';
const DEFAULT_FOREGROUND = '#d8e1ef';

import type { BorderSet } from './vendor/cell-border-geometry';
import { BorderGrid } from './vendor/cell-border-grid';

/** The features this client can draw, as the protocol spells them. */
export const CELL_BORDER_FEATURES =
  'pen,rect,half,center,palette,priority,style,round,outside,radius';

/** A snapshot (`cell_borders`) or row update (`cell_border_rows`) from the stream. */
export interface CellBorderUpdateWire {
  sets: Array<{ id: number; set?: BorderSet }>;
  rows: Array<{ row: number; runs: Array<{ col: number; len: number; set: number }> }>;
}

/** The colours a wire colour resolves against, as the wire spells them. */
export interface BorderTheme {
  background: { r: number; g: number; b: number } | undefined;
  foreground: { r: number; g: number; b: number } | undefined;
  normal: Array<{ r: number; g: number; b: number }>;
  bright: Array<{ r: number; g: number; b: number }>;
}

function parseHex(hex: string): { r: number; g: number; b: number } {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

const THEME = {
  background: parseHex(CANVAS_BACKGROUND),
  foreground: parseHex(DEFAULT_FOREGROUND),
  normal: ANSI16.slice(0, 8).map(parseHex),
  bright: ANSI16.slice(8, 16).map(parseHex),
};

/** The xterm 256-colour cube and greyscale ramp, for palette indexes 16..=255. */
function cubeColor(index: number): string {
  if (index < 16) return 'rgb(0,0,0)';
  if (index < 232) {
    const level = [0, 95, 135, 175, 215, 255];
    const n = index - 16;
    return `rgb(${level[Math.floor(n / 36)]},${level[Math.floor(n / 6) % 6]},${level[n % 6]})`;
  }
  const v = 8 + 10 * (index - 232);
  return `rgb(${v},${v},${v})`;
}

/** A wire colour as a CSS colour, resolved against this renderer's fixed theme. */
export function resolveBorderColor(color: { kind?: string; value?: number } | undefined): string {
  const kind = color?.kind ?? 'default_fg';
  const value = color?.value ?? 0;
  switch (kind) {
    case 'rgb':
      return `rgb(${(value >> 16) & 0xff},${(value >> 8) & 0xff},${value & 0xff})`;
    case 'palette': {
      if (value >= 16) return cubeColor(value);
      const c = value < 8 ? THEME.normal[value] : THEME.bright[value - 8];
      return c ? `rgb(${c.r},${c.g},${c.b})` : 'rgb(0,0,0)';
    }
    case 'default_bg':
      return `rgb(${THEME.background.r},${THEME.background.g},${THEME.background.b})`;
    default:
      return `rgb(${THEME.foreground.r},${THEME.foreground.g},${THEME.foreground.b})`;
  }
}

export interface CellBorderState {
  /**
   * Apply a snapshot or row update. `baseYNormal` is the normal buffer's
   * baseY, `baseYActive` the active buffer's, `alternate` whether the
   * active buffer is the alternate one. Returns the affected viewport rows.
   */
  apply(
    update: CellBorderUpdateWire,
    snapshot: boolean,
    baseYNormal: number,
    baseYActive: number,
    alternate: boolean,
    rows: number,
    cols: number,
  ): number[];
  /** Forget everything, as after a screen replacement. */
  reset(): void;
  /** Scrollback eviction: xterm dropped `count` oldest lines. */
  trim(count: number): void;
  /** The border set of the cell at buffer `row` and `col`, if any. */
  get(row: number, col: number, alternate: boolean): BorderSet | undefined;
  /** Whether any grid holds rows. */
  readonly isEmpty: boolean;
}

export function createCellBorderState(): CellBorderState {
  const normal = new BorderGrid();
  const alternate = new BorderGrid();

  const applyTo = (
    grid: BorderGrid,
    update: CellBorderUpdateWire,
    entries: CellBorderUpdateWire['rows'],
    baseY: number,
    rows: number,
    cols: number,
  ): void => {
    if (entries.length > 0) {
      grid.update({ sets: update.sets, rows: entries }, baseY, rows, cols);
    }
  };

  return {
    apply(update, snapshot, baseYNormal, baseYActive, alternateBuffer, rows, cols) {
      if (snapshot) {
        normal.clear();
        alternate.clear();
      }
      const screen = update.rows.filter((entry) => entry.row >= 0);
      const history = update.rows.filter((entry) => entry.row < 0);
      const affected: number[] = [];
      const seen = new Set<number>();
      for (const entry of screen) {
        for (const row of [entry.row - 1, entry.row, entry.row + 1]) {
          if (row < 0 || row >= rows || seen.has(row)) continue;
          seen.add(row);
          affected.push(row);
        }
      }
      if (history.length > 0) {
        applyTo(normal, update, history, baseYNormal, rows, cols);
      }
      if (screen.length > 0) {
        applyTo(alternateBuffer ? alternate : normal, update, screen, baseYActive, rows, cols);
      }
      return affected;
    },
    reset() {
      normal.clear();
      alternate.clear();
    },
    trim(count) {
      normal.trim(count);
    },
    get(row, col, alternateBuffer) {
      return (alternateBuffer ? alternate : normal).get(row, col);
    },
    get isEmpty() {
      return normal.isEmpty && alternate.isEmpty;
    },
  };
}
