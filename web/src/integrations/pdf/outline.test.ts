import { beforeEach, describe, expect, it, vi } from 'vitest';

const doc = {
  numPages: 2,
  getOutline: vi.fn(),
  getDestination: vi.fn(async () => [{ num: 9 }]),
  getPageIndex: vi.fn(async () => 4),
  getPage: vi.fn(async (p: number) => ({
    getTextContent: async () => ({ items: [{ str: p === 1 ? 'Groups' : 'Rings', transform: [1, 0, 0, 12, 50, 700] }] }),
    cleanup: () => undefined,
  })),
};
const openPdf = vi.fn(async () => ({ doc, task: { destroy: async () => undefined } }));
const getResourceBlob = vi.fn(async (id: string) => (id === 'missing' ? null : new Blob(['x'])));
vi.mock('../../lib/pdf', () => ({ openPdf: () => openPdf() }));
vi.mock('../../state/library', () => ({ getResourceBlob: (id: string) => getResourceBlob(id), getResource: () => undefined }));

import { clearOutlineCache, readOutline } from './outline';

beforeEach(() => {
  clearOutlineCache();
  openPdf.mockClear();
});

describe('readOutline', () => {
  it('maps bookmarks to pages and caches them', async () => {
    doc.getOutline.mockResolvedValue([{ title: '3 Eigenvalues', dest: 'sec.3', items: [{ title: 'Trace', dest: [1], items: [] }] }]);
    const want = [{ title: '3 Eigenvalues', page: 5 }, { title: 'Trace', page: 2 }];
    expect(await readOutline('a')).toEqual(want);
    expect(await readOutline('a')).toEqual(want);
    expect(openPdf).toHaveBeenCalledTimes(1);
  });

  it('falls back to page headings, and gives null when not cached', async () => {
    doc.getOutline.mockResolvedValue(null);
    expect(await readOutline('a')).toEqual([{ title: 'Groups', page: 1 }, { title: 'Rings', page: 2 }]);
    expect(await readOutline('missing')).toBeNull();
  });
});
