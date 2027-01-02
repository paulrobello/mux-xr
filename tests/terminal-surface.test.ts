import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { inflate } from 'pako';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { injectInlineImageDecoder } from '../src/terminal/terminal-images';
import {
  CellBorderUpdateSchema,
  ClientMessageSchema,
  ConnectedSchema,
  CwdChangedSchema,
  ErrorSchema,
  InlineImageSchema,
  OutputSchema,
  RefreshSchema,
  ResizeSchema,
  ScreenClearedSchema,
  ServerMessageSchema,
  ShutdownSchema,
} from '../src/terminal/vendor/terminal_pb';

const fakeWrites: Uint8Array[] = [];
const fakeResets: number[] = [];
const fakeCells: unknown[] = [];
const paintStyles: string[] = [];
const paintTextStyles: string[] = [];
const selectionCalls: Array<{ col: number; row: number; length: number }> = [];
let selectionText = '';
let selectionClears = 0;
let fakeViewportY = 0;
let selectionChanged: (() => void) | undefined;
let fakeMarker: { line: number; dispose(): void } | undefined;
let fakeBufferType = 'normal';
// When set, write callbacks wait here as xterm's parse queue would.
let deferredWrites: Array<() => void> | null = null;
function basicFakeCell(chars: string): Record<string, unknown> {
  return {
    getWidth: () => 1,
    getChars: () => chars,
    isInverse: () => 0,
    isFgRGB: () => false,
    isFgPalette: () => false,
    getFgColor: () => 0,
    isBgRGB: () => false,
    isBgPalette: () => false,
    getBgColor: () => 0,
    isBold: () => 0,
    isItalic: () => 0,
    isUnderline: () => 0,
  };
}
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    public buffer = {
      active: {
        get type() {
          return fakeBufferType;
        },
        get viewportY() {
          return fakeViewportY;
        },
        baseY: 0,
        cursorY: 0,
        cursorX: 0,
        getNullCell: () => ({}),
        getLine: () =>
          fakeCells.length ? { getCell: (index: number) => fakeCells[index] } : undefined,
      },
      normal: {
        get type() {
          return fakeBufferType;
        },
        get viewportY() {
          return fakeViewportY;
        },
        baseY: 0,
        cursorY: 0,
        cursorX: 0,
        getNullCell: () => ({}),
        getLine: () =>
          fakeCells.length ? { getCell: (index: number) => fakeCells[index] } : undefined,
      },
    };
    public options = { cursorBlink: false };
    public open(): void {}
    public attachCustomKeyEventHandler(): void {}
    public resize(): void {}
    public reset(): void {
      fakeResets.push(1);
    }
    public select(col: number, row: number, length: number): void {
      selectionCalls.push({ col, row, length });
    }
    public getSelection(): string {
      return selectionText;
    }
    public hasSelection(): boolean {
      return selectionText.length > 0;
    }
    public onSelectionChange(listener: () => void): void {
      selectionChanged = listener;
    }
    public registerMarker(): typeof fakeMarker {
      return fakeMarker;
    }
    public clearSelection(): void {
      selectionClears += 1;
      selectionText = '';
      selectionChanged?.();
    }
    public write(data: Uint8Array, callback?: () => void): void {
      fakeWrites.push(data);
      if (deferredWrites && callback) deferredWrites.push(callback);
      else callback?.();
    }
    public focus(): void {}
    public blur(): void {}
    public dispose(): void {}
  },
}));

class MockSocket {
  static readonly OPEN = 1;
  static readonly CONNECTING = 0;
  static instances: MockSocket[] = [];
  readonly readyState = 0;
  readonly sent: ArrayBuffer[] = [];
  binaryType = '';
  onopen?: () => void;
  onmessage?: (event: { data: ArrayBuffer }) => void;
  onerror?: () => void;
  onclose?: () => void;
  constructor(readonly url: string) {
    MockSocket.instances.push(this);
  }
  send(data: ArrayBuffer): void {
    this.sent.push(data);
  }
  close(): void {
    this.onclose?.();
  }
  open(): void {
    (this as { readyState: number }).readyState = MockSocket.OPEN;
    this.onopen?.();
  }
  message(data: ArrayBuffer): void {
    this.onmessage?.({ data });
  }
  closeSilently(): void {
    this.onclose?.();
  }
}

function frame(message: unknown): ArrayBuffer {
  const payload = toBinary(ServerMessageSchema, message as never);
  const result = new Uint8Array(payload.length + 1);
  result.set(payload, 1);
  return result.buffer;
}
function pane(id = '3') {
  return {
    id,
    workspaceId: 'w',
    workspaceName: 'W',
    sessionId: 's',
    sessionName: 'S',
    windowId: 'win',
    windowName: 'Win',
    title: 'Pane',
    cols: 80,
    rows: 24,
  };
}

