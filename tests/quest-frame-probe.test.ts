import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { MuxXrDebugApi } from '../src/debug-api';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'quest-frame-probe.ts'),
  'utf8',
);

const BACKTICK = '`';

/** The code the probe evaluates in the headset page, exactly as the script holds it. */
function pageExpression(name: string): unknown {
  const open = `const ${name} = ${BACKTICK}`;
  const start = source.indexOf(open) + open.length;
  const code = source.slice(start, source.indexOf(`${BACKTICK};`, start));
  return new Function(`return (${code})`)();
}

type TestWindow = Window & { __questProbe?: unknown };

const testWindow = window as TestWindow;

const damage = (damageScans: number, fullScans: number) => ({ damageScans, fullScans });

function installApp(streams: unknown[]): void {
  const getState = (): unknown => ({
    buildId: 'build-1',
    attached: streams.map((_, index) => `%${index + 1}`),
    scene: {
      widgets: ['perf-gauge'],
      xrMode: 'vr',
      foveation: 'low',
      background: 'observatory',
      filtering: 'anisotropic',
      terminalColorMode: 'normal',
      crispFocusedTerminal: false,
    },
    streams,
  });
  testWindow.__muxXR = { getState } as unknown as MuxXrDebugApi;
}

afterEach(() => {
  delete testWindow.__muxXR;
  delete testWindow.__questProbe;
});

describe('quest-frame-probe page expressions', () => {
  it('reports a page without the app instead of probing it', () => {
    expect(pageExpression('contextExpression')).toBeNull();
  });

  it('records the build, the render settings and every pane grid', () => {
    installApp([
      { id: '%1', cols: 149, rows: 54 },
      { id: '%2', cols: 80, rows: 24 },
    ]);
    expect(pageExpression('contextExpression')).toEqual({
      buildId: 'build-1',
      pixelRatio: window.devicePixelRatio,
      settings: {
        foveation: 'low',
        background: 'observatory',
        filtering: 'anisotropic',
        colorMode: 'normal',
        crispFocusedTerminal: false,
      },
      grids: ['%1 149x54', '%2 80x24'],
    });
  });

  it('hands back the sampled frames and empties the buffer', () => {
    installApp([]);
    const frames = [[1, 0, 0.4, 9, 0, 0]];
    testWindow.__questProbe = { frames };
    expect(pageExpression('drain')).toMatchObject({ frames, panes: 0, paints: {} });
    expect(testWindow.__questProbe).toMatchObject({ frames: [] });
  });

  it('counts each pane paints a second and leaves out a pane that cannot report them', () => {
    const streams = [
      { id: '%1', cols: 149, rows: 54, damage: damage(10, 2) },
      { id: '%2', cols: 80, rows: 24, damage: damage(4, 0) },
      { id: '%3', cols: 80, rows: 24, damage: null },
    ];
    installApp(streams);
    testWindow.__questProbe = { frames: [] };
    pageExpression('drain');
    streams[0].damage = damage(12, 3);
    const sample = pageExpression('drain') as { paints: Record<string, number>; grids: string };
    expect(sample.paints).toEqual({ '%1': 3, '%2': 0 });
    expect(sample.grids).toBe('%1 149x54 %2 80x24 %3 80x24');
  });
});
