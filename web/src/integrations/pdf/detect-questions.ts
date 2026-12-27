/**
 * Reads the cached PDF of a Library resource locally with pdf.js and returns the questions and
 * subquestions core's detector finds, in document order. Never sends anything anywhere and never
 * downloads: a PDF that is not already cached gives null.
 * Returns null when the PDF is not cached or cannot be read; [] when nothing was found.
 */
import { detectQuestions, type DetectedQuestion, type PageLines } from '@core';
import { openPdf } from '../../lib/pdf';
import { getResourceBlob } from '../../state/library';

/** Sheets are short; a very long PDF is not a problem sheet and must not stall the UI. */
export const MAX_PAGES = 40;
export const MAX_MS = 20_000;
/** Text items whose baselines differ by less than this (PDF units) are one line. */
const Y_TOL = 3;

interface RawItem {
  str: string;
  transform: number[];
  width?: number;
}

/** Group pdf.js text items into lines: top to bottom, items left to right, gaps become spaces. */
export function itemsToLines(items: readonly RawItem[]): PageLines['lines'] {
  const rows: Array<{ y: number; items: Array<{ x: number; w: number; str: string; right?: number; size: number }> }> = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    const size = Math.abs(it.transform[3]) || Math.abs(it.transform[0]) || 10;
    // Approximate width from the font size when pdf.js did not give one (only used for gap detection).
    const row = rows.find((r) => Math.abs(r.y - y) <= Y_TOL);
    const entry = { x, w: it.str.length * size * 0.5, str: it.str, size, right: it.width ? x + it.width : undefined };
    if (row) row.items.push(entry);
    else rows.push({ y, items: [entry] });
  }
  rows.sort((a, b) => b.y - a.y); // PDF y grows upwards
  return rows.map((r) => {
    const sorted = r.items.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEnd = sorted[0].x;
    for (const s of sorted) {
      if (text && s.x - prevEnd > 1 && !text.endsWith(' ') && !s.str.startsWith(' ')) text += ' ';
      text += s.str;
      prevEnd = s.right ?? s.x + s.w;
    }
    const ends = sorted.flatMap((s) => (s.right === undefined ? [] : [s.right]));
    return { text, x: sorted[0].x, y: r.y, size: Math.max(...sorted.map((s) => s.size)), ...(ends.length ? { right: Math.max(...ends) } : {}) };
  });
}

/** The text lines of a PDF, page by page; null when it can't be opened. A page that can't be read has no lines. */
export async function readPdfLines(blob: Blob): Promise<PageLines[] | null> {
  const started = Date.now();
  let opened: Awaited<ReturnType<typeof openPdf>> | undefined;
  try {
    opened = await openPdf(blob);
    const { doc } = opened;
    const pages: PageLines[] = [];
    const n = Math.min(doc.numPages, MAX_PAGES);
    for (let p = 1; p <= n; p++) {
      if (Date.now() - started > MAX_MS) break;
      try {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        const items = tc.items.filter((i): i is typeof i & RawItem => 'str' in i && 'transform' in i);
        const upright = page.view && page.rotate % 360 === 0;
        pages.push({ page: p, lines: itemsToLines(items), ...(upright ? { corner: { x: page.view[0], y: page.view[3] } } : {}) });
        page.cleanup();
      } catch {
        pages.push({ page: p, lines: [] });
      }
    }
    return pages;
  } catch {
    return null;
  } finally {
    if (opened) void opened.task.destroy();
  }
}

export async function detectQuestionsForResource(resourceId: string): Promise<DetectedQuestion[] | null> {
  const blob = await getResourceBlob(resourceId).catch(() => null);
  const pages = blob && (await readPdfLines(blob));
  return pages && detectQuestions(pages);
}