beforeEach(() => {
  fakeWrites.length = 0;
  fakeResets.length = 0;
  fakeCells.length = 0;
  paintStyles.length = 0;
  paintTextStyles.length = 0;
  selectionCalls.length = 0;
  selectionText = '';
  selectionClears = 0;
  fakeViewportY = 0;
  selectionChanged = undefined;
  fakeMarker = undefined;
  fakeBufferType = 'normal';
  deferredWrites = null;
  MockSocket.instances.length = 0;
  (globalThis as Record<string, unknown>).WebSocket = MockSocket;
  (globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) =>
      tag === 'canvas'
        ? {
            width: 0,
            height: 0,
            style: {},
            getContext: () => ({
              fillRect: vi.fn(),
              fillText: vi.fn(() => paintTextStyles.push(paintStyles.at(-1) ?? '')),
              setTransform: vi.fn(),
              strokeRect: vi.fn(),
              set fillStyle(value: string) {
                paintStyles.push(value);
              },
              drawImage: vi.fn(),
              set strokeStyle(_value: string) {},
              set font(_value: string) {},
              set textBaseline(_value: string) {},
            }),
          }
        : { style: {}, remove: vi.fn() },
    body: { append: vi.fn() },
  };
  (globalThis as Record<string, unknown>).window = { location: { href: 'http://localhost/' } };
});

