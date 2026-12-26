/**
 * Automatic rolling backups + export/download helpers (browser side). Pure logic lives in core/src/backup.ts.
 * Backups are written to chrome.storage.local (extension) or localStorage (website) under STORAGE_KEYS.backups.
 * OWNER: data agent.
 *
 *  - backupNow(reason)       snapshot the current state now (skipped when the content is unchanged)
 *  - withBackup(reason, fn)  snapshot, and run fn only once that copy is stored (use around destructive actions)
 *  - startBackupEffects()    on app start (after a short delay) and every 6 h while open
 */
import { useEffect, useState } from 'react';
import { STORAGE_KEYS, type AppState, type LibrarySnapshot } from '@core';
import {
  MAX_BACKUP_BYTES_EXTENSION,
  MAX_BACKUP_BYTES_WEBSITE,
  addBackup,
  backupToDrop,
  buildCsvTables,
  buildExport,
  exportFileName,
  makeBackupEntry,
  sanitizeBackupList,
  toCsv,
  zipStore,
  type BackupEntry,
  type BackupReason,
} from '@core/backup';
import { toast } from '../lib/toast';
import { actions, getState, isExtension } from './store';

const KEY = STORAGE_KEYS.backups;
const START_DELAY_MS = 4000;
export const BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

/* ---------------- storage ---------------- */

/** Throws if the browser could not read it: an empty answer would be written back over the real list. */
async function readList(): Promise<BackupEntry[]> {
  if (isExtension) return sanitizeBackupList((await chrome.storage.local.get(KEY))[KEY]);
  const raw = localStorage.getItem(KEY);
  try {
    return raw ? sanitizeBackupList(JSON.parse(raw)) : [];
  } catch {
    return []; // damaged text
  }
}

async function writeList(list: BackupEntry[]): Promise<void> {
  if (isExtension) await chrome.storage.local.set({ [KEY]: list });
  else localStorage.setItem(KEY, JSON.stringify(list));
}

/** Write, and if the browser refuses (quota), drop the least useful entry and try again. Returns what was kept. */
async function writeFitting(list: BackupEntry[], entry: BackupEntry): Promise<BackupEntry[]> {
  let l = list;
  for (;;) {
    try {
      await writeList(l);
      return l;
    } catch {
      const drop = backupToDrop(l, entry);
      if (drop < 0) throw new Error('Not enough browser storage left for a backup.');
      l = l.filter((_, i) => i !== drop);
    }
  }
}

/* ---------------- change notification ---------------- */

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof chrome !== 'undefined' && chrome.storage?.onChanged && isExtensionSafe()) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) emit();
  });
}

function isExtensionSafe(): boolean {
  try {
    return isExtension;
  } catch {
    return false; // store.ts is still loading (circular import); the hook below re-reads on mount anyway
  }
}

/** All backups, newest first, kept live. */
export function useBackups(): { backups: BackupEntry[]; loading: boolean } {
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    const load = () =>
      readList().catch((): BackupEntry[] => []).then((l) => {
        if (!live) return;
        setBackups(l);
        setLoading(false);
      });
    void load();
    listeners.add(load);
    return () => {
      live = false;
      listeners.delete(load);
    };
  }, []);
  return { backups, loading };
}

/* ---------------- backing up ---------------- */

let chain: Promise<unknown> = Promise.resolve();
/** One at a time, also across windows, so two of them cannot drop each other's backup. */
const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const run = () => (locks ? (locks.request(KEY, fn) as Promise<T>) : fn());
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
};

const isEmpty = (s: AppState) =>
  ![s.modules, s.lectures, s.sheets, s.sessions, s.notes, s.bookmarks, s.confusions, Object.keys(s.exams ?? {})].some((x) => x?.length);

/** The version of the app itself, for backups. Undefined on the website. */
function appVersion(): string | undefined {
  try {
    return isExtension ? chrome.runtime.getManifest().version : undefined;
  } catch {
    return undefined;
  }
}
const ROUTINE = new Set(['start', 'interval']);

export interface BackupResult {
  /** True if a new entry was stored. */
  added: boolean;
  entry?: BackupEntry;
  /** Why nothing was stored. */
  skipped?: 'unchanged' | 'sample' | 'empty' | 'error';
}

/**
 * Back up the current state (or `state`, if given) now. The state is read synchronously at call time, so calling this
 * right before a destructive action captures the data that is about to go. Never throws.
 */
