/**
 * What was watched while it could not be saved. Catch-up restarts for an update, and a lecture that is open then goes on
 * running the old copy, which can no longer reach what is saved; or the page closes before that was read even once. It
 * waits in the page's own localStorage, and the next Echo360 page puts it with the rest. One entry per visit, holding
 * that visit's totals, so adding it twice changes nothing (see the merge scheme in watch-tracker.ts).
 */
import type { EchoWatchRecord } from '@core';
import { mergeWatchRecords, type TrackedWatchRecord } from './watch-tracker';

export const KEPT_KEY = 'lc-kept:';

export interface Kept {
  key: string;
  /** As stored, to see whether the page it is from has written again since. */
  raw: string;
  rec: TrackedWatchRecord;
}

export function keepHere(visit: string, rec: TrackedWatchRecord): void {
  try {
    localStorage.setItem(KEPT_KEY + visit, JSON.stringify(rec));
  } catch {
    /* storage blocked: nothing else can be done here */
  }
}

/** The page can write here too, so only what looks like a record counts (the merge cleans the rest). */
export function keptHere(): Kept[] {
  const out: Kept[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      const raw = key.startsWith(KEPT_KEY) ? localStorage.getItem(key) : null;
      if (!raw) continue;
      try {
        const rec = JSON.parse(raw) as TrackedWatchRecord | null;
        if (typeof rec?.lessonId === 'string' && rec.lessonId && rec.lessonId.length <= 300 && Date.parse(rec.updatedAt) > 0) out.push({ key, raw, rec });
      } catch {
        /* not ours */
      }
    }
  } catch {
    /* storage blocked */
  }
  return out;
}

export function dropKept(kept: readonly Kept[]): void {
  try {
    for (const k of kept) if (localStorage.getItem(k.key) === k.raw) localStorage.removeItem(k.key);
  } catch {
    /* storage blocked */
  }
}

/** Put `rec` with what is saved for its lecture, as if it had been saved when it was written. */
export function addLate(map: Record<string, EchoWatchRecord>, rec: EchoWatchRecord): Record<string, EchoWatchRecord> {
  const saved = map[rec.lessonId];
  const at = Math.max(Date.parse(rec.updatedAt), Date.parse(saved?.updatedAt ?? '') || 0);
  return { ...map, [rec.lessonId]: mergeWatchRecords(saved, rec, at) };
}
