import { describe, expect, it } from 'vitest';
import type { PaneDescriptor } from '../../src/contracts';
import { windowGeometryPresent, windowPaneRects } from '../../src/xr/window-layout';

/** A pane in a 160x48 window, the size par-mux reports for a full-width split row. */
const cell = (id: string, x: number, y: number, cols: number, rows: number): PaneDescriptor => ({
  id,
  title: id,
  workspaceId: 'w',
  workspaceName: 'w',
  sessionId: 's',
  sessionName: 's',
  windowId: '@1',
  windowName: 'W',
  cols,
  rows,
  ...(x || y ? { windowCellX: x, windowCellY: y } : {}),
});

describe('windowPaneRects', () => {
  it('uses the daemon geometry for a two-pane vertical split', () => {
    const rects = windowPaneRects([cell('a', 0, 0, 80, 48), cell('b', 80, 0, 80, 48)]);
    expect(rects.get('a')).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(rects.get('b')).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
  });

  it('uses the daemon geometry for a two-pane horizontal split', () => {
    const rects = windowPaneRects([cell('a', 0, 0, 160, 24), cell('b', 0, 24, 160, 24)]);
    expect(rects.get('a')).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
    expect(rects.get('b')).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
  });

  it('uses the daemon geometry for a mixed three-pane split (full-width top, two below)', () => {
    const rects = windowPaneRects([
      cell('a', 0, 0, 160, 24),
      cell('b', 0, 24, 80, 24),
      cell('c', 80, 24, 80, 24),
    ]);
    expect(rects.get('a')).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
    expect(rects.get('b')).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 });
    expect(rects.get('c')).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });

  it('falls back to an even split when every pane claims the window origin', () => {
    const rects = windowPaneRects([cell('a', 0, 0, 80, 48), cell('b', 0, 0, 80, 48)]);
    expect(rects.get('a')).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(rects.get('b')).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
  });

  it('falls back to an even split when geometry is absent', () => {
    const a: PaneDescriptor = { ...cell('a', 0, 0, 80, 48) };
    const b = { ...cell('b', 0, 0, 80, 48) };
    delete a.windowCellX;
    delete b.windowCellX;
    const rects = windowPaneRects([a, b]);
    expect(rects.get('a')).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(rects.get('b')).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
  });

  it('returns one full rect for a single pane', () => {
    const rects = windowPaneRects([cell('a', 0, 0, 80, 48)]);
    expect(rects.get('a')).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('returns an empty map for no panes', () => {
    expect(windowPaneRects([]).size).toBe(0);
  });
});

describe('windowGeometryPresent', () => {
  it('accepts a genuine split', () => {
    expect(windowGeometryPresent([cell('a', 0, 0, 80, 48), cell('b', 80, 0, 80, 48)])).toBe(true);
  });

  it('rejects a producer that never sent offsets', () => {
    const a = { ...cell('a', 0, 0, 80, 48) };
    const b = { ...cell('b', 0, 0, 80, 48) };
    delete a.windowCellX;
    delete b.windowCellX;
    expect(windowGeometryPresent([a, b])).toBe(false);
  });

  it('rejects unsized panes and single-pane windows', () => {
    expect(windowGeometryPresent([cell('a', 0, 0, 0, 48), cell('b', 80, 0, 80, 48)])).toBe(false);
    expect(windowGeometryPresent([cell('a', 0, 0, 80, 48)])).toBe(false);
    expect(windowGeometryPresent([])).toBe(false);
  });
});
