/**
 * PDF helpers on top of PDF.js. OWNER: pdf agent.
 * CONTRACT: extractPdfText is used by universal search to index cached PDFs page by page.
 *
 * pdfjs-dist is loaded lazily (dynamic import) so the dashboard's first load never pays for it.
 * Everything pdfjs needs (worker, cMaps, standard fonts, wasm, ICC) is served from our own origin;
 * nothing is fetched from a CDN and nothing evaluates PDF scripts.
 */
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from 'pdfjs-dist';

export interface PdfPageText {
  /** 1-based page number. */
  page: number;
  text: string;
}

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit tested)
// ---------------------------------------------------------------------------------------------

/** PDF.js "scale 1" is 72 units per inch; CSS is 96 px per inch. Zoom percentages are relative to CSS size. */
export const CSS_UNITS = 96 / 72;
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 5;

/** Clamp a (possibly fractional / NaN) page number into 1..count. */
export function clampPage(page: number, count: number): number {
  if (!Number.isFinite(page) || count < 1) return 1;
  return Math.min(Math.max(Math.round(page), 1), count);
}

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.min(Math.max(z, MIN_ZOOM), MAX_ZOOM);
}

/** Next zoom stop above `z` (relative zoom, 1 = 100%). */
export function zoomIn(z: number): number {
  const next = ZOOM_STEPS.find((s) => s > z + 0.005);
  return clampZoom(next ?? z);
}

/** Next zoom stop below `z`. */
export function zoomOut(z: number): number {
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) if (ZOOM_STEPS[i] < z - 0.005) return clampZoom(ZOOM_STEPS[i]);
  return clampZoom(z);
}

/** Relative zoom (1 = 100%) that makes the widest page fill `containerWidth` minus padding on both sides. */
export function fitWidthZoom(containerWidth: number, widestPagePts: number, padding = 32): number {
  if (containerWidth <= 0 || widestPagePts <= 0) return 1;
  return clampZoom((containerWidth - padding * 2) / (widestPagePts * CSS_UNITS));
}

/**
 * Zoom for reading a sheet whose margins have been cut off: as large as is comfortable, with room beside the text for
 * the pen marks. `h` is given for a single page, which then fits on one screen unless that would make it small.
 */
export function fitTextZoom(room: { w: number; h: number }, text: { w: number; h?: number }): number {
  if (room.w <= 0 || text.w <= 0) return 1;
  const side = room.w >= 1100 ? 132 : room.w >= 600 ? 88 : 20;
  const wide = Math.min((room.w - side * 2) / (text.w * CSS_UNITS), 1.75);
  const tall = text.h ? room.h / (text.h * CSS_UNITS) : 0;
  return clampZoom(tall >= 1.2 ? Math.min(wide, tall) : wide);
}

/** The part of a rendered page with anything on it; undefined for a blank one. */
export function inkBox({ data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>): { l: number; t: number; r: number; b: number } | undefined {
  let l = width;
  let t = height;
  let r = -1;
  let b = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
    }
  }
  return r < 0 ? undefined : { l, t, r: r + 1, b: b + 1 };
}

/** Cumulative top offsets (px) of each page in a vertical column, plus the total height. */
export function pageOffsets(heights: number[], gap: number, pad: number): { tops: number[]; total: number } {
  const tops: number[] = [];
  let y = pad;
  for (const h of heights) {
    tops.push(y);
    y += h + gap;
  }
  return { tops, total: y - gap + pad };
}

