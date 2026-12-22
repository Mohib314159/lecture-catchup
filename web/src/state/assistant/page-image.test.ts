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

import { renderPagePng } from './page-image';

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
