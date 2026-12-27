import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ blob: null as Blob | null, pages: [] as Array<Array<{ str: string; transform: number[] }>>, destroyed: 0, openError: false }));

vi.mock('../../state/library', () => ({ getResourceBlob: async () => h.blob }));
vi.mock('../../lib/pdf', () => ({
  openPdf: async () => {
    if (h.openError) throw new Error('bad pdf');
    return {
      task: { destroy: async () => void h.destroyed++ },
      doc: {
        numPages: h.pages.length,
        getPage: async (p: number) => ({ getTextContent: async () => ({ items: h.pages[p - 1] }), cleanup: () => {} }),
      },
    };
  },
}));

import { detectQuestionsForResource, itemsToLines } from './detect-questions';

const it_ = (str: string, x: number, y: number) => ({ str, transform: [10, 0, 0, 10, x, y] });

describe('itemsToLines', () => {
  it('groups by baseline, sorts top to bottom and left to right', () => {
    const lines = itemsToLines([it_('Show that', 100, 700.5), it_('2.', 72, 650), it_('1.', 72, 700), it_('f is bounded', 150, 700), it_('', 10, 700)]);
    expect(lines.map((l) => l.text)).toEqual(['1. Show that f is bounded', '2.']);
    expect(lines[0].x).toBe(72);
  });

  it('keeps words apart where the letters are narrow, by the width the PDF gives', () => {
    // "limit" is 20 wide here; guessed from the size of the letters it would be 25 and touch the next word.
    const lines = itemsToLines([{ ...it_('limit', 72, 700), width: 20 }, { ...it_('of', 95, 700), width: 8 }, { ...it_('f(x', 107, 700), width: 12 }, { ...it_(')', 119.4, 700), width: 3 }]);
    expect(lines[0].text).toBe('limit of f(x)');
  });
});

describe('detectQuestionsForResource', () => {
  beforeEach(() => {
    h.blob = new Blob(['%PDF']);
    h.destroyed = 0;
    h.openError = false;
    h.pages = [];
  });

  it('returns null when the PDF is not cached', async () => {
    h.blob = null;
    expect(await detectQuestionsForResource('r1')).toBeNull();
  });

  it('returns null when the PDF cannot be opened', async () => {
    h.openError = true;
    expect(await detectQuestionsForResource('r1')).toBeNull();
  });

  it('detects questions across pages from mocked text content', async () => {
    h.pages = [
      [it_('1.', 72, 700), it_('Let f be continuous.', 90, 700), it_('(a)', 90, 680), it_('Show f is bounded.', 115, 680), it_('(b)', 90, 660), it_('Show more.', 115, 660)],
      [it_('2.', 72, 700), it_('Let G be a group.', 90, 700), it_('3.', 72, 600), it_('Done.', 90, 600)],
    ];
    const r = await detectQuestionsForResource('r1');
    expect(r?.map((q) => [q.label, q.page])).toEqual([['1', 1], ['1(a)', 1], ['1(b)', 1], ['2', 2], ['3', 2]]);
    expect(h.destroyed).toBe(1);
  });

  it('returns [] for a scanned PDF with no text', async () => {
    h.pages = [[], []];
    expect(await detectQuestionsForResource('r1')).toEqual([]);
  });

  it('caps the pages it reads', async () => {
    h.pages = Array.from({ length: 60 }, () => [it_('Hello', 72, 700)]);
    expect(await detectQuestionsForResource('r1')).toEqual([]);
  });
});
