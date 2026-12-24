import { describe, expect, it } from 'vitest';
import { CSS_UNITS, fitTextZoom, inkBox } from './pdf';

describe('fitTextZoom', () => {
  it('leaves room for the pen marks and stops at a comfortable size', () => {
    expect(fitTextZoom({ w: 1536, h: 790 }, { w: 420 })).toBe(1.75);
    const z = fitTextZoom({ w: 1200, h: 700 }, { w: 450 });
    expect(z * 450 * CSS_UNITS).toBeCloseTo(1200 - 264, 0);
  });
  it('fits a single page on one screen, unless that makes it small', () => {
    expect(fitTextZoom({ w: 1536, h: 790 }, { w: 420, h: 420 }) * 420 * CSS_UNITS).toBeLessThanOrEqual(790.5);
    expect(fitTextZoom({ w: 1536, h: 700 }, { w: 420, h: 800 })).toBe(1.75);
  });
});

describe('inkBox', () => {
  const page = (w: number, h: number, ...ink: [number, number][]) => {
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (const [x, y] of ink) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
    return { data, width: w, height: h };
  };
  it('finds the part of a page with something on it', () => {
    expect(inkBox(page(10, 8, [2, 3], [7, 5]))).toEqual({ l: 2, t: 3, r: 8, b: 6 });
    expect(inkBox(page(10, 8))).toBeUndefined();
  });
});
