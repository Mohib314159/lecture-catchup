import { describe, expect, it } from 'vitest';
import { MODULE_COLORS } from '@core';
import { DARK_PAPERS } from '@core/looks';
import { PAD_INK, PAPERS, paperOf, stripStack } from './padModel';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('the pad paper', () => {
  it('carries dark ink at 4.5 to 1 or better on every colour, and none is green or teal', () => {
    for (const c of PAPERS) {
      expect((luminance(c) + 0.05) / (luminance(PAD_INK) + 0.05)).toBeGreaterThanOrEqual(4.5);
      const [r, g, b] = rgb(c);
      expect(g > r && g >= b).toBe(false);
    }
  });

  it('follows the stored colour, else the place in the list', () => {
    expect(paperOf(MODULE_COLORS[1], 0)).toBe(PAPERS[1]);
    expect(paperOf('#123456', 9)).toBe(PAPERS[2]);
    expect(paperOf(undefined, -1)).toBe(PAPERS[0]);
    expect(paperOf(MODULE_COLORS[1], 0, true)).toBe(DARK_PAPERS[1]);
    expect(paperOf('#123456', 9, true)).toBe(DARK_PAPERS[2]);
  });
});

describe('the strips under the sheet', () => {
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  it('are as thick as their minutes, never under the least', () => {
    expect(stripStack([100, 50, 5], 500)).toEqual({ heights: [76, 38, 26], folded: 0 });
  });
  it('thin down together when there is too much', () => {
    const s = stripStack([180, 90, 60, 45], 200);
    expect(s.folded).toBe(0);
    expect(sum(s.heights)).toBeLessThanOrEqual(200);
    expect(s.heights[0]).toBeGreaterThan(s.heights[1]);
  });
  it('folds the last ones when even thin strips do not fit, but keeps five', () => {
    const s = stripStack(Array(15).fill(30), 240);
    expect(s.heights.length).toBe(8);
    expect(s.folded).toBe(7);
    expect(stripStack(Array(15).fill(30), 60).heights.length).toBe(5);
    expect(stripStack(Array(6).fill(30), 60).folded).toBe(0);
  });
});
