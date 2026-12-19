/**
 * Bookmark / note / confusion actions. Every change goes through mutate(); removals offer undo and
 * leave a tombstone for items that came from an overlay capture so they are not merged back.
 */
import type { Bookmark, BookmarkTag, Confusion, ISODate, Note, NoteTarget } from '@core';
import { withTombstone } from '@core/captures';
import { mutate } from './store';
import { toast } from '../lib/toast';

const uid = () => Math.random().toString(36).slice(2, 10);
const nowISO = () => new Date().toISOString();

type Coll = 'bookmarks' | 'notes' | 'confusions';

function removeWithUndo<T extends { id: string }>(coll: Coll, id: string, label: string) {
  let removed: T | undefined;
  let index = -1;
  mutate((s) => {
    const arr = (s[coll] ?? []) as unknown as T[];
    index = arr.findIndex((x) => x.id === id);
    if (index < 0) return s;
    removed = arr[index];
    return { ...s, [coll]: arr.filter((x) => x.id !== id), deletedCaptureIds: withTombstone(s, id) };
  });
  if (!removed) return;
  const item = removed;
  const at = index;
  toast(`${label} deleted`, {
    label: 'Undo',
    run: () =>
      mutate((s) => {
        const arr = [...((s[coll] ?? []) as unknown as T[])];
        if (arr.some((x) => x.id === id)) return s;
        arr.splice(Math.min(at, arr.length), 0, item);
        const cid = id.startsWith('cap:') ? id.slice(4) : undefined;
        return {
          ...s,
          [coll]: arr,
          deletedCaptureIds: cid && s.deletedCaptureIds ? s.deletedCaptureIds.filter((x) => x !== cid) : s.deletedCaptureIds,
        };
      }),
  });
}

/* ------------------------------ bookmarks ------------------------------ */

export function addBookmark(b: { lectureId: string; sec: number; label?: string; tag?: BookmarkTag }): string {
  const id = `bm-${uid()}`;
  const bm: Bookmark = { id, lectureId: b.lectureId, sec: Math.max(0, Math.floor(b.sec)), createdAt: nowISO() };
  if (b.label?.trim()) bm.label = b.label.trim();
  if (b.tag) bm.tag = b.tag;
  mutate((s) => ({ ...s, bookmarks: [...(s.bookmarks ?? []), bm] }));
  return id;
}

export function updateBookmark(id: string, patch: Partial<Pick<Bookmark, 'sec' | 'label' | 'tag'>>) {
  mutate((s) => ({ ...s, bookmarks: (s.bookmarks ?? []).map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
}

export function removeBookmark(id: string) {
  removeWithUndo<Bookmark>('bookmarks', id, 'Bookmark');
}

/* -------------------------------- notes -------------------------------- */

export function addNote(n: { target: NoteTarget; body: string; weak?: boolean }): string {
  const id = `nt-${uid()}`;
  const t = nowISO();
  const note: Note = { id, target: n.target, body: n.body, createdAt: t, updatedAt: t, ...(n.weak ? { weak: true } : {}) };
  mutate((s) => ({ ...s, notes: [...(s.notes ?? []), note] }));
  return id;
}

export function updateNote(id: string, patch: Partial<Pick<Note, 'body' | 'target' | 'weak'>>) {
  mutate((s) => {
    const cur = (s.notes ?? []).find((n) => n.id === id);
    if (!cur) return s;
    if (patch.body !== undefined && patch.body === cur.body && patch.target === undefined && patch.weak === undefined) return s;
    return { ...s, notes: (s.notes ?? []).map((n) => (n.id === id ? { ...n, ...patch, updatedAt: nowISO() } : n)) };
  });
}

export function removeNote(id: string) {
  removeWithUndo<Note>('notes', id, 'Note');
}

export function toggleWeak(id: string) {
  mutate((s) => ({ ...s, notes: (s.notes ?? []).map((n) => (n.id === id ? { ...n, weak: !n.weak, updatedAt: nowISO() } : n)) }));
}

/* ----------------------------- confusions ----------------------------- */

export function addConfusion(c: { target: NoteTarget; text: string; confidence?: Confusion['confidence']; reviewOn?: ISODate }): string {
  const id = `cf-${uid()}`;
  const item: Confusion = { id, target: c.target, text: c.text, resolved: false, createdAt: nowISO() };
  if (c.confidence) item.confidence = c.confidence;
  if (c.reviewOn) item.reviewOn = c.reviewOn;
  mutate((s) => ({ ...s, confusions: [...(s.confusions ?? []), item] }));
  return id;
}

export function updateConfusion(id: string, patch: Partial<Pick<Confusion, 'text' | 'confidence' | 'target' | 'reviewOn'>>) {
  mutate((s) => ({ ...s, confusions: (s.confusions ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
}

/** Marks it understood. Never called automatically: finishing a lecture does not resolve confusion. */
export function resolveConfusion(id: string) {
  mutate((s) => ({
    ...s,
    confusions: (s.confusions ?? []).map((c) => (c.id === id && !c.resolved ? { ...c, resolved: true, resolvedAt: nowISO() } : c)),
  }));
}

export function unresolveConfusion(id: string) {
  mutate((s) => ({
    ...s,
    confusions: (s.confusions ?? []).map((c) => {
      if (c.id !== id || !c.resolved) return c;
      const { resolvedAt: _r, ...rest } = c;
      return { ...rest, resolved: false };
    }),
  }));
}

/** Pass null to clear the review date. */
export function scheduleReview(id: string, date: ISODate | null) {
  mutate((s) => ({
    ...s,
    confusions: (s.confusions ?? []).map((c) => {
      if (c.id !== id) return c;
      if (date) return { ...c, reviewOn: date };
      const { reviewOn: _r, ...rest } = c;
      return rest;
    }),
  }));
}

export function removeConfusion(id: string) {
  removeWithUndo<Confusion>('confusions', id, 'Confusion');
}

/* ------------------------ debounced autosave + drafts ------------------------ */

export interface Autosave<T> {
  /** Queue a value; the last one wins after `ms` of quiet. */
  push(value: T): void;
  /** Write any pending value now (call on blur, unmount, close). */
  flush(): void;
  cancel(): void;
  pending(): boolean;
}

export function createAutosave<T>(save: (value: T) => void, ms = 600): Autosave<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let has = false;
  let latest: T;
  const run = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!has) return;
    has = false;
    save(latest);
  };
  return {
    push(v) {
      latest = v;
      has = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, ms);
    },
    flush: run,
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      has = false;
    },
    pending: () => has,
  };
}

const DRAFT_PREFIX = 'lc:draft:';

/** Stable localStorage key for the editor draft of a note or a new note on a target. */
export function draftKey(noteId: string | undefined, target?: NoteTarget): string {
  if (noteId) return `${DRAFT_PREFIX}note:${noteId}`;
  const t = target ?? { kind: 'general' as const };
  const id = 'id' in t ? t.id : '';
  const q = t.kind === 'sheet' ? t.questionId ?? '' : '';
  return `${DRAFT_PREFIX}new:${t.kind}:${id}:${q}`;
}

export function loadDraft(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function saveDraft(key: string, text: string) {
  try {
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch {
    /* quota or private mode */
  }
}

export function clearDraft(key: string) {
  saveDraft(key, '');
}