export function backupNow(reason: BackupReason, state: AppState = getState()): Promise<BackupResult> {
  if (state.isSample && reason !== 'manual') return Promise.resolve({ added: false, skipped: 'sample' });
  // An empty app must not push real backups out of the rolling window.
  if (isEmpty(state) && ROUTINE.has(reason)) return Promise.resolve({ added: false, skipped: 'empty' });
  const entry = makeBackupEntry(state, reason, new Date(), appVersion());
  return serial(async (): Promise<BackupResult> => {
    try {
      const list = await readList();
      const r = addBackup(list, entry, { maxBytes: isExtension ? MAX_BACKUP_BYTES_EXTENSION : MAX_BACKUP_BYTES_WEBSITE });
      if (!r.added) return { added: false, skipped: 'unchanged' };
      const kept = await writeFitting(r.list, entry);
      emit();
      return { added: kept.some((b) => b.id === entry.id), entry };
    } catch {
      return { added: false, skipped: 'error' };
    }
  });
}

const noRoom = () => toast('There was no room to save a backup first, so nothing was changed. You can export one in Settings.', undefined, 8000);

/**
 * Back up the data as it is now, and only then run `fn`. If the copy could not be stored `fn` does not run,
 * `onFail` tells the student, and the answer is false. Use around import, restore, clear and reset.
 */
export async function withBackup(reason: BackupReason, fn: () => void, onFail: () => void = noRoom): Promise<boolean> {
  const r = await backupNow(reason);
  if (r.skipped === 'error') {
    onFail();
    return false;
  }
  fn();
  return true;
}

/** Start-up backup and a 6-hourly backup while the app stays open. */
export function startBackupEffects(): () => void {
  const first = setTimeout(() => void backupNow('start'), START_DELAY_MS);
  const every = setInterval(() => void backupNow('interval'), BACKUP_INTERVAL_MS);
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

export async function deleteBackup(id: string): Promise<void> {
  await serial(async () => {
    const list = await readList();
    await writeList(list.filter((b) => b.id !== id));
    emit();
  });
}

/** Replace the current data with a backup. The current data is backed up first. */
export function restoreBackup(entry: BackupEntry, onFail?: () => void): Promise<boolean> {
  return withBackup('before-restore', () => actions.importJSON(JSON.stringify(entry.state)), onFail);
}

/* ---------------- export / download ---------------- */

/** Library metadata from the extension, if any (file bytes are never read). */
export async function readLibrarySnapshot(): Promise<LibrarySnapshot | null> {
  try {
    if (isExtension) {
      const r = await chrome.storage.local.get(STORAGE_KEYS.library);
      return (r[STORAGE_KEYS.library] as LibrarySnapshot | undefined) ?? null;
    }
  } catch {
    /* no library */
  }
  return null;
}

/**
 * Titles of PDFs a backup lists as added by hand (`local:<hash>`) that this browser does not have.
 * Backups hold no file bytes, so nothing is restored for them; adding the same file again gives the same id.
 */
export function missingLocalPdfs(library: LibrarySnapshot | undefined, state: AppState, have: ReadonlySet<string>): string[] {
  return Object.values(library?.resources ?? {})
    .filter((r) => r.id.startsWith('local:') && !r.removed && !have.has(r.id) && !state.resourceEdits?.[r.id]?.hidden)
    .map((r) => state.resourceEdits?.[r.id]?.title ?? r.title)
    .sort((a, b) => a.localeCompare(b));
}

export function saveBlob(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Download the versioned JSON backup (catch-up-backup-YYYY-MM-DD.json). */
export async function downloadBackupFile(date: string): Promise<void> {
  const file = buildExport(getState(), { library: await readLibrarySnapshot(), appVersion: appVersion() });
  saveBlob(exportFileName(date), JSON.stringify(file, null, 2), 'application/json');
}

export function csvTables(): { name: string; text: string; rows: number }[] {
  return buildCsvTables(getState()).map((t) => ({ name: t.name, text: toCsv(t.header, t.rows), rows: t.rows.length }));
}

export function downloadCsv(name: string, date: string): void {
  const t = csvTables().find((x) => x.name === name);
  if (t) saveBlob(exportFileName(date, 'csv', `catch-up-${t.name}`), t.text, 'text/csv;charset=utf-8');
}

/** One ZIP with every CSV, so the browser asks for a single download. */
export function downloadAllCsvZip(date: string): void {
  const enc = new TextEncoder();
  const zip = zipStore(csvTables().map((t) => ({ name: exportFileName(date, 'csv', `catch-up-${t.name}`), data: enc.encode(t.text) })));
  saveBlob(exportFileName(date, 'zip', 'catch-up-csv'), zip as unknown as BlobPart, 'application/zip');
}
