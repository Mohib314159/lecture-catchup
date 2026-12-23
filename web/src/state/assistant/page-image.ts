/**
 * The question's page as a PNG, for the ChatGPT handoff. Rendered locally with pdf.js from the cached
 * sheet PDF (never downloaded here), kept in memory for this session only, never persisted or uploaded.
 * The image only leaves this page by being copied to the clipboard when the student presses send.
 */
import type { PDFPageProxy } from 'pdfjs-dist';
import { openPdf } from '../../lib/pdf';
import { getResource, getResourceBlob } from '../library';

export const TARGET_WIDTH_PX = 2000;
/** Memory cap: no canvas above this many pixels (about 48 MB of RGBA). */
export const MAX_PIXELS = 12_000_000;
const MAX_CACHED = 12;

const cache = new Map<string, Blob>();
const pending = new Map<string, Promise<Blob>>();

/** Pure: render scale so the width is about 2000 px, reduced when the page would be too many pixels. */
export function pageScale(widthPts: number, heightPts: number): number {
  if (!(widthPts > 0) || !(heightPts > 0)) return 1;
  return Math.min(TARGET_WIDTH_PX / widthPts, Math.sqrt(MAX_PIXELS / (widthPts * heightPts)));
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Width of the quick first pass that finds the margins. */
const PROBE_WIDTH_PX = 400;
/** White space kept around the content, and the smallest part of the page ever used (PDF points / fraction). */
const PAD_PTS = 14;
const MIN_PART = 0.5;

/**
 * Pure: the part of a page that has something on it, in the pixels given, or null for an empty page.
 * `data` is RGBA. ChatGPT shrinks big pictures, so leaving the margins out keeps the writing larger.
 */
export function inkBox(data: ArrayLike<number>, w: number, h: number): Box | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Pure: the content plus a little white space, inside the page, never less than half of it each way. */
export function cropBox(ink: Box | null, pageW: number, pageH: number): Box {
  if (!ink) return { x: 0, y: 0, w: pageW, h: pageH };
  const side = (at: number, len: number, page: number): [number, number] => {
    const size = Math.min(page, Math.max(len + 2 * PAD_PTS, page * MIN_PART));
    // Content sits at the top left of what is kept when it is smaller than half the page.
    const start = Math.min(Math.max(0, at - PAD_PTS), page - size);
    return [start, size];
  };
  const [x, w] = side(ink.x, ink.w, pageW);
  const [y, h] = side(ink.y, ink.h, pageH);
  return { x, y, w, h };
}

/** Margins of a page, from a small render. The whole page if they can't be read. */
async function contentBox(p: PDFPageProxy, pageW: number, pageH: number): Promise<Box> {
  const canvas = document.createElement('canvas');
  try {
    const scale = PROBE_WIDTH_PX / pageW;
    const viewport = p.getViewport({ scale });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return cropBox(null, pageW, pageH);
    await p.render({ canvas, canvasContext: ctx, viewport }).promise;
    const ink = inkBox(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    return cropBox(ink && { x: ink.x / scale, y: ink.y / scale, w: ink.w / scale, h: ink.h / scale }, pageW, pageH);
  } catch {
    return cropBox(null, pageW, pageH);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function render(resourceId: string, page: number): Promise<Blob> {
  const bytes = await getResourceBlob(resourceId);
  if (!bytes) throw new Error('not-cached');
  const { task, doc } = await openPdf(bytes);
  try {
    if (page < 1 || page > doc.numPages) throw new Error('bad-page');
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const box = await contentBox(p, base.width, base.height);
    const scale = pageScale(box.w, box.h);
    const viewport = p.getViewport({ scale, offsetX: -box.x * scale, offsetY: -box.y * scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(box.w * scale));
    canvas.height = Math.max(1, Math.floor(box.h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no-canvas');
    await p.render({ canvas, canvasContext: ctx, viewport }).promise;
    p.cleanup();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error('no-blob');
    return blob;
  } finally {
    await task.destroy();
  }
}

/** PNG of one page of a cached PDF. Rejects when the PDF is not cached or rendering fails. */
export function renderPagePng(resourceId: string, page: number): Promise<Blob> {
  // The hash is part of the key, so an updated PDF is rendered again.
  const k = `${resourceId}:${getResource(resourceId)?.cached?.hash ?? ''}:${page}`;
  const hit = cache.get(k);
  if (hit) return Promise.resolve(hit);
  let p = pending.get(k);
  if (!p) {
    p = render(resourceId, page)
      .then((b) => {
        cache.set(k, b);
        if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
        return b;
      })
      .finally(() => pending.delete(k));
    pending.set(k, p);
  }
  return p;
}

/** Tests only. */
export function _clearPageImages(): void {
  cache.clear();
  pending.clear();
}
