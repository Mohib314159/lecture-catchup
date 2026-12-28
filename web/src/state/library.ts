/**
 * Library state API (Moodle resources + cached PDFs). OWNER: library agent.
 * Other features (sheet workspace, search, inbox, Today) use only these exports.
 *
 * Read
 *   useLibrary({ includeHidden? })   resources with user edits applied (stable reference between changes)
 *   useResource(id) / getResource(id)
 *   resourceForSheet(sheetId) / useResourceForSheet(sheetId)
 *   suggestionsForSheet(sheetOrId)   [{ resource, score, reason }] best first, never solutions
 *   solutionsForSheet(sheetOrId)     solutions with the same module + number (for an explicit "Show solutions")
 *   getResourceBlob(id)              cached bytes or null (works offline)
 *   useLibraryStatus() / useDownload(id) / useCacheCap()
 * Write
 *   cacheResource(id, opts | onProgress(fraction))   authorised download + validation + IndexedDB
 *   checkForUpdates(ids?)  removeCached(id)  clearCached({ moduleId? })  importLocalPdf(file, opts)
 *   linkSheet(sheetId, resourceId | null)  editResource(id, patch | null)  setLibraryPrefs(patch)
 *   syncLibraryNow()  cancelLibraryWork()  startLibraryEffects()
 *
 * Storage: LibrarySnapshot in chrome.storage.local (extension) or localStorage (website, imports only);
 * file bytes in IndexedDB (lib/idb.ts); user edits in AppState.resourceEdits (backed up with the plan).
 * Never stores cookies, tokens or the sesskey.
 */
import { useSyncExternalStore } from 'react';
import { courseRelevance, MSG_MOODLE_SESSION, prefsOf, STORAGE_KEYS, within, type MoodleSessionReply, type LibraryCourse, type LibrarySnapshot, type MoodleSnapshot, type ModuleId, type Preferences, type ProblemSheet, type ResourceEdit, type SyncStatus } from '@core';
import {
  applyAutoLinks,
  autoCacheCandidates,
  autoCacheModuleIds,
  effectiveResources,
  filesNotBack,
  isDownloadable,
  matchSheetResources,
  mergeFileList,
  solutionsForSheet as coreSolutionsForSheet,
  suggestResourcesForSheet,
  updateCheckIds,
  type FilesNotBack,
  type LibraryItem,
} from '@core/library';
import { canRetryNow, initialStatus, mergeSourceStatus, reduceSource, SYNC_STATUS_LOCK, type MachineStatus, type SourceEvent } from '@core/syncstate';
import { recoverInterruptedSync } from './interruptedSync';
import { getState, isExtension, mutate, subscribe as subscribeApp } from './store';
import { navigate } from '../router';
import { blobToBytes, idbFileStore, memoryFileStore, requestPersistentStorage, sha256Hex, type FileStore } from '../lib/idb';
import { MoodleClient, MoodleError, SIGNED_OUT_MESSAGE, type RequestLog } from '../integrations/moodle/client';
import { moodleAccess } from '../integrations/moodle/access';
import { SIGN_IN_LIMIT_MS } from '../integrations/moodle/tab-transport';
import { askForSite, onSiteAccess, siteAllowed } from './siteAccess';
import { syncMoodle, type SyncDiagnostics } from '../integrations/moodle/sync';
import { downloadPdf, DownloadError, failureDetail, FAILURE_TEXT, isTrustedFileUrl, resourceDownloadUrl, type DownloadFailure, type DownloadReport } from '../integrations/moodle/download';
import { importPdfBytes, markChecked, orphanHashes, referencedHashes, releaseHashes, saveVersion, withoutCopy, type CacheDeps } from '../integrations/moodle/cache';
import { downloadReportJSON, libraryDiagnosticsJSON } from '../integrations/moodle/diagnostics';
import { AbortedError, mapPool, sleep, withIdleTimeout, withRetry } from '../integrations/moodle/pool';

export type { FilesNotBack, LibraryItem } from '@core/library';

export const MOODLE_ORIGIN = 'https://moodle.warwick.ac.uk';
const SYNC_INTERVAL_MS = 6 * 3_600_000;
const RETRY_SIGNED_OUT_MS = 30 * 60_000;
const FAILURE_RETRY_MS = 7 * 86_400_000;
const DOWNLOAD_PACING_MS = 400;
/** A download that makes no progress for this long is abandoned (and retried), so one hung file cannot stall the queue. */
export const DOWNLOAD_IDLE_MS = 45_000;
const AUTO_CONCURRENCY = 3;
const MB = 1_048_576;
/** The visible-page importer (extension/src/moodle/content.ts) skips its own sync for 6 h after this. */
const LEGACY_LAST_SYNC_KEY = 'lc:moodleLastSync';
const META_KEY = 'lc:libraryMeta';
const MOODLE_SYNC_LOCK = 'catchup-moodle-sync';
const DIAG_KEY = 'lc:libraryDiagnostics';
const PAGES_KEY = 'lc:libraryPages';

/* ------------------------------------------------------------------ */
/* Storage adapter                                                     */
/* ------------------------------------------------------------------ */

interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(items: Record<string, unknown>): Promise<void>;
  watch(cb: (key: string, value: unknown) => void): () => void;
}

const chromeKV: KV = {
  async get(key) {
    return (await chrome.storage.local.get(key))[key];
  },
  async set(items) {
    await chrome.storage.local.set(items);
  },
  watch(cb) {
    const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local') return;
      for (const [k, c] of Object.entries(changes)) cb(k, c.newValue);
    };
    chrome.storage.onChanged.addListener(fn);
    return () => chrome.storage.onChanged.removeListener(fn);
  },
};

const localKV: KV = {
  async get(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : undefined;
    } catch {
      return undefined;
    }
  },
  async set(items) {
    for (const [k, v] of Object.entries(items)) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {
        // The list of files must not only seem saved. Anything else is worked out again.
        if (k === STORAGE_KEYS.library) throw new Error("The browser's storage is full, so this could not be saved.");
      }
    }
  },
  watch(cb) {
    if (typeof window === 'undefined') return () => undefined;
    const fn = (e: StorageEvent) => {
      if (!e.key) return;
      try {
        cb(e.key, e.newValue ? JSON.parse(e.newValue) : undefined);
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('storage', fn);
    return () => window.removeEventListener('storage', fn);
  },
};

const kv: KV = isExtension ? chromeKV : localKV;
const files: FileStore = typeof indexedDB !== 'undefined' ? idbFileStore() : memoryFileStore();

async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  return locks ? (locks.request(name, fn) as Promise<T>) : fn();
}

/** Runs fn only if no other app window holds the lock (that window is already doing the work). */
async function withLockIfFree(name: string, fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks) return fn();
  await locks.request(name, { ifAvailable: true }, async (lock) => {
    if (lock) await fn();
  });
}

/* ------------------------------------------------------------------ */
/* In-memory state                                                     */
/* ------------------------------------------------------------------ */

interface Meta {
  lastAttemptAt?: number;
  lastOkAt?: number;
  /** Resources automatic download skipped for a lasting reason (not a PDF, too big...), retried after a week. */
  failures: Record<string, FailureEntry>;
  /** Failures are forgotten when the downloader's behaviour changes (so a fix is not shadowed by old results). */
  downloaderVersion?: number;
}

export interface FailureEntry {
  failure: DownloadFailure;
  at: string;
  /** Plain sentence shown next to the resource. */
  detail?: string;
  report?: Partial<DownloadReport>;
}

/** Bump when download validation changes in a way that can turn earlier failures into successes. */
export const DOWNLOADER_VERSION = 3;

