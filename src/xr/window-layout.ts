import type { PaneDescriptor } from '../contracts';

/** A pane's rectangle in its window, normalized to 0..1 with (x, y) the top-left corner. */
export interface WindowPaneRect {
  x: number;
  y: number;
  /** Width and height in the same 0..1 units, so every split row sums to one. */
  w: number;
  h: number;
}

/** A pane's geometry as read from the descriptor, offsets defaulted to the window origin. */
interface PaneGeometry {
  x: number;
  y: number;
  cols: number;
  rows: number;
}

/**
 * Reads a pane's cell geometry, treating a missing offset as the window origin. The mux tree
 * omits the offset fields when the producer predates split geometry; a proto3 decoder reports
 * omitted uint32 fields as 0, which is the real origin for a pane at the window's origin, so
 * both read the same.
 */
function paneGeometry(pane: PaneDescriptor): PaneGeometry | null {
  const x = pane.windowCellX ?? 0;
  const y = pane.windowCellY ?? 0;
  if (
    typeof pane.cols !== 'number' ||
    typeof pane.rows !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  )
    return null;
  return { x, y, cols: pane.cols, rows: pane.rows };
}

/**
 * Whether a window's panes carry genuine daemon split geometry: sizes arrived and the offsets
 * tile a non-empty area. A producer without split geometry, unsized panes, or panes that all
 * claim the window origin read as "no geometry", which keeps the whole-window composite
 * unavailable for that window instead of inventing proportions.
 */
export function windowGeometryPresent(panes: readonly PaneDescriptor[]): boolean {
  if (panes.length < 2) return false;
  const geometries: PaneGeometry[] = [];
  for (const pane of panes) {
    const geometry = paneGeometry(pane);
    if (!geometry || geometry.cols <= 0 || geometry.rows <= 0) return false;
    geometries.push(geometry);
  }
  // A real tiling of two or more non-overlapping panes always offsets at least one pane; a
  // producer that never sent offsets leaves them all zero.
  if (!geometries.some((geometry) => geometry.x > 0 || geometry.y > 0)) return false;
  const minX = Math.min(...geometries.map((geometry) => geometry.x));
  const minY = Math.min(...geometries.map((geometry) => geometry.y));
  const width = Math.max(...geometries.map((geometry) => geometry.x + geometry.cols)) - minX;
  const height = Math.max(...geometries.map((geometry) => geometry.y + geometry.rows)) - minY;
  return width > 0 && height > 0;
}

/**
 * Computes each pane's normalized rectangle from the daemon's split geometry, falling back to
 * an even split when the geometry is missing, unsized, or degenerate. When real geometry
 * exists it is used as-is; proportions are never invented on top of it.
 *
 * Returns one entry per input pane in input order. Rectangles are top-left based with y
 * measured downward, so the pane at cell row zero paints at the top of the panel.
 */
export function windowPaneRects(panes: readonly PaneDescriptor[]): Map<string, WindowPaneRect> {
  const rects = new Map<string, WindowPaneRect>();
  if (!panes.length) return rects;
  const geometries: PaneGeometry[] = [];
  for (const pane of panes) {
    const geometry = paneGeometry(pane);
    if (!geometry || geometry.cols <= 0 || geometry.rows <= 0) return evenSplitRects(panes);
    geometries.push(geometry);
  }
  // A producer that never sent offsets leaves them all zero; proportions are then invented by
  // the even split rather than read off overlapping full-window rectangles.
  if (!geometries.some((geometry) => geometry.x > 0 || geometry.y > 0))
    return evenSplitRects(panes);
  const minX = Math.min(...geometries.map((geometry) => geometry.x));
  const minY = Math.min(...geometries.map((geometry) => geometry.y));
  const width = Math.max(...geometries.map((geometry) => geometry.x + geometry.cols)) - minX;
  const height = Math.max(...geometries.map((geometry) => geometry.y + geometry.rows)) - minY;
  if (width <= 0 || height <= 0) return evenSplitRects(panes);
  panes.forEach((pane, index) => {
    const geometry = geometries[index];
    if (!geometry) return;
    rects.set(pane.id, {
      x: (geometry.x - minX) / width,
      y: (geometry.y - minY) / height,
      w: geometry.cols / width,
      h: geometry.rows / height,
    });
  });
  return rects;
}

function evenSplitRects(panes: readonly PaneDescriptor[]): Map<string, WindowPaneRect> {
  const rects = new Map<string, WindowPaneRect>();
  const count = panes.length;
  if (!count) return rects;
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  panes.forEach((pane, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    rects.set(pane.id, {
      x: col / cols,
      y: row / rows,
      w: 1 / cols,
      h: 1 / rows,
    });
  });
  return rects;
}
