import { describe, expect, it } from 'vitest';
import {
  buildSearchIndex,
  clampPage,
  clampZoom,
  findMatches,
  fitWidthZoom,
  isPdf,
  itemsToText,
  matchSegments,
  pageIndexAt,
  pageOffsets,
  safeExternalUrl,
  zoomIn,
  zoomOut,
  CSS_UNITS,
} from './pdf';

describe('page and zoom math', () => {
  it('clamps pages', () => {
    expect(clampPage(0, 5)).toBe(1);
    expect(clampPage(9, 5)).toBe(5);
    expect(clampPage(2.6, 5)).toBe(3);
    expect(clampPage(NaN, 5)).toBe(1);
    expect(clampPage(3, 0)).toBe(1);
  });
  it('steps zoom through the stops and stays in range', () => {
    expect(zoomIn(1)).toBe(1.1);
    expect(zoomOut(1)).toBe(0.9);
    expect(zoomIn(1.03)).toBe(1.1);
    expect(zoomOut(0.5)).toBe(0.5);
    expect(zoomIn(4)).toBe(4);
    expect(clampZoom(99)).toBe(5);
    expect(clampZoom(0)).toBe(0.25);
  });
  it('fits width', () => {
    // A4 is 595pt wide; in a 1000px container with 32px padding each side
    expect(fitWidthZoom(1000, 595, 32)).toBeCloseTo((1000 - 64) / (595 * CSS_UNITS), 5);
    expect(fitWidthZoom(0, 595)).toBe(1);
    expect(fitWidthZoom(100, 595, 32)).toBe(0.25);
  });
  it('lays pages out and finds the page at an offset', () => {
    const { tops, total } = pageOffsets([100, 200, 100], 10, 5);
    expect(tops).toEqual([5, 115, 325]);
    expect(total).toBe(430);
    expect(pageIndexAt(tops, 0)).toBe(0);
    expect(pageIndexAt(tops, 114)).toBe(0);
    expect(pageIndexAt(tops, 115)).toBe(1);
    expect(pageIndexAt(tops, 9999)).toBe(2);
    expect(pageIndexAt([], 5)).toBe(0);
  });
});

describe('text and search', () => {
  const items = [
    { str: 'Question 1: Show every normal' },
    { str: ' subgroup', hasEOL: true },
    { str: 'of  S_3 is a  ﬁnite group.', hasEOL: true },
  ];
  it('joins items with line breaks and tidy whitespace', () => {
    expect(itemsToText(items)).toBe('Question 1: Show every normal subgroup\nof S_3 is a ﬁnite group.');
    expect(itemsToText([])).toBe('');
  });
  it('finds case-insensitive matches across items', () => {
    const idx = buildSearchIndex(items);
    const m = findMatches(idx, 'Normal   Subgroup');
    expect(m).toHaveLength(1);
    expect(idx.text.slice(m[0].start, m[0].end)).toBe('normal subgroup');
    const segs = matchSegments(idx, m[0]);
    expect(segs).toEqual([
      { item: 0, from: 23, to: 29 },
      { item: 1, from: 0, to: 9 },
    ]);
  });
  it('matches across a line break and through ligatures', () => {
    const idx = buildSearchIndex(items);
    expect(findMatches(idx, 'subgroup of')).toHaveLength(1);
    expect(findMatches(idx, 'finite')).toHaveLength(1);
  });
  it('returns no matches for empty or absent queries and counts repeats', () => {
    const idx = buildSearchIndex([{ str: 'aaaa a' }]);
    expect(findMatches(idx, '   ')).toEqual([]);
    expect(findMatches(idx, 'zzz')).toEqual([]);
    expect(findMatches(idx, 'aa')).toHaveLength(2);
  });
});

describe('isPdf / safeExternalUrl', () => {
  it('detects the signature', async () => {
    const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
    expect(await isPdf(enc('%PDF-1.7\n...'))).toBe(true);
    expect(await isPdf(new Blob(['%PDF-1.4'], { type: 'application/pdf' }))).toBe(true);
    expect(await isPdf(enc('<html>'))).toBe(false);
    expect(await isPdf(new ArrayBuffer(0))).toBe(false);
  });
  it('allows only https links', () => {
    expect(safeExternalUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeExternalUrl('http://example.com')).toBeNull();
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('file:///etc/passwd')).toBeNull();
    expect(safeExternalUrl('nonsense')).toBeNull();
  });
});
