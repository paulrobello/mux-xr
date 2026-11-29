import { beforeEach, describe, expect, it } from 'vitest';
import {
  createNamedLayoutsStore,
  NAMED_LAYOUTS_STORAGE_KEY_PREFIX,
  type NamedLayoutPane,
} from '../src/stores/named-layouts-store';

const pane = (paneId: string): NamedLayoutPane => ({
  paneId,
  workspaceId: 'ws',
  sessionId: 's1',
  windowId: 'w1',
  title: `Pane ${paneId}`,
  pose: { position: [0.2, 1.5, -1.2], quaternion: [0, 0, 0, 1], scale: 1 },
  fontZoom: 1.2,
  glassOpacity: 0.8,
});

const rawKey = `${NAMED_LAYOUTS_STORAGE_KEY_PREFIX}ws%3A%2F%2Fstreamer`;

const writeRaw = (payload: unknown): void => {
  localStorage.setItem(rawKey, JSON.stringify(payload));
};

describe('named-layouts store', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips save, list and read', () => {
    const store = createNamedLayoutsStore(localStorage);
    const panes = [pane('p1'), pane('p2')];
    expect(store.save('ws://streamer', 'Build wall', { panes, background: 'hangar' })).toBe(true);
    expect(store.read('ws://streamer', 'Build wall')).toEqual({
      version: 1,
      name: 'Build wall',
      background: 'hangar',
      panes,
    });
    expect(store.list('ws://streamer')).toEqual([
      { name: 'Build wall', paneCount: 2, background: 'hangar' },
    ]);
  });

  it('trims the name and keeps insertion order with per-server isolation', () => {
    const store = createNamedLayoutsStore(localStorage);
    expect(store.save('ws://streamer', '  Ops  ', { panes: [pane('p1')], background: null })).toBe(
      true,
    );
    expect(store.save('ws://other', 'Zeta', { panes: [pane('p1')], background: null })).toBe(true);
    expect(store.save('ws://streamer', 'Alpha', { panes: [pane('p2')], background: null })).toBe(
      true,
    );
    expect(store.list('ws://streamer').map((entry) => entry.name)).toEqual(['Ops', 'Alpha']);
    expect(store.list('ws://other').map((entry) => entry.name)).toEqual(['Zeta']);
    expect(store.read('ws://streamer', 'Ops')?.name).toBe('Ops');
    expect(store.read('ws://streamer', '  Ops  ')?.name).toBe('Ops');
  });

  it('exposes summaries without the pane array', () => {
    const store = createNamedLayoutsStore(localStorage);
    store.save('ws://streamer', 'Wall', { panes: [pane('p1'), pane('p2')], background: null });
    const summary = store.list('ws://streamer')[0] as unknown as Record<string, unknown>;
    expect(summary.name).toBe('Wall');
    expect(summary.paneCount).toBe(2);
    expect('panes' in summary).toBe(false);
  });

  it('rejects malformed payloads and wrong versions on read', () => {
    const store = createNamedLayoutsStore(localStorage);
    writeRaw({ version: 2, layouts: [{ name: 'x', background: null, panes: [pane('p1')] }] });
    expect(store.read('ws://streamer', 'x')).toBeNull();
    expect(store.list('ws://streamer')).toEqual([]);
    writeRaw({ layouts: 'nope' });
    expect(store.read('ws://streamer', 'x')).toBeNull();
    expect(store.list('ws://streamer')).toEqual([]);
    writeRaw({ version: 1, layouts: [{ name: 'bad', background: null, panes: 'nope' }] });
    expect(store.read('ws://streamer', 'bad')).toBeNull();
    expect(store.list('ws://streamer')).toEqual([]);
    writeRaw(null);
    expect(store.list('ws://streamer')).toEqual([]);
  });

  it('drops invalid panes entries and rejects a missing or invalid name', () => {
    const store = createNamedLayoutsStore(localStorage);
    expect(store.save('ws://streamer', '', { panes: [pane('p1')], background: null })).toBe(false);
    expect(store.save('ws://streamer', '   ', { panes: [pane('p1')], background: null })).toBe(
      false,
    );
    expect(
      store.save('ws://streamer', 'x'.repeat(65), { panes: [pane('p1')], background: null }),
    ).toBe(false);
    expect(store.save('ws://streamer', 'ok', { panes: [], background: null })).toBe(false);
    expect(
      store.save('ws://streamer', 'ok', {
        panes: [{ ...pane('p1'), windowId: '' }],
        background: null,
      }),
    ).toBe(false);
    expect(
      store.save('ws://streamer', 'ok', {
        panes: [
          { ...pane('p1'), pose: { position: [0, 140, 0], quaternion: [0, 0, 0, 1], scale: 1 } },
        ],
        background: null,
      }),
    ).toBe(false);
    expect(
      store.save('ws://streamer', 'ok', {
        panes: [{ ...pane('p1'), fontZoom: 5 }],
        background: null,
      }),
    ).toBe(false);
    expect(
      store.save('ws://streamer', 'ok', {
        panes: [{ ...pane('p1'), glassOpacity: 0.05 }],
        background: null,
      }),
    ).toBe(false);
    expect(store.list('ws://streamer')).toEqual([]);
    expect(store.read('ws://streamer', 'ok')).toBeNull();
    expect(store.remove('ws://streamer', 'ok')).toBe(false);
  });

  it('allows 20 layouts, rejects the 21st, and permits overwriting a kept name', () => {
    const store = createNamedLayoutsStore(localStorage);
    for (let index = 0; index < 20; index += 1)
      expect(
        store.save('ws://streamer', `L${index}`, { panes: [pane('p1')], background: null }),
      ).toBe(true);
    expect(store.list('ws://streamer')).toHaveLength(20);
    expect(store.save('ws://streamer', 'extra', { panes: [pane('p1')], background: null })).toBe(
      false,
    );
    expect(store.save('ws://streamer', 'L7', { panes: [pane('p2')], background: 'hangar' })).toBe(
      true,
    );
    expect(store.list('ws://streamer')).toHaveLength(20);
    expect(store.read('ws://streamer', 'L7')?.panes[0]?.paneId).toBe('p2');
    expect(store.list('ws://streamer').map((entry) => entry.name)[7]).toBe('L7');
  });

  it('rejects a stored layout over 64 panes on read', () => {
    const store = createNamedLayoutsStore(localStorage);
    const panes = Array.from({ length: 65 }, (_, index) => pane(`p${index}`));
    writeRaw({ version: 1, layouts: [{ name: 'big', background: null, panes }] });
    expect(store.read('ws://streamer', 'big')).toBeNull();
    expect(store.list('ws://streamer')).toEqual([]);
  });

  it('removes a stored layout and keeps the rest', () => {
    const store = createNamedLayoutsStore(localStorage);
    store.save('ws://streamer', 'One', { panes: [pane('p1')], background: null });
    store.save('ws://streamer', 'Two', { panes: [pane('p2')], background: null });
    expect(store.remove('ws://streamer', 'One')).toBe(true);
    expect(store.remove('ws://streamer', 'One')).toBe(false);
    expect(store.list('ws://streamer').map((entry) => entry.name)).toEqual(['Two']);
  });
});
