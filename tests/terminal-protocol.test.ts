import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { deflate } from 'pako';
import { describe, expect, it } from 'vitest';
import {
  chunkUtf8ByBytes,
  createInputMessage,
  createPasteMessage,
  decodeServerMessage,
  encodeClientMessage,
  MAX_INPUT_PAYLOAD_BYTES,
  MAX_PASTE_PAYLOAD_BYTES,
  sanitizePasteContent,
  terminalKeyLabel,
} from '../src/terminal/protocol';
import { paneWebSocketURL, terminalKeyBytes } from '../src/terminal/surface';
import {
  ClientMessageSchema,
  ConnectedSchema,
  InlineImageSchema,
  InputSchema,
  ScreenClearedSchema,
  ServerMessageSchema,
  ShellIntegrationEventSchema,
} from '../src/terminal/vendor/terminal_pb';

describe('terminal protocol framing', () => {
  function screenFrame(screen: Uint8Array, compressed: boolean): ArrayBuffer {
    const message = create(ServerMessageSchema, {
      message: {
        case: 'connected',
        value: create(ConnectedSchema, { cols: 149, rows: 54, initialScreen: screen }),
      },
    });
    const payload = toBinary(ServerMessageSchema, message);
    const bytes = compressed ? deflate(payload) : payload;
    const frame = new Uint8Array(bytes.length + 1);
    frame[0] = compressed ? 1 : 0;
    frame.set(bytes, 1);
    return frame.buffer;
  }

  it.each([false, true])('accepts a large scrollback seed with compression=%s', (compressed) => {
    const screen = new TextEncoder().encode('monitor output\r\n'.repeat(180_000));
    const message = decodeServerMessage(screenFrame(screen, compressed));
    expect(message.message.case).toBe('connected');
    if (message.message.case !== 'connected') throw new Error('expected connected');
    const actual = message.message.value.initialScreen;
    if (!actual) throw new Error('missing initial screen');
    expect(Buffer.from(actual).equals(Buffer.from(screen))).toBe(true);
  });

  it('accepts a compressed seed above the former 256 KiB wire limit', () => {
    const screen = new Uint8Array(512 * 1024);
    let state = 123456789;
    for (let index = 0; index < screen.length; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      screen[index] = state & 255;
    }
    const frame = screenFrame(screen, true);
    expect(frame.byteLength).toBeGreaterThan(256 * 1024);
    const message = decodeServerMessage(frame);
    if (message.message.case !== 'connected') throw new Error('expected connected');
    const actual = message.message.value.initialScreen;
    if (!actual) throw new Error('missing initial screen');
    expect(Buffer.from(actual).equals(Buffer.from(screen))).toBe(true);
  });

  it.each([false, true])('retains the hard 9 MiB bound with compression=%s', (compressed) => {
    const limit = 9 * 1024 * 1024;
    const overhead = screenFrame(new Uint8Array(limit), false).byteLength - 1 - limit;
    const accepted = screenFrame(new Uint8Array(limit - overhead), compressed);
    const decoded = decodeServerMessage(accepted);
    if (decoded.message.case !== 'connected') throw new Error('expected connected');
    expect(decoded.message.value.initialScreen?.length).toBe(limit - overhead);
    expect(() =>
      decodeServerMessage(screenFrame(new Uint8Array(limit - overhead + 1), compressed)),
    ).toThrow(/payload too large/i);
  });

  it('round-trips an uncompressed client input through generated protobuf', () => {
    const frame = encodeClientMessage(createInputMessage('echo hi'));
    expect(new Uint8Array(frame)[0]).toBe(0);
    const message = fromBinary(ClientMessageSchema, new Uint8Array(frame).slice(1));
    expect(message.message.case).toBe('input');
    if (message.message.case !== 'input') throw new Error('expected input');
    expect(new TextDecoder().decode(message.message.value.data)).toBe('echo hi');
  });

  it('compresses large payloads and decodes connected initialScreen', () => {
    const input = create(ClientMessageSchema, {
      message: {
        case: 'input',
        value: create(InputSchema, { data: new TextEncoder().encode('x'.repeat(5000)) }),
      },
    });
    const frame = encodeClientMessage(input);
    expect(new Uint8Array(frame)[0]).toBe(1);
    const connected = create(ServerMessageSchema, {
      message: {
        case: 'connected',
        value: create(ConnectedSchema, {
          cols: 80,
          rows: 24,
          initialScreen: new TextEncoder().encode('\x1b[2Jseed'),
        }),
      },
    });
    const payload = toBinary(ServerMessageSchema, connected);
    const serverFrame = new Uint8Array(payload.length + 1);
    serverFrame.set(payload, 1);
    const decoded = decodeServerMessage(serverFrame.buffer);
    expect(decoded.message.case).toBe('connected');
    if (decoded.message.case !== 'connected') throw new Error('expected connected');
    expect(new TextDecoder().decode(decoded.message.value.initialScreen)).toContain('seed');
  });
});