/** Index (0-based) of the page containing vertical position `y`; positions in gaps map to the page above. */
export function pageIndexAt(tops: number[], y: number): number {
  if (tops.length === 0) return 0;
  let lo = 0;
  let hi = tops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface TextItemLike {
  str: string;
  hasEOL?: boolean;
}

/** Join PDF.js text items into readable text: line breaks where PDF.js reports them, whitespace tidied. */
export function itemsToText(items: readonly TextItemLike[]): string {
  let out = '';
  for (const it of items) {
    out += it.str;
    if (it.hasEOL) out += '\n';
  }
  return out
    .replace(/[ \t\u00a0\u2009\u202f]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Fold a single character for searching: NFKC (so ligatures match), lower case, any whitespace -> ' '. */
function foldChar(c: string): string {
  if (/\s/.test(c)) return ' ';
  return c.normalize('NFKC').toLowerCase();
}

export interface SearchIndex {
  /** Folded text: lower case, whitespace runs collapsed, a space at each reported line end. */
  text: string;
  /** For each char of `text`, the text item it came from and its offset in that item's `str`. */
  itemOf: Int32Array;
  offOf: Int32Array;
  itemLengths: number[];
}

export function buildSearchIndex(items: readonly TextItemLike[]): SearchIndex {
  const chars: string[] = [];
  const itemOf: number[] = [];
  const offOf: number[] = [];
  const push = (s: string, item: number, off: number) => {
    for (const ch of s) {
      if (ch === ' ' && (chars.length === 0 || chars[chars.length - 1] === ' ')) continue;
      chars.push(ch);
      itemOf.push(item);
      offOf.push(off);
    }
  };
  items.forEach((it, i) => {
    for (let j = 0; j < it.str.length; j++) {
      const cp = it.str.codePointAt(j)!;
      const c = String.fromCodePoint(cp);
      push(foldChar(c), i, j);
      if (c.length === 2) j++;
    }
    if (it.hasEOL) push(' ', i, it.str.length);
  });
  return { text: chars.join(''), itemOf: Int32Array.from(itemOf), offOf: Int32Array.from(offOf), itemLengths: items.map((i) => i.str.length) };
}

/** Normalise a user query the same way page text is folded. */
export function foldQuery(q: string): string {
  let out = '';
  for (const ch of q) {
    const f = foldChar(ch);
    for (const c of f) {
      if (c === ' ' && (out === '' || out.endsWith(' '))) continue;
      out += c;
    }
  }
  return out.replace(/ $/, '');
}

export interface MatchRange {
  start: number;
  end: number;
}

/** Non-overlapping case-insensitive matches of `query` in an index, as [start, end) offsets into index.text. */
export function findMatches(index: SearchIndex, query: string): MatchRange[] {
  const q = foldQuery(query);
  if (!q) return [];
  const out: MatchRange[] = [];
  let from = 0;
  for (;;) {
    const at = index.text.indexOf(q, from);
    if (at < 0) break;
    out.push({ start: at, end: at + q.length });
    from = at + q.length;
  }
  return out;
}

export interface MatchSegment {
  item: number;
  from: number;
  to: number;
}

/** Which characters of which text items a match covers (synthetic line-end spaces are dropped). */
export function matchSegments(index: SearchIndex, m: MatchRange): MatchSegment[] {
  const segs: MatchSegment[] = [];
  for (let k = m.start; k < m.end; k++) {
    const item = index.itemOf[k];
    const off = index.offOf[k];
    if (off >= index.itemLengths[item]) continue; // synthetic
    const last = segs[segs.length - 1];
    if (last && last.item === item) {
      last.from = Math.min(last.from, off);
      last.to = Math.max(last.to, off + 1);
    } else segs.push({ item, from: off, to: off + 1 });
  }
  return segs;
}

function readBlob(b: Blob): Promise<ArrayBuffer> {
  if (typeof b.arrayBuffer === 'function') return b.arrayBuffer();
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer);
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });
}

/** True if the bytes start with the %PDF- signature. */
export async function isPdf(data: Blob | ArrayBuffer): Promise<boolean> {
  const buf = data instanceof Blob ? await readBlob(data.slice(0, 1024)) : data.slice(0, 1024);
  // Spec allows the header within the first 1024 bytes; browsers accept leading junk.
  return new TextDecoder('latin1').decode(buf).includes('%PDF-');
}