export interface DownloadProgress {
  loaded: number;
  total?: number;
}

export interface AutoCacheProgress {
  running: boolean;
  done: number;
  total: number;
  /** Stopped because offline storage reached the cap. */
  full?: boolean;
}

export interface LibraryStatusView {
  /** False on the website build: Moodle sync and downloads need the extension app. */
  available: boolean;
  loaded: boolean;
  moodle: MachineStatus;
  library: MachineStatus;
  syncing: boolean;
  lastSyncedAt?: string;
  usage: { count: number; bytes: number };
  downloads: Record<string, DownloadProgress>;
  autoCache: AutoCacheProgress;
  /** Resource id -> why its last download failed (cleared on success). */
  failures: Record<string, FailureEntry>;
}

let snapshot: LibrarySnapshot = { resources: {} };
let status: { moodle: MachineStatus; library: MachineStatus } = { moodle: initialStatus(), library: initialStatus() };
let meta: Meta = { failures: {} };
let usage = { count: 0, bytes: 0 };
let downloads: Record<string, DownloadProgress> = {};
let autoCache: AutoCacheProgress = { running: false, done: 0, total: 0 };
let loaded = false;
let loading: Promise<void> | null = null;
const staleSignedOut: ('moodle' | 'library')[] = [];
let syncPromise: Promise<void> | null = null;
let syncCtrl: AbortController | null = null;
let autoPromise: Promise<void> | null = null;
let autoCtrl: AbortController | null = null;
const inflight = new Map<string, { promise: Promise<Blob>; ctrl: AbortController }>();
const listeners = new Set<() => void>();

let view: LibraryStatusView = buildView();
function buildView(): LibraryStatusView {
  return {
    available: isExtension,
    loaded,
    moodle: status.moodle,
    library: status.library,
    syncing: !!syncPromise,
    lastSyncedAt: snapshot.syncedAt,
    usage,
    downloads,
    autoCache,
    failures: meta.failures,
  };
}

function emit() {
  view = buildView();
  listeners.forEach((l) => l());
}

let emitTimer: ReturnType<typeof setTimeout> | null = null;
function emitSoon() {
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = null;
    emit();
  }, 120);
}

function isOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function capBytesNow(): number {
  return Math.max(10, prefsOf(getState()).library.maxCacheMB) * MB;
}

function cacheDeps(): CacheDeps {
  return { files, now: () => new Date().toISOString(), capBytes: capBytesNow(), origin: MOODLE_ORIGIN };
}

function onExternalChange(key: string, value: unknown) {
  if (key === STORAGE_KEYS.library) {
    const v = value as LibrarySnapshot | undefined;
    snapshot = v && typeof v === 'object' && v.resources ? v : { resources: {} };
    emit();
    void refreshUsage();
  } else if (key === STORAGE_KEYS.syncStatus) {
    const v = (value ?? {}) as SyncStatus;
    // Another window's progress: adopt it unless this window is the one doing the work.
    const wasSignedOut = status.moodle.state === 'signed-out';
    if (!syncPromise && v.moodle) status = { ...status, moodle: { ...initialStatus(), ...(v.moodle as MachineStatus) } };
    watchForInterruptedSync(); // that window may close before it is done
    // Signed in again (the background tab reached Moodle): sync straight away.
    if (wasSignedOut && !syncPromise && v.moodle && (v.moodle as MachineStatus).state !== 'signed-out') queueMicrotask(() => void runSync());
    if (!autoPromise && v.library) status = { ...status, library: { ...initialStatus(), ...(v.library as MachineStatus) } };
    emit();
  } else if (key === META_KEY && value && typeof value === 'object') {
    meta = { ...(value as Meta), failures: (value as Meta).failures ?? {} };
  } else if (key === STORAGE_KEYS.moodle && status.moodle.state === 'signed-out' && !syncPromise) {
    // The visible-page importer just read Moodle: the user is signed in again.
    void runSync();
  }
}

/**
 * Assignment hand-in pages are no longer Library items. A sheet linked to one is unlinked, so it can be
 * linked to its actual question-sheet PDF (auto-linking runs right after). Nothing else changes.
 */
function unlinkAssignmentPages(lib: LibrarySnapshot): void {
  const assign = new Set(Object.values(lib.resources).filter((r) => r.modType === 'assign').map((r) => r.id));
  if (!assign.size) return;
  const st = getState();
  if (st.isSample || !st.sheets.some((sh) => sh.resourceId && assign.has(sh.resourceId))) return;
  mutate((cur) => ({
    ...cur,
    sheets: cur.sheets.map((sh) => {
      if (!sh.resourceId || !assign.has(sh.resourceId)) return sh;
      const { resourceId: _r, resourceLink: _l, ...rest } = sh;
      return rest;
    }),
  }));
}

function ensureLoaded(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    let cutOff = false;
    try {
      const [snap, st, m] = await Promise.all([
        kv.get<LibrarySnapshot>(STORAGE_KEYS.library),
        kv.get<SyncStatus>(STORAGE_KEYS.syncStatus),
        kv.get<Meta>(META_KEY),
      ]);
      if (snap && typeof snap === 'object' && snap.resources) {
        snapshot = snap;
        unlinkAssignmentPages(snap);
      }
      const stale = (s: MachineStatus) =>
        s.state === 'syncing' && (!s.at || Date.now() - Date.parse(s.at) > 10 * 60_000) ? { ...s, state: 'idle' as const, progress: undefined } : s;
      if (st?.moodle) {
        status.moodle = stale({ ...initialStatus(), ...(st.moodle as MachineStatus) });
        // A sync that was cut off long ago: do not wait out the usual hours between syncs.
        if (st.moodle.state === 'syncing' && status.moodle.state === 'idle') cutOff = true;
      }
      if (st?.library) status.library = stale({ ...initialStatus(), ...(st.library as MachineStatus) });
      if (m && typeof m === 'object') meta = { ...m, failures: m.failures ?? {} };
      if (cutOff) meta = { ...meta, lastAttemptAt: 0 };
      // A "signed out" saved by an older version must not linger: forget it and sync again at once (the
      // silent renewal decides whether a sign-in is really needed).
      for (const src of ['moodle', 'library'] as const) {
        if (status[src].state === 'signed-out') {
          status = { ...status, [src]: initialStatus() };
          meta = { ...meta, lastAttemptAt: 0 };
          staleSignedOut.push(src);
        }
      }
      if (meta.downloaderVersion !== DOWNLOADER_VERSION) {
        meta = { ...meta, failures: {}, downloaderVersion: DOWNLOADER_VERSION };
        saveMeta();
      }
    } finally {
      loaded = true;
      emit();
    }
    kv.watch(onExternalChange);
    for (const src of staleSignedOut.splice(0)) setStatus(src, { type: 'reset' });
    void refreshUsage();
  })();
  return loading;
}

async function refreshUsage(): Promise<void> {
  try {
    const u = await files.usage();
    if (u.bytes !== usage.bytes || u.count !== usage.count) {
      usage = u;
      emit();
    }
  } catch {
    /* IndexedDB unavailable */
  }
}

let writeChain: Promise<unknown> = Promise.resolve();
/** Serialised read-modify-write of the snapshot (re-reads storage so another window's change is not lost). */
function updateSnapshot(fn: (s: LibrarySnapshot) => LibrarySnapshot): Promise<LibrarySnapshot> {
  const run = () =>
    withLock('catchup-library-write', async () => {
      await ensureLoaded();
      const stored = await kv.get<LibrarySnapshot>(STORAGE_KEYS.library);
      const base = stored && stored.resources ? stored : snapshot;
      const next = fn(base);
      snapshot = next;
      emit();
      if (next !== base) await kv.set({ [STORAGE_KEYS.library]: next });
      return next;
    });
  const p = writeChain.then(run, run);
  writeChain = p.catch(() => undefined);
  return p;
}