describe('terminal key bytes', () => {
  it('maps control and application cursor keys', () => {
    expect(terminalKeyBytes('c', { ctrl: true })).toBe('\x03');
    expect(terminalKeyBytes('a')).toBe('a');
    expect(terminalKeyBytes('a', { shift: true })).toBe('A');
    expect(terminalKeyBytes('1', { shift: true })).toBe('!');
    expect(terminalKeyBytes('/', { shift: true, alt: true })).toBe('\x1b?');
    expect(terminalKeyBytes('ArrowUp')).toBe('\x1b[A');
    expect(terminalKeyBytes('ArrowUp', {}, true)).toBe('\x1bOA');
    expect(terminalKeyBytes('ArrowUp', { alt: true })).toBe('\x1b[1;3A');
    expect(terminalKeyBytes('Delete', { ctrl: true })).toBe('\x1b[3;5~');
    expect(terminalKeyBytes('ArrowUp', { alt: true }, true)).toBe('\x1b[1;3A');
  });

  it('maps navigation keys with and without modifiers', () => {
    expect(terminalKeyBytes('PageUp')).toBe('\x1b[5~');
    expect(terminalKeyBytes('PageDown')).toBe('\x1b[6~');
    expect(terminalKeyBytes('Home')).toBe('\x1b[H');
    expect(terminalKeyBytes('End')).toBe('\x1b[F');
    expect(terminalKeyBytes('Home', {}, true)).toBe('\x1bOH');
    expect(terminalKeyBytes('End', {}, true)).toBe('\x1bOF');
    expect(terminalKeyBytes('End', { ctrl: true }, true)).toBe('\x1b[1;5F');
    expect(terminalKeyBytes('Insert')).toBe('\x1b[2~');
    expect(terminalKeyBytes('Delete')).toBe('\x1b[3~');
    expect(terminalKeyBytes('Insert', { shift: true })).toBe('\x1b[2;2~');
    expect(terminalKeyBytes('PageUp', { shift: true })).toBe('\x1b[5;2~');
    expect(terminalKeyBytes('PageDown', { ctrl: true })).toBe('\x1b[6;5~');
    expect(terminalKeyBytes('Home', { shift: true })).toBe('\x1b[1;2H');
    expect(terminalKeyBytes('End', { ctrl: true })).toBe('\x1b[1;5F');
  });

  it('labels US printable keys for the visible keyboard', () => {
    expect(terminalKeyLabel('a')).toBe('a');
    expect(terminalKeyLabel('a', true)).toBe('A');
    expect(terminalKeyLabel('4', true)).toBe('$');
    expect(terminalKeyLabel('/', true)).toBe('?');
    expect(terminalKeyLabel('ArrowUp', true)).toBe('ArrowUp');
  });
});

describe('paste sanitization', () => {
  it('removes ESC and other C0/C1 control characters from pasted payloads', () => {
    expect(sanitizePasteContent('a\x1b[201~b\n')).toBe('a[201~b\n');
    expect(sanitizePasteContent('\tkeep\ttabs\r\n')).toBe('\tkeep\ttabs\r\n');
    expect(sanitizePasteContent('bell\x07carriage\rdel\x7fcsi\u009bmixed')).toBe(
      'bellcarriage\rdelcsimixed',
    );
    expect(sanitizePasteContent('\u0000nul\u0001\u0002\u0008backspace')).toBe('nulbackspace');
  });

  it('sanitizes the payload inside the wire paste message', () => {
    const message = createPasteMessage('safe\x1b[201~ rm -rf /\n');
    const paste = message.message;
    if (paste.case !== 'paste') throw new Error('expected paste case');
    expect(paste.value.content).toBe('safe[201~ rm -rf /\n');
  });
});

describe('pane endpoint', () => {
  it('normalizes typed pane ids and rejects ambiguous ids', () => {
    expect(paneWebSocketURL('http://127.0.0.1:9000', '3')).toBe(
      'ws://127.0.0.1:9000/ws?session=pane-3',
    );
    expect(paneWebSocketURL('http://127.0.0.1:9000', '%3')).toBe(
      'ws://127.0.0.1:9000/ws?session=pane-3',
    );
    expect(() => paneWebSocketURL('http://127.0.0.1:9000', 'pane-main')).toThrow('Invalid pane id');
  });
});

describe('chunkUtf8ByBytes', () => {
  it('keeps under-cap text and empty text as one chunk', () => {
    expect(chunkUtf8ByBytes('hello', MAX_INPUT_PAYLOAD_BYTES)).toEqual(['hello']);
    expect(chunkUtf8ByBytes('', MAX_PASTE_PAYLOAD_BYTES)).toEqual(['']);
  });

  it('cuts at the last line break inside the cap', () => {
    const text = `${'a'.repeat(1000)}\n${'b'.repeat(2000)}`;
    const chunks = chunkUtf8ByBytes(text, 1500);
    // The remainder after the break (2000 b) still exceeds the cap, so it splits once more.
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toBe(`${'a'.repeat(1000)}\n`);
    expect(chunks.slice(1).join('')).toBe('b'.repeat(2000));
  });

  it('never splits a surrogate pair and stays under the cap with astral characters', () => {
    const encoder = new TextEncoder();
    const text = '\u{1F600}'.repeat(100_000); // 4 bytes each, astral
    const chunks = chunkUtf8ByBytes(text, 4096);
    for (const chunk of chunks) {
      expect(encoder.encode(chunk).length).toBeLessThanOrEqual(4096);
      expect(chunk.length % 2).toBe(0);
      expect(chunk.startsWith('\u{1F600}')).toBe(true);
    }
    expect(chunks.join('')).toBe(text);
  });
});