describe('terminal surface lifecycle', () => {
  it('reports focus without moving DOM focus when asked', async () => {
    const { Terminal } = await import('@xterm/xterm');
    const focus = vi.spyOn(Terminal.prototype, 'focus');
    const blur = vi.spyOn(Terminal.prototype, 'blur');
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.focus(true, false);
    surface.focus(false, false);
    expect(focus).not.toHaveBeenCalled();
    expect(blur).not.toHaveBeenCalled();
    surface.focus(true);
    surface.focus(false);
    expect(focus).toHaveBeenCalledOnce();
    expect(blur).toHaveBeenCalledOnce();
    surface.dispose();
  });

  it('writes connected seed before subsequent output and gates input on handshake', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    const ws = MockSocket.instances[0];
    expect(surface.sendText('before')).toBe(false);
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'connected',
            value: create(ConnectedSchema, {
              cols: 80,
              rows: 24,
              initialScreen: new TextEncoder().encode('seed'),
            }),
          },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    expect(surface.sendText('after')).toBe(true);
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'output',
            value: create(OutputSchema, { data: new TextEncoder().encode('delta') }),
          },
        }),
      ),
    );
    expect(fakeResets.length).toBe(1);
    expect(new TextDecoder().decode(fakeWrites[0])).toBe('seed');
    expect(new TextDecoder().decode(fakeWrites[1])).toBe('delta');
  });

  it('does not open duplicate sockets while connecting and ignores stale callbacks', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    surface.connect();
    expect(MockSocket.instances).toHaveLength(1);
    const first = MockSocket.instances[0];
    vi.useFakeTimers();
    first.closeSilently();
    vi.advanceTimersByTime(500);
    expect(MockSocket.instances).toHaveLength(2);
    const second = MockSocket.instances[1];
    first.onmessage?.({
      data: frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    });
    expect(surface.status).toBe('connecting');
    second.open();
    second.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    first.closeSilently();
    expect(surface.status).toBe('connected');
    vi.useRealTimers();
  });

  it('pauses retries without clearing the rendered view and reconnects explicitly', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    const originalWidth = surface.canvas.width;
    surface.connect();
    const first = MockSocket.instances[0];
    first.closeSilently();
    surface.disconnect();
    expect(surface.status).toBe('paused');
    first.open();
    expect(surface.status).toBe('paused');
    expect(surface.canvas.width).toBe(originalWidth);
    expect(surface.sendText('paused')).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(MockSocket.instances).toHaveLength(1);
    surface.connect();
    expect(MockSocket.instances).toHaveLength(2);
    expect(surface.status).toBe('connecting');
    surface.dispose();
    vi.useRealTimers();
  });

  it('coalesces output paints while preserving every terminal write', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    vi.runAllTimers();
    const revision = surface.revision;
    fakeCells.push(basicFakeCell('a'));
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'output',
            value: create(OutputSchema, { data: new TextEncoder().encode('a') }),
          },
        }),
      ),
    );
    fakeCells[0] = basicFakeCell('b');
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'output',
            value: create(OutputSchema, { data: new TextEncoder().encode('b') }),
          },
        }),
      ),
    );
    expect(surface.revision).toBe(revision);
    expect(fakeWrites).toHaveLength(2);
    vi.runAllTimers();
    expect(surface.revision).toBe(revision + 1);
    surface.dispose();
    vi.useRealTimers();
  });

  it('tracks the cwd and its OSC 7 host from connect and OSC 7 changes', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    expect(surface.cwd).toBeNull();
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'connected',
            value: create(ConnectedSchema, { cols: 80, rows: 24, cwd: '/Users/me/repo' }),
          },
        }),
      ),
    );
    expect(surface.cwd).toBe('/Users/me/repo');
    expect(surface.cwdHost).toBeNull();
    const change = (newCwd: string, hostname?: string) =>
      ws.message(
        frame(
          create(ServerMessageSchema, {
            message: { case: 'cwdChanged', value: create(CwdChangedSchema, { newCwd, hostname }) },
          }),
        ),
      );
    change('/Users/me/other');
    expect(surface.cwd).toBe('/Users/me/other');
    expect(surface.cwdHost).toBeNull();
    change('/home/me/remote', 'build-box');
    expect(surface.cwd).toBe('/home/me/remote');
    expect(surface.cwdHost).toBe('build-box');
    change('relative', 'build-box');
    expect(surface.cwd).toBeNull();
    expect(surface.cwdHost).toBeNull();
    // Core 0.81 streamers send the cwd's OSC 7 hostname in the handshake.
    const connect = (cwd: string, cwdHostname?: string) =>
      ws.message(
        frame(
          create(ServerMessageSchema, {
            message: {
              case: 'connected',
              value: create(ConnectedSchema, { cols: 80, rows: 24, cwd, cwdHostname }),
            },
          }),
        ),
      );
    connect('/home/me/remote', 'build-box');
    expect(surface.cwd).toBe('/home/me/remote');
    expect(surface.cwdHost).toBe('build-box');
    connect('relative', 'build-box');
    expect(surface.cwdHost).toBeNull();
    expect(surface.paneCreateAllowed).toBeUndefined();
    for (const paneCreateAllowed of [false, true]) {
      ws.message(
        frame(
          create(ServerMessageSchema, {
            message: {
              case: 'connected',
              value: create(ConnectedSchema, { cols: 80, rows: 24, paneCreateAllowed }),
            },
          }),
        ),
      );
      expect(surface.paneCreateAllowed).toBe(paneCreateAllowed);
    }
    surface.dispose();
  });

  it('passes streamed damage to the painter and full-scans damage-less frames', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    const connected = frame(
      create(ServerMessageSchema, {
        message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
      }),
    );
    const output = (damage?: { generation: bigint; rows: [number, number] }) =>
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'output',
            value: create(OutputSchema, {
              data: new TextEncoder().encode('x'),
              ...(damage && {
                damageGeneration: damage.generation,
                damage: [{ startRow: damage.rows[0], endRow: damage.rows[1] }],
              }),
            }),
          },
        }),
      );
    ws.message(connected);
    vi.runAllTimers();
    const stats = surface.damageStats as NonNullable<typeof surface.damageStats>;
    const scans = () => ({ full: stats.fullScans, damage: stats.damageScans });
    ws.message(output({ generation: 5n, rows: [3, 4] }));
    vi.runAllTimers();
    const hinted = scans();
    ws.message(output({ generation: 6n, rows: [3, 3] }));
    vi.runAllTimers();
    expect(scans()).toEqual({ full: hinted.full, damage: hinted.damage + 1 });
    // A lagged viewer's resync frame carries no damage, so the next paint scans everything.
    ws.message(output());
    vi.runAllTimers();
    expect(scans()).toEqual({ full: hinted.full + 1, damage: hinted.damage + 1 });
    // A fresh connection forgets the generation, so an older one is not refused.
    ws.message(connected);
    vi.runAllTimers();
    ws.message(output({ generation: 1n, rows: [0, 0] }));
    vi.runAllTimers();
    expect(stats.rejectedHints).toBe(0);
    surface.dispose();
    vi.useRealTimers();
  });

  it('full-scans output that was still queued when the grid resized', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    vi.runAllTimers();
    const output = (generation: bigint) =>
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'output',
            value: create(OutputSchema, {
              data: new TextEncoder().encode('x'),
              damageGeneration: generation,
              damage: [{ startRow: 2, endRow: 2 }],
            }),
          },
        }),
      );
    const stats = surface.damageStats as NonNullable<typeof surface.damageStats>;
    ws.message(output(1n));
    vi.runAllTimers();
    const hinted = stats.damageScans;
    deferredWrites = [];
    ws.message(output(2n));
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'resize', value: create(ResizeSchema, { cols: 40, rows: 24 }) },
        }),
      ),
    );
    vi.runAllTimers();
    const fullScans = stats.fullScans;
    const unhinted = stats.fullScanReasons.unhinted ?? 0;
    // The queued chunk's hint addresses the old grid; once parsed it must not be trusted.
    for (const callback of deferredWrites.splice(0)) callback();
    vi.runAllTimers();
    expect(stats.fullScans).toBe(fullScans + 1);
    expect(stats.damageScans).toBe(hinted);
    expect(stats.fullScanReasons.unhinted).toBe(unhinted + 1);
    deferredWrites = null;
    surface.dispose();
    vi.useRealTimers();
  });

  it('flushes queued output from the XR frame without waiting for a browser frame', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    fakeCells.push(basicFakeCell('flush'));
    const revision = surface.revision;
    surface.flush?.();
    expect(surface.revision).toBe(revision + 1);
    vi.advanceTimersByTime(16);
    expect(surface.revision).toBe(revision + 1);
    surface.dispose();
    vi.useRealTimers();
  });

  it('stops retrying after a malformed frame and clears the bounded error on retry', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    const first = MockSocket.instances[0];
    first.open();
    first.message(new ArrayBuffer(1));
    expect(surface.status).toBe('error');
    expect(surface.error).toContain('decode failed');
    expect(surface.error?.length).toBeLessThanOrEqual(256);
    vi.advanceTimersByTime(10_000);
    expect(MockSocket.instances).toHaveLength(1);
    surface.connect();
    expect(surface.error).toBeNull();
    expect(surface.status).toBe('connecting');
    surface.dispose();
    vi.useRealTimers();
  });

  it('keeps retrying after repeated connection failures until a later connection recovers', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    for (let attempt = 0; attempt < 9; attempt += 1) {
      MockSocket.instances.at(-1)?.closeSilently();
      vi.advanceTimersByTime(5000);
    }
    expect(MockSocket.instances.length).toBeGreaterThan(8);
    const recovered = MockSocket.instances.at(-1);
    recovered?.open();
    recovered?.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    surface.dispose();
    vi.useRealTimers();
  });

  it('keeps the stream open and shows an input_dropped error to the user', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://inputdrop.test/streams', pane('11'));
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'error',
            value: create(ErrorSchema, {
              code: 'input_dropped',
              message: 'input dropped: queue full, retry later',
            }),
          },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    expect(surface.error).toContain('input_dropped');
    // Repeats within the notice window stay bounded, and the notice clears itself.
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'error',
            value: create(ErrorSchema, {
              code: 'input_dropped',
              message: 'input dropped: queue full, retry later',
            }),
          },
        }),
      ),
    );
    expect(surface.error).toContain('input_dropped');
    vi.advanceTimersByTime(9000);
    expect(surface.error).toBeNull();
    expect(surface.status).toBe('connected');
    // Still connected: the same socket receives a later resize untouched.
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'resize', value: create(ResizeSchema, { cols: 100, rows: 30 }) },
        }),
      ),
    );
    expect(surface.cols).toBe(100);
    expect(surface.status).toBe('connected');
    surface.dispose();
    vi.useRealTimers();
  });

  it('still stops the stream for error codes other than input_dropped', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://inputdrop.test/streams', pane('12'));
    surface.connect();
    const sock = MockSocket.instances[0];
    sock.open();
    sock.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    sock.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'error',
            value: create(ErrorSchema, { code: 'bad_session', message: 'unknown session' }),
          },
        }),
      ),
    );
    expect(surface.status).toBe('error');
    expect(surface.error).toContain('bad_session');
    surface.dispose();
    vi.useRealTimers();
  });

  it('places connected graphics replay and filters frames by pane attribution', async () => {
    injectInlineImageDecoder(
      async (f) => ({ tag: `src-${f.imageId}` }) as unknown as CanvasImageSource,
    );
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://images.test/streams', pane('11'));
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    const imageFrame = (imageId: bigint, paneId: number | undefined) =>
      create(InlineImageSchema, {
        imageId,
        format: 'png',
        width: 4,
        height: 4,
        data: new Uint8Array([1, 2, 3, 4]),
        col: 0,
        row: 0,
        paneId,
      });
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'connected',
            value: create(ConnectedSchema, {
              cols: 80,
              rows: 24,
              graphics: [imageFrame(1n, 11), imageFrame(2n, 99)],
            }),
          },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    await vi.waitFor(() => expect(surface.imageCount).toBe(1));
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'inlineImage', value: imageFrame(3n, 11) },
        }),
      ),
    );
    await vi.waitFor(() => expect(surface.imageCount).toBe(2));
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'inlineImage', value: imageFrame(4n, 99) },
        }),
      ),
    );
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'inlineImage',
            value: create(InlineImageSchema, {
              imageId: 5n,
              format: 'png',
              width: 4,
              height: 4,
              data: new Uint8Array([1]),
              col: 0,
              row: 0,
              pane: 'pane-11',
            }),
          },
        }),
      ),
    );
    await vi.waitFor(() => expect(surface.imageCount).toBe(3));
    surface.dispose();
    vi.useRealTimers();
  });

  it('replaces images on a refresh reply and clears them on a screen clear', async () => {
    injectInlineImageDecoder(async () => ({ tag: 'src' }) as unknown as CanvasImageSource);
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://images.test/streams', pane('12'));
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    const imageFrame = (imageId: bigint) =>
      create(InlineImageSchema, {
        imageId,
        format: 'png',
        width: 4,
        height: 4,
        data: new Uint8Array([1, 2, 3, 4]),
        col: 0,
        row: 0,
      });
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'inlineImage', value: imageFrame(1n) },
        }),
      ),
    );
    await vi.waitFor(() => expect(surface.imageCount).toBe(1));
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'refresh',
            value: create(RefreshSchema, { cols: 80, rows: 24, screenContent: new Uint8Array(0) }),
          },
        }),
      ),
    );
    expect(surface.imageCount).toBe(0);
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'inlineImage', value: imageFrame(9n) },
        }),
      ),
    );
    await vi.waitFor(() => expect(surface.imageCount).toBe(1));
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'screenCleared',
            value: create(ScreenClearedSchema, {
              includeScrollback: false,
              linesDropped: 0n,
              screenTopRow: 0n,
              alternate: false,
            }),
          },
        }),
      ),
    );
    expect(surface.imageCount).toBe(0);
    surface.dispose();
    vi.useRealTimers();
  });

  it('drops undecodable images and keeps the stream open', async () => {
    injectInlineImageDecoder(async () => {
      throw new Error('bad image');
    });
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://images.test/streams', pane('13'));
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'inlineImage',
            value: create(InlineImageSchema, {
              imageId: 1n,
              format: 'png',
              width: 4,
              height: 4,
              data: new Uint8Array([1, 2]),
              col: 0,
              row: 0,
            }),
          },
        }),
      ),
    );
    await vi.waitFor(() => expect(surface.imageCount).toBe(0));
    expect(surface.status).toBe('connected');
    surface.dispose();
    vi.useRealTimers();
  });

  it('keeps the stream open and shows a payload_too_large error to the user', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://inputdrop.test/streams', pane('21'));
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'error',
            value: create(ErrorSchema, {
              code: 'payload_too_large',
              message: 'paste over 256 KiB dropped',
            }),
          },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    expect(surface.error).toContain('payload_too_large');
    // The same socket keeps working: a later resize applies untouched.
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'resize', value: create(ResizeSchema, { cols: 100, rows: 30 }) },
        }),
      ),
    );
    expect(surface.cols).toBe(100);
    expect(surface.status).toBe('connected');
    surface.dispose();
    vi.useRealTimers();
  });

  it('surfaces the shutdown reason when the stream ends', async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://inputdrop.test/streams', pane('22'));
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'shutdown',
            value: create(ShutdownSchema, { reason: 'mux connection lost' }),
          },
        }),
      ),
    );
    expect(surface.status).toBe('exited');
    expect(surface.error).toBe('mux connection lost');
    surface.dispose();
    vi.useRealTimers();
  });

  it('sends session ids in the streamer-allowed form', async () => {
    const { paneWebSocketURL } = await import('../src/terminal/surface');
    for (const id of ['0', '1', '7', '42', '007', '999999999']) {
      const url = new URL(paneWebSocketURL('http://s.test/streams', `pane-${id}`));
      expect(url.searchParams.get('session')).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    }
    expect(
      new URL(paneWebSocketURL('http://s.test/streams', '%3')).searchParams.get('session'),
    ).toBe('pane-3');
  });

  it('rejects resize while disconnected or read-only and normalizes pane URL', async () => {
    const { createTerminalSurface, paneWebSocketURL } = await import('../src/terminal/surface');
    expect(paneWebSocketURL('http://127.0.0.1:9', '%3')).toContain('session=pane-3');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.resizeGrid(100, 30);
    expect(surface.cols).toBe(80);
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'connected',
            value: create(ConnectedSchema, { cols: 80, rows: 24, readonly: true }),
          },
        }),
      ),
    );
    expect(surface.sendText('no')).toBe(false);
    surface.resizeGrid(100, 30);
    expect(surface.cols).toBe(80);
    surface.dispose();
  });

  it('validates resize requests and adopts only the server echo', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    expect(surface.resizeGrid(Number.NaN, 30)).toBe(false);
    expect(surface.resizeGrid(100, 1)).toBe(false);
    expect(surface.cols).toBe(80);
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    expect(surface.canResizeGrid).toBe(true);
    expect(surface.resizeGrid(100, 30)).toBe(true);
    // The connect-time cell-border declaration rides in `sent[0]`; the resize request follows.
    expect(ws.sent).toHaveLength(2);
    expect(surface.cols).toBe(80);
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'resize', value: create(ResizeSchema, { cols: 100, rows: 30 }) },
        }),
      ),
    );
    expect([surface.cols, surface.rows]).toEqual([100, 30]);
    surface.dispose();
  });

  it('supersamples at capped density without changing logical terminal size', async () => {
    Object.assign(window, { devicePixelRatio: 3 });
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    expect(surface.canvas.width).toBe(1760);
    expect(surface.canvas.height).toBe(1008);
    expect(surface.canvas.style.width).toBe('880px');
    expect(surface.canvas.style.height).toBe('504px');
    expect([surface.cols, surface.rows]).toEqual([80, 24]);
    surface.dispose();
  });

  it('paints public RGB/palette cell colors and inverse text', async () => {
    fakeCells.push({
      getWidth: () => 1,
      isInverse: () => 1,
      isFgRGB: () => true,
      isFgPalette: () => false,
      getFgColor: () => 0x112233,
      isBgRGB: () => false,
      isBgPalette: () => true,
      getBgColor: () => 1,
      isBold: () => 0,
      isItalic: () => 0,
      isDim: () => 0,
      isUnderline: () => 1,
      getChars: () => 'X',
    });
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.setColorMode('original');
    expect(paintStyles).toContain('rgb(17,34,51)');
    expect(paintStyles).toContain('#cd0000');
    expect(paintTextStyles).toContain('#cd0000');
    surface.dispose();
  });

  it('repaints and notifies subscribers when the color mode changes', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    const revisions: number[] = [];
    surface.subscribe(() => revisions.push(surface.revision));
    surface.setColorMode('monochrome');
    expect(revisions).toEqual([1]);
    expect(surface.revision).toBe(1);
    surface.setColorMode('monochrome');
    expect(revisions).toHaveLength(1);
    surface.dispose();
  });

  it('isolates a throwing subscriber: later listeners run, the status holds and the error is logged', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    const socket = MockSocket.instances[0];
    socket.open();
    surface.subscribe(() => {
      throw new Error('consumer bug');
    });
    const seen: string[] = [];
    surface.subscribe(() => seen.push(surface.status));
    socket.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, {}) },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    expect(surface.error).toBeNull();
    expect(seen).toContain('connected');
    expect(consoleError).toHaveBeenCalledWith(
      '[mux-xr] terminal surface listener failed',
      expect.any(Error),
    );
    surface.dispose();
    consoleError.mockRestore();
  });
});

