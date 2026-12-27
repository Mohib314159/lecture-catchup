/**
 * Upgrade safety. Before stored data from another schema version is migrated (and so later overwritten),
 * the raw stored copy is kept aside: the last 3, bounded in size. If it cannot be migrated at all, saving
 * is blocked so the original stays exactly as it is until the user restores, imports or clears.
 * Kept separate from the rolling backups because it must work synchronously at boot and on unreadable data.
 */
import { useSyncExternalStore } from 'react';
import { migrateState, SCHEMA_VERSION, type AppState } from '@core';

export const SNAPSHOT_KEY = 'lc:preUpgrade';
export const MAX_SNAPSHOTS = 3;
/** Character budgets: localStorage is shared with the live state, chrome.storage is roomier. */
export const MAX_CHARS_LOCAL = 1_500_000;
export const MAX_CHARS_EXTENSION = 4_000_000;

export interface Snapshot {
  at: string;
  /** Schema the data was written with, if it could be read. */
  fromSchema?: number;
  raw: string;
}

const hasChrome = () => typeof chrome !== 'undefined' && !!chrome.storage?.local && location.protocol === 'chrome-extension:';

const clean = (x: unknown): Snapshot[] =>
  Array.isArray(x) ? (x.filter((s) => s && typeof s.raw === 'string' && typeof s.at === 'string') as Snapshot[]) : [];

/** Newest first; identical content is not stored twice. The newest is always kept. */
export function addSnapshot(list: Snapshot[], next: Snapshot, maxChars: number): Snapshot[] {
  if (list.some((s) => s.raw === next.raw)) return list;
  const out = [next, ...list].slice(0, MAX_SNAPSHOTS);
  while (out.length > 1 && out.reduce((n, s) => n + s.raw.length, 0) > maxChars) out.pop();
  return out;
}

function readLocal(): Snapshot[] {
  try {
    return clean(JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

function writeLocal(next: Snapshot) {
  let list = addSnapshot(readLocal(), next, MAX_CHARS_LOCAL);
  for (;;) {
    try {
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(list));
      return;
    } catch {
      if (list.length <= 1) return;
      list = list.slice(0, -1);
    }
  }
}

async function writeExtension(next: Snapshot): Promise<void> {
  if (!hasChrome()) return;
  try {
    const got = await chrome.storage.local.get(SNAPSHOT_KEY);
    await chrome.storage.local.set({ [SNAPSHOT_KEY]: addSnapshot(clean(got[SNAPSHOT_KEY]), next, MAX_CHARS_EXTENSION) });
  } catch {
    /* the localStorage copy still exists */
  }
}

export async function listSnapshots(): Promise<Snapshot[]> {
  let ext: Snapshot[] = [];
  if (hasChrome()) {
    try {
      ext = clean((await chrome.storage.local.get(SNAPSHOT_KEY))[SNAPSHOT_KEY]);
    } catch {
      /* ignore */
    }
  }
  const seen = new Set<string>();
  return [...ext, ...readLocal()]
    .sort((a, b) => b.at.localeCompare(a.at))
    .filter((s) => !seen.has(s.raw) && !!seen.add(s.raw))
    .slice(0, MAX_SNAPSHOTS);
}

/* ---------------- blocked saving ---------------- */

let blocked = false;
const subs = new Set<() => void>();

export const isSaveBlocked = () => blocked;

export function setSaveBlocked(v: boolean) {
  if (blocked === v) return;
  blocked = v;
  subs.forEach((f) => f());
}

/** True while stored data could not be opened and nothing is being written over it. */
export function useSaveBlocked(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    isSaveBlocked,
    isSaveBlocked,
  );
}

/* ---------------- failed saving ---------------- */

let failed = false;

/** The last save did not reach the disk: the browser's storage, or the disk, is full. */
export function setSaveFailed(v: boolean) {
  if (failed === v) return;
  failed = v;
  subs.forEach((f) => f());
}

export const isSaveFailed = () => failed;

export function useSaveFailed(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => failed,
    () => failed,
  );
}

/* ---------------- opening stored data ---------------- */

export interface Opened {
  /** Migrated state, or null when it could not be opened (saving is then blocked). */
  state: AppState | null;
  /** True when the stored copy was from another version. */
  upgraded: boolean;
  /** True when it was written by a newer version of the app. */
  newer: boolean;
  /** Resolves when the pre-upgrade copy is safely written; await before overwriting the stored copy. */
  saved: Promise<void>;
}

/** Migrate a stored value (JSON text or object), keeping the original first if it is not current. */
export function openStored(stored: unknown, migrate: (x: unknown) => AppState = migrateState): Opened {
  let value: any = stored;
  let state: AppState | null = null;
  try {
    if (typeof stored === 'string') value = JSON.parse(stored);
  } catch {
    value = undefined;
  }
  const current = value?.version === SCHEMA_VERSION;
  const raw = typeof stored === 'string' ? stored : JSON.stringify(stored);
  const snap: Snapshot = { at: new Date().toISOString(), fromSchema: typeof value?.version === 'number' ? value.version : undefined, raw };
  // Before migrating: a migration must never be able to touch the only copy.
  if (!current) writeLocal(snap);
  try {
    state = migrate(typeof stored === 'string' ? JSON.parse(stored) : stored);
  } catch {
    state = null;
  }
  if (!state) {
    if (current) writeLocal(snap);
    setSaveBlocked(true);
  }
  const newer = typeof value?.version === 'number' && value.version > SCHEMA_VERSION;
  return { state, upgraded: !current, newer, saved: !current || !state ? writeExtension(snap) : Promise.resolve() };
}