describe('stream-format adoption (0.105 through 0.108)', () => {
  const frame = (payload: Uint8Array): ArrayBuffer => {
    const bytes = new Uint8Array(payload.length + 1);
    bytes[0] = 0;
    bytes.set(payload, 1);
    return bytes.buffer;
  };

  it('decodes InlineImage with cell sizing and at native size', () => {
    const sized = decodeServerMessage(
      frame(
        toBinary(
          ServerMessageSchema,
          create(ServerMessageSchema, {
            message: {
              case: 'inlineImage',
              value: create(InlineImageSchema, {
                imageId: 7n,
                format: 'png',
                width: 640,
                height: 480,
                data: new Uint8Array([137, 80, 78, 71]),
                col: 3,
                row: 5,
                cols: 40,
                rows: 12,
              }),
            },
          }),
        ),
      ),
    );
    expect(sized.message.case).toBe('inlineImage');
    if (sized.message.case !== 'inlineImage') return;
    expect(sized.message.value.col).toBe(3);
    expect(sized.message.value.row).toBe(5);
    expect(sized.message.value.cols).toBe(40);
    expect(sized.message.value.rows).toBe(12);

    const native = decodeServerMessage(
      frame(
        toBinary(
          ServerMessageSchema,
          create(ServerMessageSchema, {
            message: {
              case: 'inlineImage',
              value: create(InlineImageSchema, {
                imageId: 8n,
                format: 'rgba',
                width: 320,
                height: 240,
                data: new Uint8Array(16),
                col: 1,
                row: 2,
              }),
            },
          }),
        ),
      ),
    );
    expect(native.message.case).toBe('inlineImage');
    if (native.message.case !== 'inlineImage') return;
    expect(native.message.value.cols).toBeUndefined();
    expect(native.message.value.rows).toBeUndefined();
  });

  it('decodes ScreenCleared with the 0.107.0 fields and with them all default', () => {
    const cleared = decodeServerMessage(
      frame(
        toBinary(
          ServerMessageSchema,
          create(ServerMessageSchema, {
            message: {
              case: 'screenCleared',
              value: create(ScreenClearedSchema, {
                includeScrollback: true,
                linesDropped: 12n,
                screenTopRow: 40n,
                alternate: true,
              }),
            },
          }),
        ),
      ),
    );
    expect(cleared.message.case).toBe('screenCleared');
    if (cleared.message.case !== 'screenCleared') return;
    expect(cleared.message.value.includeScrollback).toBe(true);
    expect(cleared.message.value.linesDropped).toBe(12n);
    expect(cleared.message.value.screenTopRow).toBe(40n);
    expect(cleared.message.value.alternate).toBe(true);

    // Proto3 scalars at their default are absent on the wire: a payload without the
    // 0.107.0 fields still decodes, with zeros.
    const minimal = decodeServerMessage(
      frame(
        toBinary(
          ServerMessageSchema,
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
      ),
    );
    expect(minimal.message.case).toBe('screenCleared');
    if (minimal.message.case !== 'screenCleared') return;
    expect(minimal.message.value.linesDropped).toBe(0n);
    expect(minimal.message.value.screenTopRow).toBe(0n);
    expect(minimal.message.value.alternate).toBe(false);
  });

  it('decodes ShellIntegrationEvent cursor_col and still decodes without it', () => {
    const withCol = decodeServerMessage(
      frame(
        toBinary(
          ServerMessageSchema,
          create(ServerMessageSchema, {
            message: {
              case: 'shellIntegrationEvent',
              value: create(ShellIntegrationEventSchema, {
                eventType: 'command_start',
                cursorLine: 100n,
                cursorCol: 8n,
              }),
            },
          }),
        ),
      ),
    );
    expect(withCol.message.case).toBe('shellIntegrationEvent');
    if (withCol.message.case !== 'shellIntegrationEvent') return;
    expect(withCol.message.value.cursorLine).toBe(100n);
    expect(withCol.message.value.cursorCol).toBe(8n);

    const without = decodeServerMessage(
      frame(
        toBinary(
          ServerMessageSchema,
          create(ServerMessageSchema, {
            message: {
              case: 'shellIntegrationEvent',
              value: create(ShellIntegrationEventSchema, { eventType: 'prompt_start' }),
            },
          }),
        ),
      ),
    );
    expect(without.message.case).toBe('shellIntegrationEvent');
    if (without.message.case !== 'shellIntegrationEvent') return;
    expect(without.message.value.cursorCol).toBeUndefined();
  });
});
