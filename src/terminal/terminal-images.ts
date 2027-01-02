import type { InlineImage } from './vendor/terminal_pb';

/**
 * One decoded inline image the painter composites onto the terminal canvas.
 * Coordinates are viewport-relative screen cells; sizes are logical pixels
 * (`CELL_WIDTH`/`LINE_HEIGHT` multiply for cell sizing).
 */
export interface TerminalImage {
  /** Wire image id, decimal string (the store's upsert key). */
  readonly id: string;
  readonly col: number;
  readonly row: number;
  /** Cell columns the picture fills; undefined draws at native pixel width. */
  readonly cols: number | undefined;
  /** Cell rows the picture fills; undefined draws at native pixel height. */
  readonly rows: number | undefined;
  readonly width: number;
  readonly height: number;
  readonly source: CanvasImageSource;
  /** True when the frame was ingested on the alternate screen. */
  readonly alternate: boolean;
}

type ImageDecoder = (frame: InlineImage) => Promise<CanvasImageSource>;

// The browser decoder needs createImageBitmap/ImageData, which the unit-test
// DOM lacks; tests inject a stub, so the default resolves lazily at call time.
let injectedDecoder: ImageDecoder | null = null;

/** Test seam: replace the image decoder (null restores the default). */
export function injectInlineImageDecoder(decoder: ImageDecoder | null): void {
  injectedDecoder = decoder;
}

const MIME_BY_FORMAT: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

const defaultDecoder: ImageDecoder = async (frame) => {
  if (frame.format === 'rgba') {
    if (frame.data.length !== frame.width * frame.height * 4)
      throw new Error('rgba pixel data length does not match width*height*4');
    const pixels = new Uint8ClampedArray(frame.data);
    return await createImageBitmap(new ImageData(pixels, frame.width, frame.height));
  }
  const mime = MIME_BY_FORMAT[frame.format];
  if (!mime) throw new Error(`unsupported inline image format: ${frame.format}`);
  // A fresh ArrayBuffer-backed copy satisfies BlobPart's typing for the wire bytes.
  return await createImageBitmap(new Blob([new Uint8Array(frame.data)], { type: mime }));
};

function closeSource(source: CanvasImageSource): void {
  const closable = source as { close?: () => void };
  if (typeof closable.close === 'function') closable.close();
}

export interface TerminalImageStoreOptions {
  /** Runs when a pending decode finished and the surface should repaint. */
  onReady?: () => void;
}

export interface TerminalImageStore {
  /**
   * Decode and place one wire frame, upserting by image id. `alternate` records
   * the screen the frame arrived on (upstream: a frame belongs to the screen it
   * was ingested on).
   */
  accept(frame: InlineImage, alternate: boolean): void;
  /** Drop every image of both screens; the connected/refresh boundary. */
  beginReplace(): void;
  /** Drop the images of one screen (a screenCleared names its screen). */
  clearScreen(alternate: boolean): void;
  /** Images placed on the given screen, in insertion order. */
  drawable(alternate: boolean): readonly TerminalImage[];
  /** Identity of the drawable set for one screen; changes on arrival, move or resize. */
  signature(alternate: boolean): string;
  readonly count: number;
  dispose(): void;
}

// The streamer bounds a refresh batch at 24 frames / 8 MiB (upstream
// 0.105.0); the store keeps its own tighter headroom so a hostile stream
// cannot grow the layer without limit.
const MAX_IMAGES = 24;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export function createTerminalImageStore(
  options: TerminalImageStoreOptions = {},
): TerminalImageStore {
  const decode = (): ImageDecoder => injectedDecoder ?? defaultDecoder;
  const images = new Map<string, TerminalImage>();
  let bytes = 0;
  let disposed = false;

  const evictOverflow = (): void => {
    while (images.size > MAX_IMAGES || (bytes > MAX_IMAGE_BYTES && images.size > 1)) {
      // Map keys are insertion-ordered, so eviction is oldest-first.
      const oldest = images.keys().next().value;
      if (oldest === undefined) break;
      const dropped = images.get(oldest);
      images.delete(oldest);
      if (dropped) {
        bytes -= dropped.width * dropped.height;
        closeSource(dropped.source);
      }
    }
  };

  const absorb = (frame: InlineImage, source: CanvasImageSource, alternate: boolean): void => {
    const id = frame.imageId.toString();
    const previous = images.get(id);
    if (previous) {
      bytes -= previous.width * previous.height;
      closeSource(previous.source);
    }
    images.set(id, {
      id,
      col: frame.col,
      row: frame.row,
      cols: frame.cols,
      rows: frame.rows,
      width: frame.width,
      height: frame.height,
      source,
      alternate,
    });
    bytes += frame.width * frame.height;
    evictOverflow();
  };

  return {
    accept(frame: InlineImage, alternate: boolean): void {
      if (disposed) return;
      if (frame.width <= 0 || frame.height <= 0 || frame.data.length === 0) return;
      void decode()(frame).then(
        (source) => {
          if (disposed) {
            closeSource(source);
            return;
          }
          absorb(frame, source, alternate);
          options.onReady?.();
        },
        () => {
          // An undecodable frame drops silently; the pane's text stays the content.
        },
      );
    },
    beginReplace(): void {
      for (const image of images.values()) closeSource(image.source);
      images.clear();
      bytes = 0;
    },
    clearScreen(alternate: boolean): void {
      for (const [id, image] of images) {
        if (image.alternate !== alternate) continue;
        bytes -= image.width * image.height;
        closeSource(image.source);
        images.delete(id);
      }
    },
    drawable(alternate: boolean): readonly TerminalImage[] {
      return [...images.values()].filter((image) => image.alternate === alternate);
    },
    signature(alternate: boolean): string {
      let out = '';
      for (const image of images.values())
        if (image.alternate === alternate)
          out += `${image.id}:${image.col},${image.row},${image.cols ?? -1},${image.rows ?? -1},${image.width}x${image.height}|`;
      return out;
    },
    get count(): number {
      return images.size;
    },
    dispose(): void {
      disposed = true;
      for (const image of images.values()) closeSource(image.source);
      images.clear();
      bytes = 0;
    },
  };
}