describe('terminal color modes', () => {
  it('maps ANSI 256 colors and keeps comfort and monochrome readable', async () => {
    const { terminalColor } = await import('../src/terminal/colors');
    expect(terminalColor('original', false, true, 196, '#000')).toBe('#ff0000');
    expect(terminalColor('original', false, true, 46, '#000')).toBe('#00ff00');
    expect(terminalColor('original', false, true, 232, '#000')).toBe('#080808');
    expect(terminalColor('original', false, true, 255, '#000')).toBe('#eeeeee');
    expect(terminalColor('comfort', true, false, 0x0000ff, '#000')).not.toBe('#0000ff');
    expect(terminalColor('monochrome', true, false, 0x0000ff, '#000')).toBe('#787878');
    for (const mode of ['comfort', 'original', 'monochrome'] as const) {
      expect(terminalColor(mode, false, true, 0, '#05070b', false, true)).toBe('#000000');
      expect(terminalColor(mode, true, false, 0, '#05070b', false, true)).toBe(
        mode === 'original' ? 'rgb(0,0,0)' : '#000000',
      );
    }
  });

  it('turns blue foregrounds into readable muted teal while preserving original colors', async () => {
    const { terminalColor } = await import('../src/terminal/colors');
    const parse = (color: string): [number, number, number] => {
      const channels = color.slice(1).match(/../g);
      if (!channels) throw new Error(`Invalid color: ${color}`);
      return channels.map((channel) => Number.parseInt(channel, 16)) as [number, number, number];
    };
    expect(terminalColor('original', false, true, 4, '#000')).toBe('#0000ee');
    expect(terminalColor('original', false, true, 12, '#000')).toBe('#5c5cff');
    expect(terminalColor('original', true, false, 0x0000ff, '#000')).toBe('rgb(0,0,255)');
    for (let index = 0; index < 256; index += 1)
      expect(terminalColor('comfort', false, true, index, '#000')).toMatch(/^#[0-9a-f]{6}$/i);
    const blue = parse(terminalColor('comfort', false, true, 4, '#000'));
    const brightBlue = parse(terminalColor('comfort', false, true, 12, '#000'));
    expect(brightBlue[1]).toBeGreaterThan(blue[1]);
    for (const [isRgb, value] of [
      [false, 4],
      [false, 12],
      [true, 0x0000ff],
    ] as const) {
      const [red, green, blue] = parse(terminalColor('comfort', isRgb, !isRgb, value, '#000'));
      expect(green).toBeGreaterThan(red);
      expect(Math.abs(green - blue)).toBeLessThanOrEqual(16);
      expect(blue - red).toBeLessThan(40);
      expect(0.2126 * red + 0.7152 * green + 0.0722 * blue).toBeGreaterThan(140);
    }
    const monochromeForeground = terminalColor('monochrome', false, false, 0, '#d8e1ef');
    expect(monochromeForeground.slice(1, 3)).toBe(monochromeForeground.slice(3, 5));
    expect(monochromeForeground.slice(3, 5)).toBe(monochromeForeground.slice(5, 7));
    expect(terminalColor('monochrome', false, false, 0, '#070707', false, true)).toBe('#070707');
  });

  it('snaps a wide-character continuation cell to the complete glyph', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    fakeCells.push(
      { ...basicFakeCell('界'), getWidth: () => 2 },
      { ...basicFakeCell(''), getWidth: () => 0 },
    );
    surface.beginSelection?.({ col: 1, row: 0 });
    expect(selectionCalls[0]).toEqual({ col: 0, row: 0, length: 1 });
    surface.dispose();
  });

  it('clears native selection events without recursively clearing again', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    selectionText = 'text';
    surface.beginSelection?.({ col: 0, row: 0 });
    surface.clearSelection?.();
    expect(selectionClears).toBe(1);
    expect(surface.getSelectionText?.()).toBe('');
    surface.dispose();
  });

  it('tracks a marker through buffer trimming and rejects a trimmed-away anchor', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    fakeViewportY = 4;
    selectionText = 'text';
    fakeMarker = {
      line: 7,
      dispose() {
        this.line = -1;
      },
    };
    surface.beginSelection?.({ col: 2, row: 3 });
    fakeMarker.line = 5;
    surface.updateSelection?.({ col: 6, row: 4 });
    expect(selectionCalls.at(-1)).toEqual({ col: 2, row: 5, length: 245 });
    fakeMarker.line = -1;
    expect(surface.getSelectionText?.()).toBe('');
    surface.dispose();
  });

  it('rejects selection after the active buffer is replaced', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    selectionText = 'old text';
    surface.beginSelection?.({ col: 2, row: 3 });
    fakeBufferType = 'alternate';
    surface.updateSelection?.({ col: 6, row: 4 });
    expect(surface.getSelectionText?.()).toBe('');
    expect(selectionCalls).toHaveLength(1);
    surface.dispose();
  });

  it('selects inclusive reverse ranges, preserves live output, and invalidates on reset and resize', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    selectionText = '界\nwrapped';
    expect(surface.beginSelection?.({ col: 3, row: 2 })).toBe(true);
    surface.updateSelection?.({ col: 1, row: 0 });
    expect(selectionCalls).toEqual([
      { col: 3, row: 2, length: 1 },
      { col: 1, row: 0, length: 163 },
    ]);
    expect(surface.getSelectionText?.()).toBe('界\nwrapped');
    expect(selectionClears).toBe(0);
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    expect(selectionClears).toBeGreaterThan(0);
    expect(surface.beginSelection?.({ col: 0, row: 0 })).toBe(true);
    fakeViewportY = 5;
    surface.updateSelection?.({ col: 1, row: 1 });
    expect(selectionCalls.at(-1)).toEqual({ col: 0, row: 0, length: 482 });
    const clearsBeforeOutput = selectionClears;
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'output',
            value: create(OutputSchema, { data: new TextEncoder().encode('live') }),
          },
        }),
      ),
    );
    expect(selectionClears).toBe(clearsBeforeOutput);
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'resize', value: create(ResizeSchema, { cols: 90, rows: 24 }) },
        }),
      ),
    );
    expect(selectionClears).toBeGreaterThan(1);
    surface.disconnect();
    expect(surface.beginSelection?.({ col: 2, row: 1 })).toBe(true);
    surface.updateSelection?.({ col: 3, row: 1 });
    surface.dispose();
  });
});

