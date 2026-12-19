/**
 * Bookmarks, notes and confusion flags captured on the player. Appended to chrome.storage.local
 * [STORAGE_KEYS.captures] as CaptureEvent[] (deduped by id, newest 500 kept); the app merges them
 * into AppState idempotently. Pure helpers; the write lives in the controller.
 */
import type { BookmarkTag, CaptureEvent } from '@core';

export const MAX_CAPTURES = 500;
export const BOOKMARK_TAGS: { tag: BookmarkTag; label: string }[] = [
  { tag: 'definition', label: 'Definition' },
  { tag: 'theorem', label: 'Theorem' },
  { tag: 'proof', label: 'Proof' },
  { tag: 'example', label: 'Example' },
  { tag: 'difficult', label: 'Difficult' },
  { tag: 'unclear', label: 'Unclear' },
];
const TAGS = new Set<string>([...BOOKMARK_TAGS.map((t) => t.tag), 'other']);
const KINDS = new Set(['bookmark', 'note', 'confusion']);
/** Longest text kept from a quick capture. */
export const MAX_TEXT = 4000;

export function makeCapture(
  id: string,
  kind: CaptureEvent['kind'],
  lessonId: string,
  sec: number | undefined,
  nowMs: number,
  text?: string,
  tag?: BookmarkTag,
): CaptureEvent {
  const ev: CaptureEvent = { id, kind, lessonId, at: new Date(nowMs).toISOString() };
  if (typeof sec === 'number' && Number.isFinite(sec) && sec >= 0) ev.sec = Math.round(sec * 10) / 10;
  const t = text?.trim();
  if (t) ev.text = t.slice(0, MAX_TEXT);
  if (tag && TAGS.has(tag)) ev.tag = tag;
  return ev;
}

function valid(x: unknown): x is CaptureEvent {
  if (!x || typeof x !== 'object') return false;
  const c = x as Partial<CaptureEvent>;
  return typeof c.id === 'string' && !!c.id && KINDS.has(c.kind as string) && typeof c.lessonId === 'string' && typeof c.at === 'string';
}

/** Stored list plus `ev` (ignored if its id already exists), newest MAX_CAPTURES kept, oldest first. */
export function appendCapture(stored: unknown, ev: CaptureEvent): CaptureEvent[] {
  const list = Array.isArray(stored) ? stored.filter(valid) : [];
  const seen = new Set<string>();
  const out: CaptureEvent[] = [];
  for (const c of list) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  if (!seen.has(ev.id)) out.push(ev);
  return out.length > MAX_CAPTURES ? out.slice(out.length - MAX_CAPTURES) : out;
}