/** Only https links may be opened from a PDF. */
export function safeExternalUrl(u: string): string | null {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// PDF.js loading (lazy)
// ---------------------------------------------------------------------------------------------

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;

/** Lazily import pdfjs-dist (its own chunk) and point it at the bundled worker. */
export function loadPdfjs(): Promise<PdfJs> {
  pdfjsPromise ??= import('pdfjs-dist').then((m) => {
    m.GlobalWorkerOptions.workerSrc = workerUrl;
    return m;
  });
  return pdfjsPromise;
}

function assetBase(): string {
  // Copied next to index.html by the pdfjs assets Vite plugin (see vite.config.ts).
  return new URL('pdfjs/', document.baseURI).href;
}

export class PdfPasswordError extends Error {
  constructor() {
    super('This PDF is password protected.');
    this.name = 'PdfPasswordError';
  }
}

/**
 * Open a document with the hardened option set. Caller must `destroy()` the returned task.
 * Without `worker`, pdf.js starts a new one for this document, which takes far longer than opening it.
 */
export async function openPdf(data: Blob | ArrayBuffer, worker?: PDFWorker): Promise<{ task: PDFDocumentLoadingTask; doc: PDFDocumentProxy }> {
  const pdfjs = await loadPdfjs();
  // pdf.js transfers the buffer to its worker, so hand it a private copy of any caller-owned buffer.
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : new Uint8Array(data.slice(0));
  const base = assetBase();
  const task = pdfjs.getDocument({
    data: bytes,
    ...(worker ? { worker } : {}),
    // pdfjs 6 has no eval/new Function path at all (the old isEvalSupported option is gone), and we never load the
    // scripting sandbox (pdf.sandbox.mjs / quickjs), so PDF JavaScript cannot run.
    enableXfa: false,
    useWasm: true, // JPX/JBIG2/ICC decoders; they degrade gracefully when the CSP forbids wasm
    wasmUrl: `${base}wasm/`,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    iccUrl: `${base}iccs/`,
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    return { task, doc };
  } catch (e) {
    void task.destroy();
    if (e && typeof e === 'object' && (e as { name?: string }).name === 'PasswordException') throw new PdfPasswordError();
    throw e;
  }
}

const PAGES_AT_ONCE = 8;

/** Extract text per page. Scanned/handwritten pages return ''. Never evaluates PDF scripts. */
export async function extractPdfText(data: Blob | ArrayBuffer, worker?: PDFWorker): Promise<PdfPageText[]> {
  const { task, doc } = await openPdf(data, worker);
  try {
    const read = async (p: number): Promise<PdfPageText> => {
      try {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        const text = itemsToText(tc.items.filter((i): i is typeof i & { str: string } => 'str' in i) as TextItemLike[]);
        page.cleanup();
        return { page: p, text };
      } catch {
        return { page: p, text: '' };
      }
    };
    const out: PdfPageText[] = [];
    // A few pages are asked for together, so the worker never waits for the next request.
    for (let p = 1; p <= doc.numPages; p += PAGES_AT_ONCE) {
      out.push(...(await Promise.all(Array.from({ length: Math.min(PAGES_AT_ONCE, doc.numPages - p + 1) }, (_, i) => read(p + i)))));
    }
    return out;
  } finally {
    await task.destroy();
  }
}

/** A file that takes longer than this is given up on, so one bad PDF can't hold up the rest. */
const READ_TIMEOUT_MS = 60_000;
const IDLE_CLOSE_MS = 5_000;

/**
 * extractPdfText for many files, on one pdf.js worker that stays open between them and closes when idle.
 * Call it for one file at a time.
 */
export function pdfTextReader(): (data: Blob | ArrayBuffer) => Promise<PdfPageText[]> {
  let worker: PDFWorker | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    worker?.destroy();
    worker = null;
  };
  return async (data) => {
    clearTimeout(idle);
    const pdfjs = await loadPdfjs();
    if (!worker || worker.destroyed) worker = new pdfjs.PDFWorker();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        extractPdfText(data, worker),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            close(); // stuck: the next file gets a fresh one
            reject(new Error('This PDF took too long to read.'));
          }, READ_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      idle = setTimeout(close, IDLE_CLOSE_MS);
    }
  };
}