function patchResource(id: string, fn: (r: LibrarySnapshot['resources'][string]) => LibrarySnapshot['resources'][string] | null) {
  return updateSnapshot((s) => {
    const r = s.resources[id];
    if (!r) return s;
    const next = fn(r);
    if (next === r) return s;
    const resources = { ...s.resources };
    if (next) resources[id] = next;
    else delete resources[id];
    return { ...s, resources };
  });
}

let statusChain: Promise<unknown> = Promise.resolve();
let lastStatusWrite = 0;
function setStatus(source: 'moodle' | 'library', ev: SourceEvent, message?: string) {
  let next = reduceSource(status[source], ev, source);
  if (message) next = { ...next, message };
  status = { ...status, [source]: next };
  emit();
  // Progress is shown live; storage only gets it every couple of seconds.
  if (ev.type === 'progress' && Date.now() - lastStatusWrite < 2000) return;
  lastStatusWrite = Date.now();
  statusChain = statusChain
    .then(() =>
      // Only this source's entry: Echo (and the other of moodle/library) belong to other writers.
      withLock(SYNC_STATUS_LOCK, async () => {
        const cur = await kv.get<SyncStatus>(STORAGE_KEYS.syncStatus);
        await kv.set({ [STORAGE_KEYS.syncStatus]: mergeSourceStatus(cur, source, status[source]) });
      }),
    )
    .catch(() => undefined);
}

