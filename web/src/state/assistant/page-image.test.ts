// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const lib = vi.hoisted(() => ({ hash: 'a', reads: 0 }));
vi.mock('../library', () => ({
  getResource: () => ({ cached: { hash: lib.hash } }),
  getResourceBlob: async () => {
    lib.reads++;
    return new Blob(['pdf']);
  },
}));
vi.mock('../../lib/pdf', () => ({
  openPdf: async () => ({
    task: { destroy: async () => undefined },
    doc: {
      numPages: 1,
      getPage: async () => ({ getViewport: () => ({ width: 100, height: 100 }), render: () => ({ promise: Promise.resolve() }), cleanup: () => undefined }),
    },
  }),
}));

import { cropBox, inkBox, pageScale, renderPagePng } from './page-image';

describe('page image cache', () => {
  it('renders again after the PDF changes, and not otherwise', async () => {
    HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
    HTMLCanvasElement.prototype.toBlob = function (cb) {
      cb(new Blob(['png']));
    };
    await renderPagePng('r', 1);
    await renderPagePng('r', 1);
    expect(lib.reads).toBe(1);
    lib.hash = 'b';
    await renderPagePng('r', 1);
    expect(lib.reads).toBe(2);
  });
});

describe('leaving the margins out', () => {
  const page = (w: number, h: number, ink: [number, number][]) => {
    const d = new Uint8ClampedArray(w * h * 4).fill(255);
    for (const [x, y] of ink) d.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
    return d;
  };

  it('finds what is on the page', () => {
    expect(inkBox(page(10, 10, [[2, 3], [7, 8]]), 10, 10)).toEqual({ x: 2, y: 3, w: 6, h: 6 });
    expect(inkBox(page(10, 10, []), 10, 10)).toBeNull();
  });

  it('keeps all of the content, stays inside the page and never zooms past half of it', () => {
    expect(cropBox({ x: 72, y: 72, w: 451, h: 698 }, 595, 842)).toEqual({ x: 58, y: 58, w: 479, h: 726 });
    expect(cropBox({ x: 5, y: 5, w: 585, h: 832 }, 595, 842)).toEqual({ x: 0, y: 0, w: 595, h: 842 });
    expect(cropBox({ x: 500, y: 800, w: 20, h: 10 }, 595, 842)).toEqual({ x: 297.5, y: 421, w: 297.5, h: 421 });
    expect(cropBox(null, 595, 842)).toEqual({ x: 0, y: 0, w: 595, h: 842 });
  });

  it('draws the kept part 2000 px wide unless that would be too many pixels', () => {
    expect(479 * pageScale(479, 726)).toBeCloseTo(2000);
    expect(100 * 2000 * pageScale(100, 2000) ** 2).toBeLessThanOrEqual(12_000_001);
  });
});
