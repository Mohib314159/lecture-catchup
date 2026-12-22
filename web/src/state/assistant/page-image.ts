/**
 * The question's page as a PNG, for the ChatGPT handoff. Rendered locally with pdf.js from the cached
 * sheet PDF (never downloaded here), kept in memory for this session only, never persisted or uploaded.
 * The image only leaves this page by being copied to the clipboard when the student presses send.
 */
import { openPdf } from '../../lib/pdf';
import { getResource, getResourceBlob } from '../library';

export const TARGET_WIDTH_PX = 1600;
/** Memory cap: no canvas above this many pixels (about 48 MB of RGBA). */
export const MAX_PIXELS = 12_000_000;
const MAX_CACHED = 12;

const cache = new Map<string, Blob>();
const pending = new Map<string, Promise<Blob>>();

/** Pure: render scale so the width is about 1600 px, reduced when the page would be too many pixels. */
export function pageScale(widthPts: number, heightPts: number): number {
  if (!(widthPts > 0) || !(heightPts > 0)) return 1;
  return Math.min(TARGET_WIDTH_PX / widthPts, Math.sqrt(MAX_PIXELS / (widthPts * heightPts)));
}

async function render(resourceId: string, page: number): Promise<Blob> {
  const bytes = await getResourceBlob(resourceId);
  if (!bytes) throw new Error('not-cached');
  const { task, doc } = await openPdf(bytes);
  try {
    if (page < 1 || page > doc.numPages) throw new Error('bad-page');
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({ scale: pageScale(base.width, base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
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