function saveMeta() {
  void kv.set({ [META_KEY]: meta }).catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

let memo: { snap: LibrarySnapshot; edits: unknown; modules: unknown; all: LibraryItem[]; visible: LibraryItem[] } | null = null;
function items(): { all: LibraryItem[]; visible: LibraryItem[] } {
  const s = getState();
  if (memo && memo.snap === snapshot && memo.edits === s.resourceEdits && memo.modules === s.modules) return memo;
  // Not shown: assignment hand-in pages (older snapshots) and courses outside this year's scope.
  const outOfScope = new Set(snapshot.outOfScopeCourseIds ?? []);
  const all = effectiveResources(snapshot, s.resourceEdits, s.modules).filter((r) => r.modType !== 'assign' && !(outOfScope.has(r.courseId) && !r.id.startsWith('local:')));
  memo = { snap: snapshot, edits: s.resourceEdits, modules: s.modules, all, visible: all.filter((r) => !r.hidden) };
  return memo;
}

function subscribeLibrary(cb: () => void) {
  void ensureLoaded();
  listeners.add(cb);
  const offApp = subscribeApp(cb);
  return () => {
    listeners.delete(cb);
    offApp();
  };
}

/** All known resources with user edits applied (title/kind/module/hidden). Hidden ones only with includeHidden. */
/** Non-hook subscription, for background work. */
export const onLibraryChange = (cb: () => void): (() => void) => subscribeLibrary(cb);

export function useLibrary(opts?: { includeHidden?: boolean }): LibraryItem[] {
  const all = !!opts?.includeHidden;
  const get = () => (all ? items().all : items().visible);
  return useSyncExternalStore(subscribeLibrary, get, get);
}

export function getLibrary(opts?: { includeHidden?: boolean }): LibraryItem[] {
  return opts?.includeHidden ? items().all : items().visible;
}

export function getResource(id: string | undefined): LibraryItem | undefined {
  return id ? items().all.find((r) => r.id === id) : undefined;
}

export function useResource(id: string | undefined): LibraryItem | undefined {
  const get = () => getResource(id);
  return useSyncExternalStore(subscribeLibrary, get, get);
}

export function useLibraryStatus(): LibraryStatusView {
  const get = () => view;
  return useSyncExternalStore(subscribeLibrary, get, get);
}

export function useDownload(id: string | undefined): DownloadProgress | undefined {
  const get = () => (id ? view.downloads[id] : undefined);
  return useSyncExternalStore(subscribeLibrary, get, get);
}

/** Non-hook reads for other background work. */
export function getLibraryStatus(): LibraryStatusView {
  return view;
}
export function whenLibraryLoaded(): Promise<void> {
  return ensureLoaded();
}

/** Offline storage cap in bytes (from prefs). */
export function useCacheCap(): number {
  const get = () => capBytesNow();
  return useSyncExternalStore(subscribeApp, get, get);
}

const NO_COURSES: LibraryCourse[] = [];
/** Moodle courses seen by the last sync (names for resources whose course is not linked to a module). */
export function useLibraryCourses(): LibraryCourse[] {
  const get = () => snapshot.courses ?? NO_COURSES;
  return useSyncExternalStore(subscribeLibrary, get, get);
}

/** Open a resource in the Library viewer (deep link #/library/<id>?page=N). */
export function openInLibrary(resourceId: string, page?: number): void {
  navigate('library', resourceId, page && page > 1 ? { page: String(page) } : undefined);
}

/** Bytes of a cached resource, or null if not cached. Works offline. */
export async function getResourceBlob(resourceId: string): Promise<Blob | null> {
  await ensureLoaded();
  const r = snapshot.resources[resourceId];
  if (!r?.cached) return null;
  try {
    const f = await files.get(r.cached.hash);
    if (f?.blob) return f.blob;
  } catch {
    return null;
  }
  // The browser dropped the file: stop claiming it is available offline.
  const hash = r.cached.hash;
  void patchResource(resourceId, (x) => (x.cached?.hash === hash ? withoutCopy(x).resource : x));
  return null;
}

/** Bytes of an older version (hash from cached.previous), or null. */
export async function getVersionBlob(hash: string): Promise<Blob | null> {
  try {
    return (await files.get(hash))?.blob ?? null;
  } catch {
    return null;
  }
}

function sheetOf(sheetOrId: ProblemSheet | string): ProblemSheet | undefined {
  return typeof sheetOrId === 'string' ? getState().sheets.find((s) => s.id === sheetOrId) : sheetOrId;
}

/** The resource linked to a sheet (manual or automatic link), if it still exists. */
export function resourceForSheet(sheetId: string): LibraryItem | undefined {
  return getResource(getState().sheets.find((s) => s.id === sheetId)?.resourceId);
}

export function useResourceForSheet(sheetId: string | undefined): LibraryItem | undefined {
  const get = () => (sheetId ? resourceForSheet(sheetId) : undefined);
  return useSyncExternalStore(subscribeLibrary, get, get);
}

export interface ResourceSuggestion {
  resource: LibraryItem;
  score: number;
  reason: string;
}

/** Resources that plausibly are this sheet's PDF, best first (same module + number first). Never solutions. */
export function suggestionsForSheet(sheetOrId: ProblemSheet | string, limit = 6): ResourceSuggestion[] {
  const sheet = sheetOf(sheetOrId);
  if (!sheet) return [];
  const state = getState();
  const st = state.sheets.some((s) => s.id === sheet.id) ? state : { ...state, sheets: [...state.sheets, sheet] };
  const all = items().all;
  return suggestResourcesForSheet(st, all, sheet.id, limit)
    .map((m) => ({ resource: all.find((r) => r.id === m.resourceId)!, score: m.score, reason: m.reason }))
    .filter((x) => !!x.resource);
}

/** Solutions for a sheet (same module and number). Show only after an explicit request when hideSolutions is on. */
export function solutionsForSheet(sheetOrId: ProblemSheet | string): LibraryItem[] {
  const sheet = sheetOf(sheetOrId);
  if (!sheet) return [];
  const state = getState();
  const st = state.sheets.some((s) => s.id === sheet.id) ? state : { ...state, sheets: [...state.sheets, sheet] };
  return coreSolutionsForSheet(st, items().all, sheet.id);
}

/** Sheets currently linked to a resource. */
export function sheetsForResource(resourceId: string): ProblemSheet[] {
  return getState().sheets.filter((s) => s.resourceId === resourceId);
}

/* ------------------------------------------------------------------ */
/* Downloads                                                           */
/* ------------------------------------------------------------------ */

export interface CacheOptions {
  signal?: AbortSignal;
  /** Bytes loaded so far and the total if Moodle sent a length. */
  onProgress?: (loaded: number, total?: number) => void;
  /** Download again even if a copy exists (e.g. it is stale). */
  force?: boolean;
  /** Set by automatic downloads: lasting failures are remembered so they are not retried every sync. */
  auto?: boolean;
}

const LASTING: DownloadFailure[] = ['not-pdf', 'too-large', 'foreign-origin', 'not-file'];

function recordFailure(id: string, err: DownloadError) {
  const entry: FailureEntry = { failure: err.reason, at: new Date().toISOString(), detail: failureDetail(err.reason, err.report), report: err.report };
  meta = { ...meta, failures: { ...meta.failures, [id]: entry } };
  saveMeta();
}

/** Failures worth skipping in automatic downloads (a retry would give the same answer). */
function isLasting(f: FailureEntry): boolean {
  // A 403 from file storage is usually an expired signed link: a fresh attempt gets a new one.
  const fromStorage = !!f.report?.finalHost && isTrustedFileUrl(`https://${f.report.finalHost}/`);
  return LASTING.includes(f.failure) || (f.failure === 'http' && !fromStorage && (f.report?.status === 404 || f.report?.status === 403));
}

function clearSignedOutFailures() {
  const keep = Object.entries(meta.failures).filter(([, f]) => f.failure !== 'signed-out' && f.failure !== 'offline');
  if (keep.length === Object.keys(meta.failures).length) return;
  meta = { ...meta, failures: Object.fromEntries(keep) };
  saveMeta();
}

function clearFailure(id: string) {
  if (!meta.failures[id]) return;
  const failures = { ...meta.failures };
  delete failures[id];
  meta = { ...meta, failures };
  saveMeta();
}

/** Page fetch first; sign-in symptoms go through the session warm-up and the Moodle tab (see access.ts). */
function downloadAccess<T>(attempt: (fetchFn: typeof fetch | undefined) => Promise<T>): Promise<T> {
  const acc = moodleAccess();
  const viaTabOnForeign = async (fetchFn: typeof fetch | undefined) => {
    try {
      return await attempt(fetchFn);
    } catch (e) {
      // A file that seems to live on another host may be reachable from the signed-in page context.
      if (!(e instanceof DownloadError) || e.reason !== 'foreign-origin') throw e;
      try {
        return await acc.runOnTab(attempt);
      } catch {
        throw e;
      }
    }
  };
  return acc.run(viaTabOnForeign, {
    isSignInSymptom: (e) => e instanceof DownloadError && e.reason === 'signed-out',
    fromSession: (st) =>
      st === 'signed-out' ? new DownloadError('signed-out', FAILURE_TEXT['signed-out']) : st === 'offline' ? new DownloadError('offline', FAILURE_TEXT.offline) : new DownloadError('timeout', FAILURE_TEXT.timeout),
  });
}

/** Idle timeout for one download attempt (overridable in tests). */
let idleOverride: number | undefined;
const idleMs = () => idleOverride ?? DOWNLOAD_IDLE_MS;
export function __setIdleMsForTests(ms: number | undefined) {
  idleOverride = ms;
}

function asDownloadError(e: unknown): Error {
  if (e instanceof DownloadError) return e;
  if (e instanceof AbortedError || (e as { name?: string })?.name === 'AbortError') return new DownloadError('aborted', FAILURE_TEXT.aborted);
  return e instanceof Error ? e : new Error(String(e));
}

/**
 * Download (authorised, validated) and cache a resource. Resolves to the blob, or rejects with a
 * readable Error (a DownloadError with `.reason`). The second argument may be options, or a bare
 * progress callback receiving a fraction 0..1 (called only when Moodle sends the file size).
 */
export async function cacheResource(resourceId: string, opts?: CacheOptions | ((fraction: number) => void)): Promise<Blob> {
  const o: CacheOptions =
    typeof opts === 'function' ? { onProgress: (loaded, total) => (total ? opts(Math.min(1, loaded / total)) : undefined) } : opts ?? {};
  await ensureLoaded();
  const r = snapshot.resources[resourceId];
  if (!r) throw new Error('This item is not in your library any more.');
  if (r.cached && !o.force && !r.cached.stale) {
    const b = await getResourceBlob(resourceId);
    if (b) return b;
  }
  if (resourceId.startsWith('local:')) throw new Error('This imported PDF is no longer stored. Import it again.');
  if (!isExtension) throw new Error('Downloading from Moodle works in the Catch-up extension app. Open the original instead.');
  const url = resourceDownloadUrl(r, MOODLE_ORIGIN);
  if (!url) throw new DownloadError('not-file', FAILURE_TEXT['not-file']);

  const running = inflight.get(resourceId);
  if (running) return running.promise;

  const ctrl = new AbortController();
  if (o.signal) {
    if (o.signal.aborted) ctrl.abort();
    else o.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
  }
  downloads = { ...downloads, [resourceId]: { loaded: 0 } };
  emit();

  const promise = (async () => {
    try {
      const res = await withRetry(
        () =>
          withIdleTimeout(
            idleMs(),
            ctrl.signal,
            (signal, touch) =>
              downloadAccess((fetchFn) =>
                downloadPdf(url, {
                  origin: MOODLE_ORIGIN,
                  maxBytes: capBytesNow(),
                  signal,
                  isOnline,
                  fetchFn,
                  onProgress: (loaded, total) => {
                    touch();
                    downloads = { ...downloads, [resourceId]: { loaded, total } };
                    emitSoon();
                    o.onProgress?.(loaded, total);
                  },
                }),
              ),
            () => new DownloadError('timeout', FAILURE_TEXT.timeout),
          ),
        {
          retries: 2,
          baseMs: 800,
          signal: ctrl.signal,
          shouldRetry: (e) => e instanceof DownloadError && ((e.reason === 'offline' && isOnline()) || e.reason === 'timeout' || (e.reason === 'http' && (e.status ?? 0) >= 500)),
        },
      );
      if (res.status !== 'ok') throw new DownloadError('http', FAILURE_TEXT.http);
      const current = snapshot.resources[resourceId] ?? r;
      const saved = await saveVersion(current, res.bytes, res, cacheDeps());
      await patchResource(resourceId, (x) => ({ ...x, cached: saved.resource.cached, mimeType: saved.resource.mimeType }));
      clearFailure(resourceId);
      void refreshUsage();
      return saved.blob;
    } catch (e) {
      const err = asDownloadError(e);
      if (err instanceof DownloadError && err.reason !== 'aborted' && err.reason !== 'not-file') recordFailure(resourceId, err);
      throw err;
    } finally {
      const next = { ...downloads };
      delete next[resourceId];
      downloads = next;
      inflight.delete(resourceId);
      emit();
    }
  })();
  inflight.set(resourceId, { promise, ctrl });
  return promise;
}

/** Cancel a running download. */
export function cancelDownload(resourceId: string): void {
  inflight.get(resourceId)?.ctrl.abort();
}

export interface CacheManyResult {
  saved: number;
  failed: number;
  /** Set when the batch stopped early (Moodle sign-in needed, offline, storage full). */
  stopped?: DownloadFailure;
}

/** Download several resources by hand (2 at a time, paced). Stops on sign-in/offline/full storage. */
export async function cacheMany(ids: string[], opts: { signal?: AbortSignal } = {}): Promise<CacheManyResult> {
  const out: CacheManyResult = { saved: 0, failed: 0 };
  await mapPool(
    ids,
    2,
    async (id, i) => {
      if (out.stopped || opts.signal?.aborted) return;
      if (i >= 2) await sleep(DOWNLOAD_PACING_MS, opts.signal).catch(() => undefined);
      if (out.stopped) return;
      try {
        await cacheResource(id, { signal: opts.signal });
        out.saved++;
      } catch (e) {
        const reason = e instanceof DownloadError ? e.reason : undefined;
        if (reason === 'signed-out' || reason === 'offline' || reason === 'cache-full') out.stopped = reason;
        else if (reason !== 'aborted') out.failed++;
      }
    },
    opts.signal,
  ).catch(() => undefined);
  return out;
}

export interface UpdateCheckResult {
  checked: number;
  updated: number;
  failed: number;
  signedOut: boolean;
}

/** Files whose re-check failed, and when: left out for a while so they don't hold up the rest. */
const noAnswer = new Map<string, number>();
const NO_ANSWER_RETRY_MS = 20 * 3_600_000;

/** Conditional re-check (ETag / Last-Modified) of cached copies. A changed file keeps the old version. */
export async function checkForUpdates(ids?: string[], opts: { signal?: AbortSignal } = {}): Promise<UpdateCheckResult> {
  await ensureLoaded();
  const out: UpdateCheckResult = { checked: 0, updated: 0, failed: 0, signedOut: false };
  if (!isExtension) return out;
  const targets = (ids ?? Object.keys(snapshot.resources))
    .map((id) => snapshot.resources[id])
    .filter((r) => r?.cached && !r.removed && isDownloadable(r));
  await mapPool(
    targets,
    2,
    async (r, i) => {
      if (out.signedOut || opts.signal?.aborted) return;
      if (i >= 2) await sleep(DOWNLOAD_PACING_MS, opts.signal).catch(() => undefined);
      const url = resourceDownloadUrl(r, MOODLE_ORIGIN);
      if (!url || !r.cached) return;
      try {
        const res = await downloadAccess((fetchFn) =>
          downloadPdf(url, {
            origin: MOODLE_ORIGIN,
            maxBytes: capBytesNow(),
            signal: opts.signal,
            isOnline,
            fetchFn,
            etag: r.cached!.etag,
            lastModified: r.cached!.lastModified,
          }),
        );
        out.checked++;
        noAnswer.delete(r.id);
        const now = new Date().toISOString();
        if (res.status === 'not-modified') {
          await patchResource(r.id, (x) => markChecked(x, res, now));
        } else {
          const current = snapshot.resources[r.id] ?? r;
          const saved = await saveVersion(current, res.bytes, res, cacheDeps());
          if (saved.changed) out.updated++;
          await patchResource(r.id, (x) => ({ ...x, cached: saved.resource.cached }));
        }
      } catch (e) {
        out.failed++;
        if (e instanceof DownloadError && (e.reason === 'signed-out' || e.reason === 'offline')) out.signedOut = e.reason === 'signed-out';
        if (e instanceof DownloadError && (e.reason === 'offline' || e.reason === 'signed-out' || e.reason === 'aborted')) return;
        noAnswer.set(r.id, Date.now());
      }
    },
    opts.signal,
  ).catch(() => undefined);
  void refreshUsage();
  return out;
}

/** Remove a resource's offline copy (and its older versions). Imported PDFs are deleted entirely. */
export async function removeCached(resourceId: string): Promise<void> {
  await clearWhere((r) => r.id === resourceId);
}

/**
 * Clear offline copies: for one module (by effective module), for the given ids, or everything when no filter
 * is given. Returns how many were cleared.
 */
export async function clearCached(filter: { moduleId?: ModuleId; ids?: string[] } = {}): Promise<number> {
  const only = filter.ids ? new Set(filter.ids) : null;
  const ids = new Set(items().all.filter((r) => r.cached && (!filter.moduleId || r.moduleId === filter.moduleId) && (!only || only.has(r.id))).map((r) => r.id));
  const n = await clearWhere((r) => ids.has(r.id));
  if (!filter.moduleId && !only) {
    // Clearing everything also removes blobs nothing points to any more.
    try {
      for (const h of await orphanHashes(Object.values(snapshot.resources), files)) await files.delete(h);
    } catch {
      /* ignore */
    }
  }
  void refreshUsage();
  return n;
}

async function clearWhere(pred: (r: LibrarySnapshot['resources'][string]) => boolean): Promise<number> {
  let hashes: string[] = [];
  let count = 0;
  const removedLocal: string[] = [];
  const next = await updateSnapshot((s) => {
    const resources = { ...s.resources };
    for (const r of Object.values(s.resources)) {
      // A PDF added by hand can be listed without its file (after importing a backup): that entry can go too.
      if ((!r.cached && !r.id.startsWith('local:')) || !pred(r)) continue;
      const w = withoutCopy(r);
      hashes = hashes.concat(w.hashes);
      count++;
      if (r.id.startsWith('local:')) {
        delete resources[r.id];
        removedLocal.push(r.id);
      } else resources[r.id] = w.resource;
    }
    return count ? { ...s, resources } : s;
  });
  try {
    await releaseHashes(hashes, referencedHashes(Object.values(next.resources)), files);
  } catch {
    /* blobs stay until the next clear-all */
  }
  if (removedLocal.length) {
    const gone = new Set(removedLocal);
    mutate((s) =>
      s.sheets.some((x) => x.resourceId && gone.has(x.resourceId))
        ? { ...s, sheets: s.sheets.map((x) => (x.resourceId && gone.has(x.resourceId) ? (({ resourceId: _r, resourceLink: _l, ...rest }) => rest)(x) : x)) }
        : s,
    );
  }
  void refreshUsage();
  return count;
}

/** Add a PDF from disk (file picker / drag and drop). Becomes `local:<hash>`; importing the same file twice is a no-op. */
export async function importLocalPdf(file: File | Blob, opts: { moduleId?: ModuleId; sheetId?: string; title?: string } = {}): Promise<LibraryItem> {
  await ensureLoaded();
  const name = (file as File).name || 'Imported.pdf';
  const bytes = await blobToBytes(file);
  const hash = await sha256Hex(bytes);
  const moduleId = opts.moduleId ?? (opts.sheetId ? getState().sheets.find((s) => s.id === opts.sheetId)?.moduleId : undefined);
  const out = await importPdfBytes(bytes, name, { moduleId, title: opts.title }, cacheDeps(), snapshot.resources[`local:${hash}`]);
  if (!out.existed) await updateSnapshot((s) => ({ ...s, resources: { ...s.resources, [out.resource.id]: out.resource } }));
  void refreshUsage();
  return getResource(out.resource.id) ?? { ...out.resource, original: { title: out.resource.title, kind: out.resource.kind } };
}

/** The list of files as it is stored, for a backup. */
export async function storedFileList(): Promise<LibrarySnapshot> {
  await ensureLoaded();
  return snapshot;
}

/**
 * Bring back the list of files from a backup, with a saved copy for every file whose bytes are here. Nothing
 * already in the Library changes. Safe to call again as more files arrive. Tells which files did not come back.
 */
export async function bringBackFiles(list: LibrarySnapshot | undefined, moduleOf?: (id: string) => string): Promise<FilesNotBack> {
  await ensureLoaded();
  if (list) {
    const have = new Set(await files.keys());
    await updateSnapshot((s) => mergeFileList(s, list, have, moduleOf));
    void refreshUsage();
  }
  return filesNotBack(list, snapshot, getState().resourceEdits);
}

/**
 * Store a PDF that came with a backup. The student chose to bring it back, so the storage limit (which only
 * stops new downloads) does not apply. False if the bytes are not the ones the backup lists.
 */
export async function storeBackupFile(blob: Blob, hash: string, name?: string): Promise<boolean> {
  if (await files.has(hash)) return true;
  const bytes = await blobToBytes(blob);
  if ((await sha256Hex(bytes)) !== hash) return false;
  const mimeType = 'application/pdf';
  await files.put({ hash, blob: new Blob([bytes as unknown as ArrayBuffer], { type: mimeType }), mimeType, size: bytes.length, storedAt: new Date().toISOString(), ...(name ? { name } : {}) });
  return true;
}

/** Save a cached copy to the computer (the browser's normal download). */
export async function saveCopyToDisk(resourceId: string): Promise<boolean> {
  const blob = await getResourceBlob(resourceId);
  const r = getResource(resourceId);
  if (!blob || !r) return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const base = (r.fileName ?? r.title).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'document';
  a.download = /\.pdf$/i.test(base) ? base : `${base}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/* ------------------------------------------------------------------ */
/* Edits, links, prefs, remembered pages                               */
/* ------------------------------------------------------------------ */

/** Link a sheet to a resource by hand (never overwritten by automatic matching), or unlink with null. */
export function linkSheet(sheetId: string, resourceId: string | null): void {
  mutate((s) => ({
    ...s,
    sheets: s.sheets.map((x) => {
      if (x.id !== sheetId) return x;
      if (resourceId) return { ...x, resourceId, resourceLink: 'manual' as const };
      const { resourceId: _r, resourceLink: _l, ...rest } = x;
      void _r;
      void _l;
      return rest;
    }),
  }));
}

/** Change a resource's title/kind/module/hidden (user edit, kept apart from Moodle's data). null resets it. */
export function editResource(resourceId: string, patch: ResourceEdit | null): void {
  mutate((s) => {
    const edits = { ...(s.resourceEdits ?? {}) };
    if (patch === null) {
      if (!(resourceId in edits)) return s;
      delete edits[resourceId];
    } else {
      const merged: ResourceEdit = { ...(edits[resourceId] ?? {}), ...patch };
      for (const k of Object.keys(merged) as (keyof ResourceEdit)[]) if (merged[k] === undefined || merged[k] === '' || merged[k] === false) delete merged[k];
      if (Object.keys(merged).length) edits[resourceId] = merged;
      else delete edits[resourceId];
    }
    return { ...s, resourceEdits: edits };
  });
}

export function setLibraryPrefs(patch: Partial<Preferences['library']>): void {
  mutate((s) => {
    const p = prefsOf(s);
    return { ...s, prefs: { ...p, library: { ...p.library, ...patch } } };
  });
}

/** Turn automatic downloads on/off for one module (opt-out list while "all modules" is on). */
export function setAutoCacheForModule(moduleId: ModuleId, on: boolean): void {
  const lib = prefsOf(getState()).library;
  if (lib.autoCacheAll !== false) {
    const off = new Set(lib.autoCacheExcluded ?? []);
    if (on) off.delete(moduleId);
    else off.add(moduleId);
    setLibraryPrefs({ autoCacheExcluded: [...off] });
  } else {
    const onSet = new Set(lib.autoCacheModules ?? []);
    if (on) onSet.add(moduleId);
    else onSet.delete(moduleId);
    setLibraryPrefs({ autoCacheModules: [...onSet] });
  }
}

export function autoCachedModules(): Set<ModuleId> {
  const s = getState();
  return autoCacheModuleIds(prefsOf(s).library, s.modules);
}

function readPages(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(PAGES_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

/** Last page viewed for a resource (this device). */
export function getRememberedPage(resourceId: string): number | undefined {
  const p = readPages()[resourceId];
  return typeof p === 'number' && p > 0 ? p : undefined;
}

export function rememberPage(resourceId: string, page: number): void {
  try {
    const pages = readPages();
    if (pages[resourceId] === page) return;
    pages[resourceId] = page;
    const keys = Object.keys(pages);
    if (keys.length > 500) delete pages[keys[0]];
    localStorage.setItem(PAGES_KEY, JSON.stringify(pages));
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Sync, auto-cache, auto-link                                         */
/* ------------------------------------------------------------------ */

/** Keep downloads/imports/removals that happened while a sync was running. */
function mergeConcurrent(synced: LibrarySnapshot, cur: LibrarySnapshot): LibrarySnapshot {
  const resources = { ...synced.resources };
  for (const [id, c] of Object.entries(cur.resources)) {
    const s = resources[id];
    if (!s) {
      resources[id] = c;
      continue;
    }
    if (c.cached && (!s.cached || c.cached.hash !== s.cached.hash || (c.cached.checkedAt ?? '') > (s.cached.checkedAt ?? ''))) resources[id] = { ...s, cached: c.cached };
    else if (!c.cached && s.cached) resources[id] = withoutCopy(s).resource;
  }
  return { ...synced, resources };
}

async function writeDiagnostics(diag: SyncDiagnostics) {
  try {
    const cur = ((await kv.get<Record<string, unknown>>(STORAGE_KEYS.diagnostics)) ?? {}) as Record<string, unknown>;
    const summary = {
      at: diag.finishedAt ?? diag.startedAt,
      ok: diag.ok,
      error: diag.error,
      courses: diag.courses.map((c) => ({ id: c.id, ok: c.ok, activities: c.activities, byType: c.byType, sections: c.sections, folderFiles: c.folderFiles, echoLinks: c.echoLinks, counts: c.structure?.counts })),
    };
    await kv.set({ [DIAG_KEY]: diag, [STORAGE_KEYS.diagnostics]: { ...cur, library: summary } });
  } catch {
    /* diagnostics are best effort */
  }
}

/** Sync Moodle now (extension only). Resolves when the sync finishes; automatic downloads continue after. */
export function syncLibraryNow(): Promise<void> {
  // The store copy has to be allowed onto Moodle first, which only a click can ask for.
  return siteAllowed('moodle') ? runSync() : askForSite('moodle').then((ok) => (ok ? runSync() : undefined));
}

/** The same, for work nobody pressed a button for. */
export const syncLibraryQuietly = (): Promise<void> => runSync();

function runSync(): Promise<void> {
  if (!isExtension || !siteAllowed('moodle')) return Promise.resolve();
  if (syncPromise) return syncPromise;
  syncPromise = withLockIfFree(MOODLE_SYNC_LOCK, doSync).finally(() => {
    syncPromise = null;
    emit();
  });
  emit();
  return syncPromise;
}

let watchingSync = false;
/** While the status says "syncing" but this window is not the one syncing: take over if that window is gone. */
function watchForInterruptedSync(): void {
  if (!isExtension || watchingSync || syncPromise || status.moodle.state !== 'syncing') return;
  if (typeof navigator === 'undefined' || !navigator.locks) return;
  watchingSync = true;
  void recoverInterruptedSync({
    lockFree: () => withLock(MOODLE_SYNC_LOCK, async () => {}),
    savedState: async () => (await kv.get<SyncStatus>(STORAGE_KEYS.syncStatus))?.moodle?.state,
    busyHere: () => !!syncPromise,
    sync: runSync,
  })
    .catch(() => undefined)
    .finally(() => {
      watchingSync = false;
    });
}

async function doSync(): Promise<void> {
  await ensureLoaded();
  meta = { ...meta, lastAttemptAt: Date.now() };
  saveMeta();
  setStatus('moodle', { type: 'start', now: Date.now() });
  const ctrl = new AbortController();
  syncCtrl = ctrl;
  const log: RequestLog[] = [];
  const startedAt = new Date().toISOString();
  try {
    const prevMoodle = await kv.get<MoodleSnapshot>(STORAGE_KEYS.moodle);
    const result = await moodleAccess().run(
      (fetchFn) =>
        syncMoodle({
          client: new MoodleClient({ origin: MOODLE_ORIGIN, signal: ctrl.signal, fetchFn, log: (e) => void (log.length < 400 && log.push(e)) }),
          modules: getState().modules,
          prevLibrary: snapshot,
          prevMoodle,
          signal: ctrl.signal,
          // Only this academic year's courses (and ones you included) are read; excluded ones are skipped.
          courseScope: (c) => {
            const rel = courseRelevance({ ...c, fullname: c.fullname ?? '', shortname: c.shortname ?? '', echoLinks: [] }, getState().prefs, new Date());
            return rel.reason === 'excluded' ? 'excluded' : rel.reason === 'other-year' ? 'other-year' : 'fetch';
          },
          onProgress: (done, total) => setStatus('moodle', { type: 'progress', now: Date.now(), done, total }),
        }),
      {
        isSignInSymptom: (e) => e instanceof MoodleError && e.kind === 'signed-out',
        fromSession: (st) =>
          st === 'signed-out' ? new MoodleError('signed-out', SIGNED_OUT_MESSAGE) : st === 'offline' ? new MoodleError('offline', 'Moodle could not be reached.') : new MoodleError('http', 'Moodle is not answering right now. Retrying shortly.'),
      },
    );
    result.diagnostics.requests = log;
    unlinkAssignmentPages(snapshot);
    await updateSnapshot((cur) => mergeConcurrent(result.library, cur));
    await kv.set({ [STORAGE_KEYS.moodle]: result.moodle, [LEGACY_LAST_SYNC_KEY]: Date.now() });
    meta = { ...meta, lastOkAt: Date.now() };
    saveMeta();
    clearSignedOutFailures();
    const failed = result.failedCourseIds.length;
    const n = Object.values(result.library.resources).filter((r) => !r.removed && !r.id.startsWith('local:')).length;
    setStatus(
      'moodle',
      { type: 'success', now: Date.now() },
      failed
        ? `Synced ${result.moodle.courses.length} modules, but ${failed} course page${failed === 1 ? '' : 's'} could not be read (kept as before).`
        : `Synced ${result.moodle.courses.length} modules, ${n} resources.`,
    );
    void writeDiagnostics(result.diagnostics);
    scheduleAutoLink(800);
    void runAutoCache();
  } catch (e) {
    const err = e instanceof MoodleError ? e : null;
    const now = Date.now();
    if (err?.kind === 'signed-out') setStatus('moodle', { type: 'signedOut', now, detail: err.message });
    else if (err?.kind === 'offline') setStatus('moodle', { type: 'offline', now });
    else if (err?.kind === 'aborted') setStatus('moodle', { type: 'reset' });
    else setStatus('moodle', { type: 'error', now, detail: err?.message ?? 'something unexpected went wrong', retryable: err?.kind !== 'parse', seed: now % 997 });
    void writeDiagnostics({ startedAt, finishedAt: new Date().toISOString(), ok: false, error: err?.message ?? String(e), courseCount: 0, resourceCount: 0, eventCount: 0, courses: [], requests: log });
  } finally {
    syncCtrl = null;
  }
}

function runAutoCache(): Promise<void> {
  if (!isExtension) return Promise.resolve();
  if (autoPromise) return autoPromise;
  autoPromise = withLockIfFree('catchup-library-autocache', doAutoCache).finally(() => {
    autoPromise = null;
    autoCtrl = null;
    autoCache = { ...autoCache, running: false };
    emit();
  });
  return autoPromise;
}

async function doAutoCache(): Promise<void> {
  await ensureLoaded();
  const state = getState();
  const prefs = prefsOf(state).library;
  const now = Date.now();
  const skip = new Set(Object.entries(meta.failures).filter(([, f]) => isLasting(f) && now - Date.parse(f.at) < FAILURE_RETRY_MS).map(([id]) => id));
  const all = items().all;
  const todo = autoCacheCandidates(all, prefs, state.modules, skip);
  const mods = autoCacheModuleIds(prefs, state.modules);
  for (const [id, at] of noAnswer) if (now - at > NO_ANSWER_RETRY_MS) noAnswer.delete(id);
  const checks = updateCheckIds(all, mods, state.sheets, now, { skip: new Set(noAnswer.keys()) });
  if (!todo.length && !checks.length) return;

  const ctrl = new AbortController();
  autoCtrl = ctrl;
  const cap = capBytesNow();
  autoCache = { running: true, done: 0, total: todo.length };
  setStatus('library', { type: 'start', now });
  let stop: 'signed-out' | 'offline' | 'full' | 'canary' | null = null;
  let saved = 0;
  let failed = 0;
  let done = 0;
  let canaryError: DownloadError | undefined;

  // Prove that one real download works before queueing hundreds: try up to two files one at a time.
  // If both fail, stop here (one clear message) instead of marking every file as failed.
  let start = 0;
  if (todo.length > 2) {
    for (let k = 0; k < 2 && !stop && !ctrl.signal.aborted; k++) {
      start = k + 1;
      try {
        await cacheResource(todo[k].id, { auto: true, signal: ctrl.signal });
        saved++;
        done++;
        break;
      } catch (e) {
        const reason = e instanceof DownloadError ? e.reason : undefined;
        done++;
        if (reason === 'signed-out' || reason === 'offline') stop = reason;
        else if (reason === 'cache-full') stop = 'full';
        else if (reason !== 'aborted') {
          failed++;
          canaryError = e instanceof DownloadError ? e : undefined;
          if (k === 1) stop = 'canary';
        }
      }
    }
    autoCache = { ...autoCache, done };
    setStatus('library', { type: 'progress', now: Date.now(), done, total: todo.length });
  }

  await mapPool(
    stop ? [] : todo.slice(start),
    AUTO_CONCURRENCY,
    async (r, i) => {
      if (stop || ctrl.signal.aborted) return;
      if (i >= AUTO_CONCURRENCY) await sleep(DOWNLOAD_PACING_MS, ctrl.signal).catch(() => undefined);
      await refreshUsage();
      if (usage.bytes >= cap) {
        stop = 'full';
        return;
      }
      try {
        await cacheResource(r.id, { auto: true, signal: ctrl.signal });
        saved++;
      } catch (e) {
        const reason = e instanceof DownloadError ? e.reason : undefined;
        if (reason === 'signed-out' || reason === 'offline') stop = reason;
        else if (reason === 'cache-full' || reason === 'too-large') {
          if (reason === 'cache-full') stop = 'full';
          else failed++;
        } else if (reason !== 'aborted') failed++;
      }
      done++;
      autoCache = { ...autoCache, done };
      setStatus('library', { type: 'progress', now: Date.now(), done, total: todo.length });
    },
    ctrl.signal,
  ).catch(() => undefined);

  if (!stop && checks.length && !ctrl.signal.aborted) {
    const res = await checkForUpdates(checks, { signal: ctrl.signal }).catch(() => null);
    if (res?.signedOut) stop = 'signed-out';
  }

  const t = Date.now();
  if (ctrl.signal.aborted) setStatus('library', { type: 'reset' });
  else if (stop === 'signed-out') setStatus('library', { type: 'signedOut', now: t, detail: 'Moodle needs you to sign in before more PDFs can be saved offline.' });
  else if (stop === 'offline') setStatus('library', { type: 'offline', now: t });
  else if (stop === 'canary') {
    const why = canaryError ? failureDetail(canaryError.reason, canaryError.report) : 'the first files could not be saved';
    setStatus('library', { type: 'error', now: t, detail: `Paused automatic downloads: ${why}. Retry from the Library.`, retryable: true, seed: t % 997 });
  }
  else if (stop === 'full') {
    autoCache = { ...autoCache, full: true };
    setStatus('library', { type: 'success', now: t }, `Offline storage is full (${Math.round(cap / MB)} MB). Saved ${saved} new. Raise the limit in Settings or clear a module.`);
  } else {
    setStatus(
      'library',
      { type: 'success', now: t },
      failed ? `Saved ${saved} PDF${saved === 1 ? '' : 's'} offline. ${failed} could not be saved; open those on Moodle.` : saved ? `Saved ${saved} PDF${saved === 1 ? '' : 's'} offline.` : 'Offline copies are up to date.',
    );
  }
}

/** Stop the running sync and automatic downloads. */
export function cancelLibraryWork(): void {
  syncCtrl?.abort();
  autoCtrl?.abort();
}

/** Download every PDF of auto-cached modules now (normally runs after each sync). */
export function cacheAllNow(): Promise<void> {
  return runAutoCache();
}

let autoLinkTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleAutoLink(ms = 1500) {
  if (autoLinkTimer) clearTimeout(autoLinkTimer);
  autoLinkTimer = setTimeout(() => {
    autoLinkTimer = null;
    runAutoLink();
  }, ms);
}

/** Apply high-confidence sheet <-> PDF links (only adds links; never touches a manual or existing link). */
export function runAutoLink(): number {
  const state = getState();
  if (state.isSample) return 0; // do not turn the sample data into "edited" data
  const { links } = matchSheetResources(state, items().all);
  if (!links.length) return 0;
  mutate((s) => applyAutoLinks(s, links));
  return links.length;
}

function maybeSync(reason: 'startup' | 'interval' | 'online') {
  if (!isExtension || !siteAllowed('moodle')) return;
  const now = Date.now();
  const last = meta.lastAttemptAt ?? 0;
  const st = status.moodle.state;
  const due = now - last >= SYNC_INTERVAL_MS;
  const retry =
    (st === 'error' && canRetryNow(status.moodle, now)) ||
    ((st === 'offline' || st === 'signed-out') && (reason === 'online' || now - last >= RETRY_SIGNED_OUT_MS));
  if (due || retry) void runSync();
  else if (reason === 'startup' && st === 'ok') void runAutoCache(); // finish downloads a closed window left
}

/** Startup work (background Moodle library sync, throttled to every 6 h; auto-linking). Returns a cleanup function. */
export function startLibraryEffects(): () => void {
  let alive = true;
  void ensureLoaded().then(() => {
    if (!alive) return;
    void requestPersistentStorage();
    scheduleAutoLink(2500);
    maybeSync('startup');
    watchForInterruptedSync();
  });
  // Re-run matching when sheets, modules, edits or the library change.
  let lastKey: unknown[] = [];
  const onChange = () => {
    const s = getState();
    const key = [snapshot, s.sheets, s.modules, s.resourceEdits];
    if (key.every((k, i) => k === lastKey[i])) return;
    lastKey = key;
    scheduleAutoLink();
  };
  listeners.add(onChange);
  const offApp = subscribeApp(onChange);
  if (!isExtension) {
    return () => {
      alive = false;
      listeners.delete(onChange);
      offApp();
    };
  }
  const tick = setInterval(() => maybeSync('interval'), 15 * 60_000);
  const onOnline = () => maybeSync('online');
  const offSites = onSiteAccess(() => maybeSync('startup'));
  window.addEventListener('online', onOnline);
  return () => {
    alive = false;
    clearInterval(tick);
    offSites();
    window.removeEventListener('online', onOnline);
    listeners.delete(onChange);
    offApp();
    if (autoLinkTimer) clearTimeout(autoLinkTimer);
  };
}

/* ------------------------------------------------------------------ */
/* Diagnostics                                                         */
/* ------------------------------------------------------------------ */

/** Redacted JSON for debugging real Moodle pages (no sesskey, cookies, signed URLs or titles). */
export async function exportLibraryDiagnostics(): Promise<string> {
  await ensureLoaded();
  await refreshUsage();
  const lastSync = await kv.get<SyncDiagnostics>(DIAG_KEY);
  return libraryDiagnosticsJSON({
    generatedAt: new Date().toISOString(),
    isExtension,
    status: { moodle: status.moodle, library: status.library },
    lastSync,
    snapshot,
    usage,
    capMB: prefsOf(getState()).library.maxCacheMB,
    failures: meta.failures,
  });
}

/**
 * The PDF of a resource, right now: the cached copy, or a download at once (outside the background
 * queue, so it never waits behind it; an in-progress background download of the same file is joined).
 */
export async function ensureResourceBlob(id: string, onProgress?: (fraction: number) => void): Promise<Blob> {
  const cached = await getResourceBlob(id);
  if (cached) return cached;
  return cacheResource(id, onProgress ? (f) => onProgress(f) : undefined);
}

/** Forget remembered failures and download everything that is still missing. */
export async function retryFailedDownloads(): Promise<void> {
  await ensureLoaded();
  meta = { ...meta, failures: {} };
  saveMeta();
  emit();
  await runAutoCache();
}

/** Why a resource's last download failed (undefined if it did not fail). */
export function useDownloadFailure(id: string | undefined): FailureEntry | undefined {
  const get = () => (id ? view.failures[id] : undefined);
  return useSyncExternalStore(subscribeLibrary, get, get);
}

/** Redacted report of failed downloads (reason, HTTP status, final host, content type, first bytes as hex). */
export async function exportDownloadReport(): Promise<string> {
  await ensureLoaded();
  return downloadReportJSON({ generatedAt: new Date().toISOString(), downloaderVersion: DOWNLOADER_VERSION, failures: Object.values(meta.failures) });
}

/** Copy the download report to the clipboard; resolves to the text. */
export async function copyDownloadReport(): Promise<string> {
  const text = await exportDownloadReport();
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* clipboard may be unavailable; the caller can show the text */
  }
  return text;
}

/**
 * Sign in to Moodle: shows the background Moodle tab so you can sign in normally (never reads
 * credentials), then syncs as soon as it reaches a signed-in page. Resolves to the session state.
 */
export async function signInMoodle(): Promise<MoodleSessionReply['state'] | 'unavailable'> {
  if (!isExtension) return 'unavailable';
  const asked = new Promise<MoodleSessionReply | undefined>((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: MSG_MOODLE_SESSION, interactive: true }, (r: MoodleSessionReply | undefined) => {
        void chrome.runtime.lastError;
        resolve(r);
      });
    } catch {
      resolve(undefined);
    }
  });
  const reply = await within(asked, SIGN_IN_LIMIT_MS, undefined);
  if (reply?.state === 'signed-in') {
    moodleAccess().reset();
    void runSync();
  }
  return reply?.state ?? 'unavailable';
}

export async function downloadLibraryDiagnostics(): Promise<void> {
  const text = await exportLibraryDiagnostics();
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `catchup-library-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
