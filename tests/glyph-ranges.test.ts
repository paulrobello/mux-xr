import {
  isMainLabelCodePoint,
  isSupportedLabelCodePoint,
  LABEL_FONT_RANGES,
  LABEL_SYMBOL_FONT_RANGES,
} from '@par/xr-workspace';
import { describe, expect, it } from 'vitest';

type Ranges = readonly (readonly [number, number])[];

const linear = (ranges: Ranges, codePoint: number): boolean =>
  ranges.some(([start, end]) => codePoint >= start && codePoint <= end);

describe('label glyph ranges', () => {
  it('keeps both tables sorted and non-overlapping for binary search', () => {
    for (const ranges of [LABEL_FONT_RANGES, LABEL_SYMBOL_FONT_RANGES]) {
      for (const [index, [start, end]] of ranges.entries()) {
        expect(start).toBeLessThanOrEqual(end);
        const previous = ranges[index - 1];
        if (previous) expect(start).toBeGreaterThan(previous[1]);
      }
    }
  });

  it('agrees with a linear scan for every code point through the supplementary planes', () => {
    for (let codePoint = 0; codePoint <= 0x1ffff; codePoint += 1) {
      const main = linear(LABEL_FONT_RANGES, codePoint);
      if (isMainLabelCodePoint(codePoint) !== main) throw new Error(`main ${codePoint}`);
      const supported = main || linear(LABEL_SYMBOL_FONT_RANGES, codePoint);
      if (isSupportedLabelCodePoint(codePoint) !== supported)
        throw new Error(`supported ${codePoint}`);
    }
  });
});