describe('cell border declaration', () => {
  it('declares the feature list after connect, applies snapshots, and re-declares on resize', async () => {
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://127.0.0.1:9', pane());
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    const decode = (data: ArrayBuffer) =>
      fromBinary(ClientMessageSchema, new Uint8Array(data).slice(1));
    expect(ws.sent.map((data: ArrayBuffer) => decode(data).message.case).join(',')).toBe(
      'cellBorderSupport',
    );
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: {
            case: 'cellBorders',
            value: create(CellBorderUpdateSchema, { sets: [], rows: [] }),
          },
        }),
      ),
    );
    expect(surface.status).toBe('connected');
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'resize', value: create(ResizeSchema, { cols: 100, rows: 30 }) },
        }),
      ),
    );
    expect(ws.sent.map((data: ArrayBuffer) => decode(data).message.case).join(',')).toBe(
      'cellBorderSupport,cellBorderSupport',
    );
    surface.dispose();
  });
});

describe('oversize payload chunking', () => {
  // Client frames over 256 bytes ride zlib-compressed behind a 1-byte flag; undo both.
  const decode = (data: ArrayBuffer) => {
    const bytes = new Uint8Array(data);
    return fromBinary(
      ClientMessageSchema,
      bytes[0] === 1 ? inflate(bytes.slice(1)) : bytes.slice(1),
    );
  };
  const connectSurface = async () => {
    vi.useFakeTimers();
    const { createTerminalSurface } = await import('../src/terminal/surface');
    const surface = createTerminalSurface('http://inputdrop.test/streams', pane('21'));
    surface.connect();
    const ws = MockSocket.instances[0];
    ws.open();
    ws.message(
      frame(
        create(ServerMessageSchema, {
          message: { case: 'connected', value: create(ConnectedSchema, { cols: 80, rows: 24 }) },
        }),
      ),
    );
    return { surface, ws };
  };

  it('sends an oversize paste as successive messages under the 256 KiB cap', async () => {
    const { surface, ws } = await connectSurface();
    const encoder = new TextEncoder();
    const text = ('p'.repeat(4095) + '\n').repeat(96);
    expect(encoder.encode(text).length).toBeGreaterThan(256 * 1024);
    ws.sent.length = 0;
    expect(surface.paste(text)).toBe(true);
    const messages = ws.sent.map((data: ArrayBuffer) => decode(data).message);
    expect(messages.every((m) => m.case === 'paste')).toBe(true);
    const contents = messages.map((m) => (m.case === 'paste' ? m.value.content : ''));
    for (const content of contents) {
      expect(encoder.encode(content).length).toBeLessThanOrEqual(256 * 1024);
    }
    expect(contents.join('')).toBe(text);
    surface.dispose();
    vi.useRealTimers();
  });

  it('sends composed input over 64 KiB as successive messages under the 64 KiB cap', async () => {
    const { surface, ws } = await connectSurface();
    const encoder = new TextEncoder();
    const text = 'x'.repeat(100_000);
    expect(encoder.encode(text).length).toBeGreaterThan(64 * 1024);
    ws.sent.length = 0;
    expect(surface.sendText(text)).toBe(true);
    const messages = ws.sent.map((data: ArrayBuffer) => decode(data).message);
    expect(messages.every((m) => m.case === 'input')).toBe(true);
    // Input.data rides the wire as bytes; the streamer cap counts these bytes.
    const datas = messages.map((m) => (m.case === 'input' ? m.value.data : new Uint8Array()));
    for (const data of datas) {
      expect(data.length).toBeLessThanOrEqual(64 * 1024);
    }
    const merged = new Uint8Array(datas.reduce((n, d) => n + d.length, 0));
    let offset = 0;
    for (const part of datas) {
      merged.set(part, offset);
      offset += part.length;
    }
    expect(new TextDecoder().decode(merged)).toBe(text);
    surface.dispose();
    vi.useRealTimers();
  });
});
