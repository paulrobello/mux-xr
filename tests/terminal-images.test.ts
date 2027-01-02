import { create } from '@bufbuild/protobuf';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTerminalImageStore,
  injectInlineImageDecoder,
} from '../src/terminal/terminal-images';
import { InlineImageSchema } from '../src/terminal/vendor/terminal_pb';

const frame = (
  overrides: Partial<{
    imageId: bigint;
    format: string;
    width: number;
    height: number;
    data: Uint8Array;
    col: number;
    row: number;
    cols: number | undefined;
    rows: number | undefined;
  }> = {},
) =>
  create(InlineImageSchema, {
    imageId: 1n,
    format: 'png',
    width: 10,
    height: 8,
    data: new Uint8Array([137, 80, 78, 71]),
    col: 3,
    row: 5,
    ...overrides,
  });

const closeSpy = vi.fn();
const stubSource = (tag: string): CanvasImageSource =>
  ({ tag, close: () => closeSpy(tag) }) as unknown as CanvasImageSource;

afterEach(() => {
  injectInlineImageDecoder(null);
  closeSpy.mockClear();
});

describe('terminal image store', () => {
  it('decodes a frame and exposes it once ready', async () => {
    injectInlineImageDecoder(async (f) => stubSource(`src-${f.imageId}`));
    const store = createTerminalImageStore();
    store.accept(frame({ imageId: 7n, col: 1, row: 2 }), false);
    await vi.waitFor(() => expect(store.count).toBe(1));
    const [image] = store.drawable(false);
    expect(image.id).toBe('7');
    expect(image.col).toBe(1);
    expect(image.row).toBe(2);
    expect(image.cols).toBeUndefined();
    expect((image.source as unknown as { tag: string }).tag).toBe('src-7');
  });

  it('upserts by image id and closes the replaced source', async () => {
    injectInlineImageDecoder(async (f) => stubSource(`src-${f.imageId}@${f.col}`));
    const store = createTerminalImageStore();
    store.accept(frame({ imageId: 5n, col: 3 }), false);
    await vi.waitFor(() => expect(store.count).toBe(1));
    store.accept(frame({ imageId: 5n, col: 9 }), false);
    await vi.waitFor(() =>
      expect((store.drawable(false)[0].source as unknown as { tag: string }).tag).toBe('src-5@9'),
    );
    expect(store.count).toBe(1);
    expect(closeSpy).toHaveBeenCalledWith('src-5@3');
  });

  it('drops invalid frames without touching the decoder', async () => {
    const decode = vi.fn(async () => stubSource('x'));
    injectInlineImageDecoder(decode);
    const store = createTerminalImageStore();
    store.accept(frame({ width: 0 }), false);
    store.accept(frame({ height: 0 }), false);
    store.accept(frame({ data: new Uint8Array(0) }), false);
    await Promise.resolve();
    expect(decode).not.toHaveBeenCalled();
    expect(store.count).toBe(0);
  });

  it('drops frames the decoder rejects', async () => {
    injectInlineImageDecoder(async () => {
      throw new Error('bad png');
    });
    const store = createTerminalImageStore();
    store.accept(frame(), false);
    await vi.waitFor(() => expect(store.count).toBe(0));
    expect(store.count).toBe(0);
  });

  it('beginReplace clears every image and closes its sources', async () => {
    injectInlineImageDecoder(async (f) => stubSource(`src-${f.imageId}`));
    const store = createTerminalImageStore();
    store.accept(frame({ imageId: 1n }), false);
    store.accept(frame({ imageId: 2n }), false);
    await vi.waitFor(() => expect(store.count).toBe(2));
    store.beginReplace();
    expect(store.count).toBe(0);
    expect(closeSpy).toHaveBeenCalledWith('src-1');
    expect(closeSpy).toHaveBeenCalledWith('src-2');
  });

  it('caps the layer at 24 images and 8 MiB, evicting oldest first', async () => {
    injectInlineImageDecoder(async (f) => stubSource(`src-${f.imageId}`));
    const store = createTerminalImageStore();
    for (let id = 1; id <= 30; id += 1) store.accept(frame({ imageId: BigInt(id) }), false);
    await vi.waitFor(() => expect(store.count).toBe(24));
    expect(store.drawable(false)[0].id).toBe('7');

    const big = createTerminalImageStore();
    for (let id = 1; id <= 10; id += 1)
      big.accept(
        frame({ imageId: BigInt(id), width: 1024, height: 1024, data: new Uint8Array(4) }),
        false,
      );
    await vi.waitFor(() => expect(big.count).toBeLessThanOrEqual(8));
    expect(big.drawable(false).at(-1)?.id).toBe('10');
  });

  it('dispose closes sources and ignores later frames', async () => {
    injectInlineImageDecoder(async (f) => stubSource(`src-${f.imageId}`));
    const store = createTerminalImageStore();
    store.accept(frame({ imageId: 3n }), false);
    await vi.waitFor(() => expect(store.count).toBe(1));
    store.dispose();
    expect(store.count).toBe(0);
    expect(closeSpy).toHaveBeenCalledWith('src-3');
    store.accept(frame({ imageId: 4n }), false);
    await Promise.resolve();
    expect(store.count).toBe(0);
  });

  it('changes its signature when an image arrives or moves', async () => {
    injectInlineImageDecoder(async (f) => stubSource(`src-${f.imageId}`));
    const store = createTerminalImageStore();
    expect(store.signature(false)).toBe('');
    store.accept(frame({ imageId: 1n }), false);
    await vi.waitFor(() => expect(store.count).toBe(1));
    const arrival = store.signature(false);
    expect(arrival).not.toBe('');
    store.accept(frame({ imageId: 1n, col: 8 }), false);
    await vi.waitFor(() => expect(store.drawable(false)[0].col).toBe(8));
    expect(store.signature(false)).not.toBe(arrival);
  });
});

it('filters and clears per screen', async () => {
  injectInlineImageDecoder(async (f) => stubSource(`src-${f.imageId}`));
  const store = createTerminalImageStore();
  store.accept(frame({ imageId: 1n }), false);
  store.accept(frame({ imageId: 2n }), true);
  await vi.waitFor(() => expect(store.count).toBe(2));
  expect(store.drawable(false).map((image) => image.id)).toEqual(['1']);
  expect(store.drawable(true).map((image) => image.id)).toEqual(['2']);
  expect(store.signature(true)).toContain('2:');
  expect(store.signature(false)).not.toContain('2:');
  store.clearScreen(true);
  expect(store.count).toBe(1);
  expect(store.drawable(true)).toEqual([]);
  expect(closeSpy).toHaveBeenCalledWith('src-2');
  store.clearScreen(false);
  expect(store.count).toBe(0);
  expect(closeSpy).toHaveBeenCalledWith('src-1');
});
