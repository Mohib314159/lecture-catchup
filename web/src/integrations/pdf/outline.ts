/**
 * Heading -> page entries of a cached notes PDF: its bookmarks, or failing that the first lines of each page.
 * Local only, never downloads. Null when the PDF is not cached or cannot be read.
 */
import type { NotesOutlineEntry } from '@core';
import { openPdf } from '../../lib/pdf';
import { getResource, getResourceBlob } from '../../state/library';
import { itemsToLines } from './detect-questions';

export const MAX_PAGES = 300;
export const MAX_MS = 15_000;
const HEAD_LINES = 3;

const cache = new Map<string, NotesOutlineEntry[]>();
export const clearOutlineCache = () => cache.clear();

type Doc = Awaited<ReturnType<typeof openPdf>>['doc'];
type Node = Awaited<ReturnType<Doc['getOutline']>>[number];

async function fromBookmarks(doc: Doc, deadline: number): Promise<NotesOutlineEntry[]> {
  const out: NotesOutlineEntry[] = [];
  const walk = async (nodes: Node[], depth: number): Promise<void> => {
    for (const n of nodes) {
      if (Date.now() > deadline || out.length >= 1000) return;
      try {
        const dest = typeof n.dest === 'string' ? await doc.getDestination(n.dest) : n.dest;
        const ref = dest?.[0];
        if (ref !== undefined && ref !== null) {
          const index = typeof ref === 'number' ? ref : await doc.getPageIndex(ref);
          if (n.title.trim()) out.push({ title: n.title.trim(), page: index + 1 });
        }
      } catch {
        /* a broken bookmark: skip it */
      }
      if (depth < 3 && n.items?.length) await walk(n.items as Node[], depth + 1);
    }
  };
  await walk((await doc.getOutline().catch(() => null)) ?? [], 0);
  return out;
}

async function fromPageTops(doc: Doc, deadline: number): Promise<NotesOutlineEntry[]> {
  const out: NotesOutlineEntry[] = [];
  const seen = new Map<string, number>();
  for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
    if (Date.now() > deadline) break;
    try {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines = itemsToLines(tc.items.filter((i): i is typeof i & { str: string; transform: number[] } => 'str' in i && 'transform' in i));
      page.cleanup();
      for (const l of lines.slice(0, HEAD_LINES)) {
        const title = l.text.trim();
        if (title.length < 4 || title.length > 90) continue;
        const key = title.toLowerCase().replace(/\d+/g, '');
        seen.set(key, (seen.get(key) ?? 0) + 1);
        // A heading that carries on over pages keeps its first page.
        if (seen.get(key) === 1) out.push({ title, page: p });
      }
    } catch {
      /* unreadable page */
    }
  }
  // Lines repeated on many pages are running headers, not headings.
  return out.filter((e) => (seen.get(e.title.toLowerCase().replace(/\d+/g, '')) ?? 0) <= 3);
}

export async function readOutline(resourceId: string): Promise<NotesOutlineEntry[] | null> {
  const key = `${resourceId}:${getResource(resourceId)?.cached?.hash ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let opened: Awaited<ReturnType<typeof openPdf>> | undefined;
  try {
    const blob = await getResourceBlob(resourceId);
    if (!blob) return null;
    const deadline = Date.now() + MAX_MS;
    opened = await openPdf(blob);
    let entries = await fromBookmarks(opened.doc, deadline);
    if (!entries.length) entries = await fromPageTops(opened.doc, deadline);
    cache.set(key, entries);
    return entries;
  } catch {
    return null;
  } finally {
    if (opened) void opened.task.destroy();
  }
}
