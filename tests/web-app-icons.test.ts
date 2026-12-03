/**
 * The web-app launch-kit bundle: icon files exist with real dimensions,
 * the manifest parses with its icons, and index.html references every
 * file the bundle ships. Pins the public/ artifacts against drift the
 * same way asset-check pins the observatory.
 */
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const PUBLIC = 'public';

describe('web app icons and manifest', () => {
  it('ships every icon file non-empty', () => {
    const files = [
      'favicon.svg',
      'favicon.ico',
      'favicon-96x96.png',
      'apple-touch-icon.png',
      'icons/icon-192.png',
      'icons/icon-512.png',
      'icons/icon-maskable-512.png',
    ];
    for (const file of files) {
      const info = statSync(`${PUBLIC}/${file}`);
      expect(info.size, file).toBeGreaterThan(100);
    }
  });

  it('favicon.ico packs 16, 32 and 48 px frames', () => {
    const ico = readFileSync(`${PUBLIC}/favicon.ico`);
    // ICO header: reserved 0, type 1, count; directory entries name the sizes.
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(3);
    const count = ico.readUInt16LE(4);
    const widths = new Set<number>();
    for (let i = 0; i < count; i += 1) {
      const entry = 6 + i * 16;
      const width = ico.readUInt8(entry) || 256;
      widths.add(width);
    }
    expect([...widths].sort((a, b) => a - b)).toEqual([16, 32, 48]);
    expect(ico.readUInt16LE(2)).toBe(1);
  });

  it('apple-touch-icon, og-image and PWA icons have real pixel dimensions', () => {
    const size = (file: string): { width: number; height: number } => {
      const png = readFileSync(`${PUBLIC}/${file}`);
      return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    };
    expect(size('apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
    expect(size('og-image.png')).toEqual({ width: 1200, height: 630 });
    expect(size('icons/icon-192.png')).toEqual({ width: 192, height: 192 });
    expect(size('icons/icon-512.png')).toEqual({ width: 512, height: 512 });
    expect(size('icons/icon-maskable-512.png')).toEqual({ width: 512, height: 512 });
    expect(size('favicon-96x96.png')).toEqual({ width: 96, height: 96 });
  });

  it('the manifest parses with any and maskable icons that exist', () => {
    const manifest = JSON.parse(readFileSync(`${PUBLIC}/manifest.webmanifest`, 'utf8')) as {
      name: string;
      display: string;
      icons: Array<{ src: string; purpose: string }>;
    };
    expect(manifest.name).toBe('Mux XR');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.map((icon) => icon.purpose)).toContain('maskable');
    expect(manifest.icons.map((icon) => icon.purpose)).toContain('any');
    for (const icon of manifest.icons) {
      expect(() => statSync(`${PUBLIC}${icon.src}`)).not.toThrow();
    }
  });

  it('index.html references every bundle file and the OG meta set', () => {
    const head = readFileSync('index.html', 'utf8');
    for (const file of [
      '/favicon.ico',
      '/favicon.svg',
      '/favicon-96x96.png',
      '/apple-touch-icon.png',
      '/manifest.webmanifest',
      '/og-image.png',
    ]) {
      expect(head.includes(file), file).toBe(true);
    }
    for (const meta of [
      'og:title',
      'og:description',
      'og:image',
      'twitter:card',
      'apple-mobile-web-app-capable',
    ]) {
      expect(head.includes(meta), meta).toBe(true);
    }
  });

  it('og-image stays under the 600 KB share-card budget', () => {
    expect(statSync(`${PUBLIC}/og-image.png`).size).toBeLessThan(600 * 1024);
  });
});
