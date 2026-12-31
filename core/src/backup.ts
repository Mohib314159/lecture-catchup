/**
 * Data ownership helpers (pure, no browser APIs): rolling-backup bookkeeping, the export file format,
 * import parsing, diff + merge, CSV, prior-progress import and a store-only ZIP writer.
 * OWNER: data agent.
 */
import { MigrationError, migrateState } from './migrate';
import { withSameIds } from './backup-match';
import { withoutSample } from './sample';
import {
  SCHEMA_VERSION,
  type AppState,
  type ExamPrep,
  type Lecture,
  type LibrarySnapshot,
  type Module,
  type ProblemSheet,
  type SheetQuestion,
} from './types';

export const APP_VERSION = '0.2.0';
export const BACKUP_FORMAT = 'catch-up-backup';

/* ------------------------------------------------------------------ */
/* Hashing                                                             */
/* ------------------------------------------------------------------ */

/** JSON with sorted keys and no undefined, so equal content always gives the same string. */
export function stableStringify(v: unknown): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(o[k])).join(',') + '}';
}

/** 53-bit string hash (cyrb53), hex. Not cryptographic: only for "did the content change". */
export function hashString(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** Hash of the meaningful content of a state (ignores the save timestamp). */
export function stateHash(s: AppState): string {
  const { updatedAt: _u, ...rest } = s;
  void _u;
  return hashString(stableStringify(rest));
}

/* ------------------------------------------------------------------ */
/* Rolling backups                                                     */
/* ------------------------------------------------------------------ */

export type BackupReason =
  | 'start'
  | 'interval'
  | 'manual'
  | 'before-import'
  | 'before-restore'
  | 'before-reset'
  | 'before-clear'
  | (string & {});

export interface BackupEntry {
  id: string;
  at: string;
  reason: BackupReason;
  schema: number;
  appVersion: string;
  /** UTF-8 size of the serialised state. */
  bytes: number;
  /** stateHash of `state`; used to skip unchanged backups. */
  hash: string;
  state: AppState;
}

export const MAX_BACKUPS = 10;
/** Budget for all backups together. The extension has unlimitedStorage; this is room for ten large ones. */
export const MAX_BACKUP_BYTES_EXTENSION = 25_000_000;
/** localStorage is about 5M characters shared with the live state. */
export const MAX_BACKUP_BYTES_WEBSITE = 1_500_000;

const ROUTINE: ReadonlySet<string> = new Set(['start', 'interval']);
/** For this long, the copy made before the last destructive action is not dropped to fit a routine one. */
const PROTECTED_DAYS = 14;

export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

export function makeBackupEntry(state: AppState, reason: BackupReason, now = new Date(), appVersion = APP_VERSION): BackupEntry {
  const at = now.toISOString();
  return {
    id: `bk-${at.replace(/\D/g, '')}-${hashString(at + reason).slice(0, 4)}`,
    at,
    reason,
    schema: state.version ?? SCHEMA_VERSION,
    appVersion,
    bytes: utf8Length(JSON.stringify(state)),
    hash: stateHash(state),
    state,
  };
}

export interface AddBackupResult {
  list: BackupEntry[];
  added: boolean;
  /** Ids dropped to stay within the count or size budget. */
  evicted: string[];
}

/**
 * Which backup to drop to make room for `entry` in a newest-first list: the oldest routine one, else the oldest.
 * Never `entry` itself, nor (for a routine entry) the copy made before the last destructive action. -1 if none.
 */
export function backupToDrop(list: BackupEntry[], entry: BackupEntry): number {
  const oldest = (ok: (b: BackupEntry) => boolean) => {
    for (let i = list.length - 1; i >= 0; i--) if (list[i].id !== entry.id && ok(list[i])) return i;
    return -1;
  };
  const routine = oldest((b) => ROUTINE.has(b.reason));
  if (routine >= 0) return routine;
  const keep = ROUTINE.has(entry.reason) ? list.find((b) => b.id !== entry.id) : undefined;
  const recent = !!keep && Date.parse(entry.at) - Date.parse(keep.at) < PROTECTED_DAYS * 86_400_000;
  return oldest((b) => !recent || b !== keep);
}

/**
 * Add an entry to a newest-first list. Skipped when an entry with identical content exists. Keeps at most
 * `max` entries and `maxBytes` in total, dropping routine (start/interval) backups before the ones made around
 * a destructive action, oldest first. A routine entry that only fits by dropping the newest of those is not added.
 */
export function addBackup(
  list: BackupEntry[],
  entry: BackupEntry,
  opts: { max?: number; maxBytes?: number } = {},
): AddBackupResult {
  const max = opts.max ?? MAX_BACKUPS;
  const maxBytes = opts.maxBytes ?? MAX_BACKUP_BYTES_EXTENSION;
  if (list.some((b) => b.hash === entry.hash)) return { list, added: false, evicted: [] };
  const next = [entry, ...list].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const evicted: string[] = [];
  const total = () => next.reduce((n, b) => n + b.bytes, 0);
  while (next.length > 1 && (next.length > max || total() > maxBytes)) {
    const idx = backupToDrop(next, entry);
    if (idx < 0) return { list, added: false, evicted: [] };
    evicted.push(next[idx].id);
    next.splice(idx, 1);
  }
  return { list: next, added: true, evicted };
}

/** Light shape check of what was read back from storage; damaged entries are dropped, never thrown on. */
export function sanitizeBackupList(raw: unknown): BackupEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: BackupEntry[] = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const b = e as Partial<BackupEntry>;
    if (typeof b.id !== 'string' || typeof b.at !== 'string' || !b.state || typeof b.state !== 'object') continue;
    if (!Array.isArray(b.state.modules) || !Array.isArray(b.state.lectures) || !Array.isArray(b.state.sheets)) continue;
    out.push({
      id: b.id,
      at: b.at,
      reason: b.reason ?? 'manual',
      schema: b.schema ?? 1,
      appVersion: b.appVersion ?? '0.1.0',
      bytes: b.bytes ?? utf8Length(JSON.stringify(b.state)),
      hash: b.hash ?? hashString(stableStringify(b.state)),
      state: b.state,
    });
  }
  return out;
}

export function reasonLabel(r: BackupReason): string {
  switch (r) {
    case 'start':
      return 'App start';
    case 'interval':
      return 'Automatic';
    case 'manual':
      return 'Manual';
    case 'before-import':
      return 'Before import';
    case 'before-restore':
      return 'Before restore';
    case 'before-reset':
      return 'Before reset';
    case 'before-clear':
      return 'Before clear';
    case 'before-upgrade':
      return 'Before upgrade';
    default:
      return String(r);
  }
}

/* ------------------------------------------------------------------ */
/* Export file                                                         */
/* ------------------------------------------------------------------ */

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schema: number;
  appVersion: string;
  exportedAt: string;
  state: AppState;
  /** Moodle resource metadata only (no file bytes, no links with tokens). */
  library?: LibrarySnapshot;
  /** What was left out on purpose. */
  redacted?: string[];
  /** The PDFs next to this file, in an export that includes them. */
  files?: BackupPdf[];
  /** Such an export in more than one file: which one this is. */
  part?: { n: number; of: number };
}

export interface BackupPdf {
  /** Its name in the archive. */
  path: string;
  /** SHA-256 of the bytes, as in CachedFileInfo.hash. */
  hash: string;
  size: number;
  name?: string;
}

const SECRET_PARAMS = /^(token|wstoken|sesskey|key|signature|sig|policy|key-pair-id|x-amz-.*|session|sid|auth|access_token)$/i;

/** Remove token-like query parameters from a URL string. Non-URLs are returned unchanged. */
export function stripSecretParams(u: string): string {
  const q = u.indexOf('?');
  if (q < 0) return u;
  const hash = u.indexOf('#', q);
  const query = u.slice(q + 1, hash < 0 ? undefined : hash);
  const nameOf = (p: string) => {
    const name = p.split('=')[0];
    try {
      return decodeURIComponent(name);
    } catch {
      return name; // a stray % in a link must not stop an export
    }
  };
  const kept = query.split('&').filter((p) => p && !SECRET_PARAMS.test(nameOf(p)));
  return u.slice(0, q) + (kept.length ? '?' + kept.join('&') : '') + (hash < 0 ? '' : u.slice(hash));
}

/** Library metadata safe to write to a file: no signed URLs, no cached-file internals beyond what identifies them. */
export function sanitizeLibrary(lib: LibrarySnapshot): LibrarySnapshot {
  const resources: LibrarySnapshot['resources'] = {};
  for (const [id, r] of Object.entries(lib.resources ?? {})) {
    const { fileUrl, ...rest } = r;
    resources[id] = { ...rest, url: stripSecretParams(r.url), ...(fileUrl ? { fileUrl: stripSecretParams(fileUrl) } : {}) };
  }
  return { ...lib, resources };
}

export function buildExport(
  state: AppState,
  opts: { now?: Date; library?: LibrarySnapshot | null; redact?: boolean; appVersion?: string } = {},
): BackupFile {
  const redact = opts.redact !== false;
  let st = state;
  const redacted: string[] = [];
  if (redact && state.calendars?.some((c) => c.url)) {
    // Private calendar feed URLs are secrets; the ICS text is not stored, so nothing else is lost.
    st = { ...state, calendars: state.calendars.map(({ url: _url, ...c }) => (void _url, c)) };
    redacted.push('calendar feed URLs');
  }
  const file: BackupFile = {
    format: BACKUP_FORMAT,
    schema: SCHEMA_VERSION,
    appVersion: opts.appVersion ?? APP_VERSION,
    exportedAt: (opts.now ?? new Date()).toISOString(),
    state: st,
  };
  if (opts.library && opts.library.resources && Object.keys(opts.library.resources).length) file.library = sanitizeLibrary(opts.library);
  if (redacted.length) file.redacted = redacted;
  return file;
}

export function exportFileName(date: string, ext = 'json', stem = 'catch-up-backup'): string {
  return `${stem}-${date}.${ext}`;
}

export interface ParsedImport {
  kind: 'backup' | 'legacy';
  state: AppState;
  library?: LibrarySnapshot;
  /** Schema the file was written with, before migration. */
  fromSchema: number;
  appVersion?: string;
  exportedAt?: string;
  /** Damaged entries that were left out, by what they are ("3 notes"). Empty when the file is whole. */
  damaged: string[];
  /** What the export left out on purpose (BackupFile.redacted). */
  redacted: string[];
  files?: BackupPdf[];
  part?: { n: number; of: number };
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown): x is string => typeof x === 'string';

/** Leaves out entries that would break a page, and says what they were. Everything else is kept as it is. */
function withoutDamage(state: AppState): { state: AppState; damaged: string[] } {
  const damaged: string[] = [];
  const keep = <T,>(list: T[] | undefined, one: string, ok: (x: Record<string, unknown>) => boolean): T[] => {
    if (!Array.isArray(list)) {
      if (list !== undefined) damaged.push(`the ${one}s`);
      return [];
    }
    const good = list.filter((x) => isObj(x) && ok(x));
    const n = list.length - good.length;
    if (n) damaged.push(`${n} ${one}${n === 1 ? '' : 's'}`);
    return good;
  };
  const id = (x: Record<string, unknown>) => str(x.id);
  const next: AppState = {
    ...state,
    lectures: keep(state.lectures, 'lecture', (x) => id(x) && str(x.moduleId) && str(x.title)),
    sheets: keep(state.sheets, 'sheet', (x) => id(x) && str(x.moduleId) && str(x.title)),
    sessions: keep(state.sessions, 'study session', (x) => id(x) && str(x.date) && typeof x.minutes === 'number'),
    bookmarks: keep(state.bookmarks, 'bookmark', (x) => id(x) && str(x.lectureId) && typeof x.sec === 'number'),
    notes: keep(state.notes, 'note', (x) => id(x) && str(x.body) && isObj(x.target)),
    confusions: keep(state.confusions, 'confusion', (x) => id(x) && str(x.text) && isObj(x.target)),
  };
  return damaged.length ? { state: next, damaged } : { state, damaged };
}

/** A file list whose every entry can be shown, or undefined. */
function readLibrary(raw: unknown): LibrarySnapshot | undefined {
  if (!isObj(raw) || !isObj(raw.resources)) return undefined;
  const good = Object.entries(raw.resources).filter(([id, r]) => isObj(r) && r.id === id && str(r.title) && str(r.url) && str(r.kind));
  return { ...(raw as unknown as LibrarySnapshot), resources: Object.fromEntries(good) as LibrarySnapshot['resources'] };
}

/** Parse the text of an imported file. Throws MigrationError with a readable message on any problem. */
export function parseImport(text: string): ParsedImport {
  let raw: unknown;
  const body = text.replace(/^\uFEFF/, '').trim();
  if (!body) throw new MigrationError('This file is empty. Nothing has changed.');
  // A PDF or a spreadsheet picked by mistake is not a damaged backup.
  if (!/^[[{]/.test(body)) throw new MigrationError('This is not a Catch-up backup. Choose the .json or .zip file that Export made. Nothing has changed.');
  try {
    raw = JSON.parse(body);
  } catch {
    throw new MigrationError('This file is damaged or was cut off, so it cannot be read. Nothing has changed.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new MigrationError('Not a Catch-up backup.');
  const o = raw as Record<string, unknown>;
  if (o.format !== undefined) {
    if (o.format !== BACKUP_FORMAT) throw new MigrationError(`Not a Catch-up backup (format "${String(o.format)}").`);
    if (typeof o.schema === 'number' && o.schema > SCHEMA_VERSION) {
      throw new MigrationError(`This backup is from a newer version of Catch-up (schema ${o.schema}). Update the extension first.`);
    }
    const st = o.state as { version?: number } | undefined;
    return {
      kind: 'backup',
      ...withoutDamage(migrateState(st)),
      library: readLibrary(o.library),
      redacted: Array.isArray(o.redacted) ? o.redacted.filter(str) : [],
      ...(Array.isArray(o.files) ? { files: o.files.filter((f) => isObj(f) && str(f.path) && str(f.hash)) as unknown as BackupPdf[] } : {}),
      ...(isObj(o.part) && typeof o.part.n === 'number' && typeof o.part.of === 'number' ? { part: { n: o.part.n, of: o.part.of } } : {}),
      fromSchema: typeof st?.version === 'number' ? st.version : 1,
      appVersion: typeof o.appVersion === 'string' ? o.appVersion : undefined,
      exportedAt: typeof o.exportedAt === 'string' ? o.exportedAt : undefined,
    };
  }
  return { kind: 'legacy', ...withoutDamage(migrateState(raw)), redacted: [], fromSchema: typeof o.version === 'number' ? o.version : 1 };
}

/* ------------------------------------------------------------------ */
/* Diff                                                                */
/* ------------------------------------------------------------------ */

export type Collection = 'modules' | 'lectures' | 'sheets' | 'sessions' | 'bookmarks' | 'notes' | 'confusions';
export const COLLECTIONS: Collection[] = ['modules', 'lectures', 'sheets', 'sessions', 'bookmarks', 'notes', 'confusions'];
export const COLLECTION_LABEL: Record<Collection, string> = {
  modules: 'Modules',
  lectures: 'Lectures',
  sheets: 'Sheets',
  sessions: 'Study sessions',
  bookmarks: 'Bookmarks',
  notes: 'Notes',
  confusions: 'Confusions',
};

export interface CollectionDiff {
  collection: Collection;
  /** In the file, not in your data. */
  added: number;
  /** In both, but different. */
  changed: number;
  /** In your data, not in the file. Kept by Merge, dropped by Replace. */
  removed: number;
  same: number;
  /** Titles/names of a few changed items, for the preview. */
  examples: string[];
}

export interface StateDiff {
  collections: CollectionDiff[];
  /** Settings, availability or preferences differ. */
  settingsDiffer: boolean;
  /** Other things that differ, in words: past papers, calendars, renamed files. */
  other: string[];
  /** Nothing differs at all. */
  identical: boolean;
}

/** Everything else a state holds. What is not named here still counts as a difference. */
const OTHER: [label: string, keys: (keyof AppState)[]][] = [
  ['past papers and exam ratings', ['exams']],
  ['calendars', ['calendars', 'calendarWindow']],
  ['files you renamed, moved or hid', ['resourceEdits']],
  ["today's order", ['queue', 'mvd']],
  ['what you dismissed', ['inbox', 'deletedCaptureIds']],
];
/** Worked out again by itself, or only about when it was saved. */
const DERIVED: ReadonlySet<string> = new Set(['version', 'updatedAt', 'kept', 'summary', 'isSample']);

interface WithId {
  id: string;
}

function labelOf(x: unknown): string {
  const o = x as { title?: string; name?: string; label?: string; body?: string; text?: string; id: string };
  return o.title ?? o.name ?? o.label ?? (o.body ?? o.text ?? o.id).slice(0, 40);
}

function listOf(s: AppState, c: Collection): WithId[] {
  return ((s[c] as WithId[] | undefined) ?? []) as WithId[];
}

export function diffStates(local: AppState, incoming: AppState): StateDiff {
  const collections: CollectionDiff[] = COLLECTIONS.map((c) => {
    const mine = new Map(listOf(local, c).map((x) => [x.id, x]));
    const theirs = listOf(incoming, c);
    let added = 0;
    let changed = 0;
    let same = 0;
    const examples: string[] = [];
    const seen = new Set<string>();
    for (const t of theirs) {
      seen.add(t.id);
      const m = mine.get(t.id);
      if (!m) added++;
      else if (stableStringify(m) === stableStringify(t)) same++;
      else {
        changed++;
        if (examples.length < 3) examples.push(labelOf(t));
      }
    }
    let removed = 0;
    for (const id of mine.keys()) if (!seen.has(id)) removed++;
    return { collection: c, added, changed, removed, same, examples };
  });
  const pick = (s: AppState) => stableStringify({ settings: s.settings, availability: s.availability, prefs: s.prefs });
  const settingsDiffer = pick(local) !== pick(incoming);
  const full = (v: unknown) => (isObj(v) ? Object.values(v).some((x) => x !== undefined) : Array.isArray(v) ? v.length > 0 : v !== undefined);
  const differs = (k: string) => {
    const [x, y] = [local, incoming].map((s) => (s as unknown as Record<string, unknown>)[k]);
    return (full(x) || full(y)) && stableStringify(x) !== stableStringify(y);
  };
  const other = OTHER.filter(([, keys]) => keys.some(differs)).map(([label]) => label);
  const known = new Set<string>([...COLLECTIONS, ...DERIVED, ...OTHER.flatMap(([, keys]) => keys), 'settings', 'availability', 'prefs']);
  if ([...new Set([...Object.keys(local), ...Object.keys(incoming)])].some((k) => !known.has(k) && differs(k))) other.push('other details');
  const identical = !settingsDiffer && !other.length && collections.every((c) => !c.added && !c.changed && !c.removed);
  return { collections, settingsDiffer, other, identical };
}

/* ------------------------------------------------------------------ */
/* Merge                                                               */
/* ------------------------------------------------------------------ */

const ts = (s: string | undefined): number => {
  if (!s) return NaN;
  const n = Date.parse(s);
  return Number.isFinite(n) ? n : NaN;
};

/** Newest timestamp among the given, as epoch ms, or NaN if none. */
const newest = (...xs: (string | undefined)[]): number => {
  const v = xs.map(ts).filter((n) => !Number.isNaN(n));
  return v.length ? Math.max(...v) : NaN;
};

function unionById<T extends WithId>(a: T[] | undefined, b: T[] | undefined, pick: (local: T, incoming: T) => T): T[] {
  const out = new Map<string, T>();
  for (const x of a ?? []) out.set(x.id, x);
  for (const y of b ?? []) {
    const x = out.get(y.id);
    out.set(y.id, x ? pick(x, y) : y);
  }
  return [...out.values()];
}

/** Fields of `b` that `a` lacks (undefined), so nothing the file knows is lost. */
function fillMissing<T extends object>(a: T, b: T): T {
  const out = { ...a } as Record<string, unknown>;
  for (const [k, v] of Object.entries(b)) if (out[k] === undefined && v !== undefined) out[k] = v;
  return out as T;
}

function mergeLecture(a: Lecture, b: Lecture): Lecture {
  const ta = newest(a.completionChangedAt, a.doneAt, a.completion?.at);
  const tb = newest(b.completionChangedAt, b.doneAt, b.completion?.at);
  // The file's completion state wins only when it has a timestamp and it is strictly newer than yours (or yours has none).
  const incomingWins = !Number.isNaN(tb) && (Number.isNaN(ta) || tb > ta);
  const base = incomingWins ? b : a;
  const other = incomingWins ? a : b;
  const out = fillMissing({ ...base }, other);
  // Local manual edits to descriptive fields are kept whichever side wins completion.
  out.title = a.title;
  out.durationMin = a.durationVerified || !b.durationVerified ? a.durationMin : b.durationMin;
  out.durationVerified = a.durationVerified || b.durationVerified || undefined;
  // Measured coverage never goes down.
  out.watchedFraction = Math.max(a.watchedFraction ?? 0, b.watchedFraction ?? 0);
  if (a.manualFraction !== undefined || b.manualFraction !== undefined) out.manualFraction = Math.max(a.manualFraction ?? 0, b.manualFraction ?? 0);
  const maxOf = (x?: number, y?: number) => (x === undefined && y === undefined ? undefined : Math.max(x ?? 0, y ?? 0));
  out.actualMin = maxOf(a.actualMin, b.actualMin);
  out.watchActiveMin = maxOf(a.watchActiveMin, b.watchActiveMin);
  if (out.actualMin === undefined) delete out.actualMin;
  if (out.watchActiveMin === undefined) delete out.watchActiveMin;
  if (out.durationVerified === undefined) delete out.durationVerified;
  // The completion fields travel together from the winning side.
  for (const k of ['done', 'doneAt', 'completion', 'completionChangedAt'] as const) {
    if (base[k] === undefined) delete out[k];
    else (out as Record<string, unknown>)[k] = base[k];
  }
  return out;
}

/** All of `a`, and what only `b` has. */
function unionBy<T>(a: readonly T[], b: readonly T[], key: (x: T) => string): T[] {
  const seen = new Set(a.map(key));
  return [...a, ...b.filter((x) => !seen.has(key(x)))];
}

/** Past papers from both sides (the same paper added twice has the same name), and your own ratings first. */
function mergeExams(a: AppState['exams'], b: AppState['exams']): AppState['exams'] {
  if (!a || !b) return a ?? b;
  const out: Record<string, ExamPrep> = { ...b, ...a };
  for (const id of Object.keys(a)) {
    if (!b[id]) continue;
    const ids = new Set(a[id].papers.map((p) => p.id));
    out[id] = {
      ...b[id],
      ...a[id],
      papers: unionBy(a[id].papers, b[id].papers.filter((p) => !ids.has(p.id)), (p) => p.name),
      ...(a[id].grasp || b[id].grasp ? { grasp: { ...b[id].grasp, ...a[id].grasp } } : {}),
    };
  }
  return out;
}

/** A module you can see is never put away because the file had it archived. */
function mergeModule(a: Module, b: Module): Module {
  const out = fillMissing({ ...a }, b);
  for (const k of ['archived', 'autoArchived'] as const) if (a[k] === undefined) delete out[k];
  return out;
}

function mergeQuestion(a: SheetQuestion, b: SheetQuestion): SheetQuestion {
  const tb = ts(b.updatedAt);
  const ta = ts(a.updatedAt);
  const untouched = Number.isNaN(ta) && a.status === 'not-started' && b.status !== 'not-started';
  const incomingWins = untouched || (!Number.isNaN(tb) && (Number.isNaN(ta) || tb > ta));
  const out = fillMissing(incomingWins ? { ...b } : { ...a }, incomingWins ? a : b);
  out.activeSec = Math.max(a.activeSec ?? 0, b.activeSec ?? 0);
  if (a.laps && b.laps) {
    // Work done on two computers is worth its sum: the laps say which of it is the same.
    out.laps = unionBy(a.laps, b.laps, (l) => l.startedAt).sort((x, y) => (x.startedAt < y.startedAt ? -1 : 1));
    const sum = out.laps.reduce((n, l) => n + (l.sec || 0), 0);
    out.activeSec = Math.max(out.activeSec, Math.round(sum));
  }
  if (a.hints && b.hints) out.hints = unionBy(a.hints, b.hints, (h) => `${h.at}|${h.level}`);
  return out;
}

function mergeSheet(a: ProblemSheet, b: ProblemSheet): ProblemSheet {
  const out = fillMissing({ ...a }, b);
  // A sheet marked done on either side stays done (there is no sheet un-done timestamp to compare).
  out.done = a.done || b.done;
  if (out.done) {
    const t = Math.max(ts(a.doneAt) || 0, ts(b.doneAt) || 0);
    if (t) out.doneAt = new Date(t).toISOString();
  }
  out.progress = a.progressOverride ? a.progress : Math.max(a.progress ?? 0, b.progress ?? 0);
  if (a.questions || b.questions) out.questions = unionById(a.questions, b.questions, mergeQuestion);
  return out;
}

/**
 * Merge a file into your data. Never removes anything. Items on both sides are combined: the newer completion
 * timestamp wins, measured coverage keeps the maximum, and your manual edits win where no timestamp decides.
 */
export function mergeStates(local: AppState, incoming: AppState, now = new Date()): AppState {
  const a = migrateState(local);
  const b = migrateState(incoming);
  const seen = { ...(b.inbox?.seen ?? {}) };
  const dismissed = { ...(b.inbox?.dismissed ?? {}) };
  const newerMap = (x: Record<string, string>, y: Record<string, string>) => {
    const o = { ...x };
    for (const [k, v] of Object.entries(y)) if (!(k in o) || ts(v) > ts(o[k])) o[k] = v;
    return o;
  };
  const merged: AppState = {
    ...fillMissing(a, b),
    version: SCHEMA_VERSION,
    modules: unionById(a.modules, b.modules, mergeModule),
    lectures: unionById(a.lectures, b.lectures, mergeLecture),
    sheets: unionById(a.sheets, b.sheets, mergeSheet),
    sessions: unionById(a.sessions, b.sessions, (x) => x),
    bookmarks: unionById(a.bookmarks, b.bookmarks, fillMissing),
    notes: unionById(a.notes, b.notes, (x, y) => (ts(y.updatedAt) > ts(x.updatedAt) ? y : x)),
    confusions: unionById(a.confusions, b.confusions, fillMissing),
    availability: {
      ...b.availability,
      ...a.availability,
      overrides: { ...b.availability.overrides, ...a.availability.overrides },
      ...(a.availability.busy || b.availability.busy ? { busy: { ...b.availability.busy, ...a.availability.busy } } : {}),
    },
    resourceEdits: { ...b.resourceEdits, ...a.resourceEdits },
    inbox: {
      seen: newerMap(a.inbox?.seen ?? {}, seen),
      dismissed: newerMap(a.inbox?.dismissed ?? {}, dismissed),
    },
    isSample: false,
    updatedAt: now.toISOString(),
  };
  if (a.calendars || b.calendars) merged.calendars = unionById(a.calendars, b.calendars, (x) => x);
  if (a.exams || b.exams) merged.exams = mergeExams(a.exams, b.exams);
  if (a.deletedCaptureIds || b.deletedCaptureIds) merged.deletedCaptureIds = unionBy(a.deletedCaptureIds ?? [], b.deletedCaptureIds ?? [], (x) => x);
  return merged;
}

/**
 * Merge as the Data screen does it: sample data never mixes with real data, and a module that this app found
 * again by itself is the one in the file, not a second one.
 */
export function mergeImport(local: AppState, incoming: AppState, now = new Date()): AppState {
  const mine = withoutSample(migrateState(local));
  return mergeStates(mine, withSameIds(mine, withoutSample(migrateState(incoming))), now);
}

/** The file with the calendar links this browser still has: exports leave them out, as they are private. */
export function withCalendarLinks(incoming: AppState, local: AppState): AppState {
  const urls = new Map((local.calendars ?? []).filter((c) => c.url).map((c) => [c.id, c.url]));
  if (!incoming.calendars?.some((c) => !c.url && urls.has(c.id))) return incoming;
  return { ...incoming, calendars: incoming.calendars.map((c) => (c.url || !urls.has(c.id) ? c : { ...c, url: urls.get(c.id) })) };
}

/**
 * True while the app holds nothing the student made: a new install, or one that has only found the modules by
 * itself so far. A backup then simply takes its place.
 */
export function nothingOwn(s: AppState): boolean {
  const real = withoutSample(s);
  return (
    ![real.sessions, real.notes, real.bookmarks, real.confusions, real.calendars, Object.keys(real.exams ?? {}), Object.keys(real.resourceEdits ?? {})].some((x) => x?.length) &&
    !real.modules.some((m) => m.origin === 'manual' || m.origin === undefined) &&
    !real.lectures.some((l) => l.done || l.manualFraction !== undefined || l.source === 'manual') &&
    !real.sheets.some((x) => x.done || x.source === 'manual' || x.progress > 0 || x.questions?.some((q) => q.activeSec > 0 || q.status !== 'not-started'))
  );
}

/** What Replace would do, as a state ready to save. Incoming is migrated; the sample flag is cleared. */
export function replaceState(incoming: AppState): AppState {
  return { ...migrateState(incoming) };
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

export type CsvCell = string | number | boolean | null | undefined;

/** Escape one cell (RFC 4180). Text that a spreadsheet would run as a formula gets a leading apostrophe. */
export function csvCell(v: CsvCell): string {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'string' ? v : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** CSV text with CRLF line ends and a UTF-8 BOM so Excel on Windows reads accents and symbols correctly. */
export function toCsv(header: string[], rows: CsvCell[][], bom = true): string {
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(','));
  return (bom ? '\uFEFF' : '') + lines.join('\r\n') + '\r\n';
}

/** Parse CSV text (quotes, escaped quotes, CRLF/LF, BOM, embedded newlines). Skips blank lines. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  const endRow = () => {
    row.push(cur);
    cur = '';
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cur);
      cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endRow();
    } else cur += c;
  }
  if (cur !== '' || row.length) endRow();
  return rows;
}

export interface CsvTable {
  name: string;
  header: string[];
  rows: CsvCell[][];
}

const pct1 = (x: number | undefined) => (x === undefined ? '' : Math.round(x * 1000) / 10);

/** All CSV exports. `name` becomes the file stem, e.g. catch-up-lectures-2026-12-19.csv. */
export function buildCsvTables(state: AppState): CsvTable[] {
  const mod = new Map(state.modules.map((m) => [m.id, m]));
  const modName = (id: string) => mod.get(id)?.name ?? id;
  const modCode = (id: string) => mod.get(id)?.code ?? '';
  const lecture = new Map(state.lectures.map((l) => [l.id, l]));
  const sheet = new Map(state.sheets.map((s) => [s.id, s]));
  const lectures: CsvTable = {
    name: 'lectures',
    header: ['module', 'code', 'index', 'title', 'duration_min', 'watched_pct', 'manual_pct', 'done', 'done_at', 'completion_source', 'completion_changed_at', 'actual_min', 'source', 'url'],
    rows: [...state.lectures]
      .sort((a, b) => modName(a.moduleId).localeCompare(modName(b.moduleId)) || a.index - b.index)
      .map((l) => [modName(l.moduleId), modCode(l.moduleId), l.index, l.title, l.durationMin, pct1(l.watchedFraction), l.manualFraction === undefined ? undefined : pct1(l.manualFraction), l.done ? 'yes' : 'no', l.doneAt, l.completion?.source, l.completionChangedAt, l.actualMin, l.source, l.url]),
  };
  const sheets: CsvTable = {
    name: 'sheets',
    header: ['module', 'code', 'title', 'est_min', 'after_lecture', 'due_date', 'progress_pct', 'done', 'done_at', 'actual_min', 'questions', 'source', 'url'],
    rows: [...state.sheets]
      .sort((a, b) => modName(a.moduleId).localeCompare(modName(b.moduleId)) || (a.afterLecture ?? 0) - (b.afterLecture ?? 0))
      .map((s) => [modName(s.moduleId), modCode(s.moduleId), s.title, s.estMin, s.afterLecture, s.dueDate, pct1(s.progress), s.done ? 'yes' : 'no', s.doneAt, s.actualMin, s.questions?.length ?? 0, s.source, s.url]),
  };
  const sessions: CsvTable = {
    name: 'sessions',
    header: ['date', 'module', 'kind', 'item', 'minutes', 'started_at', 'ended_at', 'source'],
    rows: [...state.sessions]
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((s) => [s.date, modName(s.moduleId), s.kind, (s.kind === 'lecture' ? lecture.get(s.refId)?.title : sheet.get(s.refId)?.title) ?? s.refId, s.minutes, s.startedAt, s.endedAt, s.source]),
  };
  const questions: CsvTable = {
    name: 'questions',
    header: ['module', 'sheet', 'question', 'status', 'difficulty', 'confidence', 'active_min', 'hints_used', 'note', 'updated_at'],
    rows: state.sheets.flatMap((s) =>
      (s.questions ?? []).map((q) => [modName(s.moduleId), s.title, q.label, q.status, q.difficulty, q.confidence, Math.round((q.activeSec / 60) * 10) / 10, q.hints?.length ?? 0, q.note, q.updatedAt]),
    ),
  };
  const targetLabel = (t: { kind: string; id?: string; sec?: number; questionId?: string; page?: number }): string => {
    if (t.kind === 'lecture') return `Lecture: ${lecture.get(t.id ?? '')?.title ?? t.id}${t.sec !== undefined ? ' @' + Math.floor(t.sec / 60) + ':' + String(Math.floor(t.sec % 60)).padStart(2, '0') : ''}`;
    if (t.kind === 'sheet') return `Sheet: ${sheet.get(t.id ?? '')?.title ?? t.id}${t.questionId ? ' / ' + t.questionId : ''}`;
    if (t.kind === 'module') return `Module: ${modName(t.id ?? '')}`;
    if (t.kind === 'resource') return `Resource: ${t.id}`;
    return 'General';
  };
  const notes: CsvTable = {
    name: 'bookmarks-notes',
    header: ['type', 'about', 'text', 'tag_or_flag', 'seconds', 'created_at', 'updated_at'],
    rows: [
      ...(state.bookmarks ?? []).map((b): CsvCell[] => ['bookmark', `Lecture: ${lecture.get(b.lectureId)?.title ?? b.lectureId}`, b.label, b.tag, b.sec, b.createdAt, '']),
      ...(state.notes ?? []).map((n): CsvCell[] => ['note', targetLabel(n.target), n.body, n.weak ? 'weak' : '', n.target.kind === 'lecture' ? n.target.sec : '', n.createdAt, n.updatedAt]),
      ...(state.confusions ?? []).map((c): CsvCell[] => ['confusion', targetLabel(c.target), c.text, c.resolved ? 'resolved' : 'open', c.target.kind === 'lecture' ? c.target.sec : '', c.createdAt, c.resolvedAt]),
    ],
  };
  return [lectures, sheets, sessions, questions, notes];
}

/* ------------------------------------------------------------------ */
/* Prior progress import                                               */
/* ------------------------------------------------------------------ */

export interface ProgressRow {
  /** 1-based source line for messages. */
  line: number;
  module: string;
  lecture: string;
  /** undefined = the file says nothing about completion. */
  done?: boolean;
  /** 0..1 */
  watched?: number;
  /** When it was completed, if the file says. */
  at?: string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const HEADER_ALIASES: Record<'module' | 'lecture' | 'done' | 'watched' | 'at', string[]> = {
  module: ['module', 'module code', 'module name', 'course', 'code', 'subject'],
  lecture: ['lecture', 'lecture number', 'lecture no', 'lecture index', 'lecture title', 'title', 'index', 'number', 'no', 'lec'],
  done: ['done', 'complete', 'completed', 'finished', 'watched done', 'status'],
  watched: ['watched', 'watched pct', 'watched percent', 'watched percentage', 'watched fraction', 'coverage', 'progress', 'percent', 'pct'],
  at: ['date', 'done at', 'completed at', 'completed on', 'at', 'when'],
};

export function parseDoneFlag(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v !== 'string') return undefined;
  const s = norm(v);
  if (!s) return undefined;
  if (['yes', 'y', 'true', '1', 'x', 'done', 'complete', 'completed', 'finished', 'watched', 'tick', 'ticked'].includes(s) || /^✓|^✔/.test(v.trim())) return true;
  if (['no', 'n', 'false', '0', 'not done', 'incomplete', 'todo', 'to do', 'not started', 'pending'].includes(s)) return false;
  return undefined;
}

/** "75", "75%", "0.75" -> 0.75. Values above 1 without % are percentages; 1 or below are fractions. */
export function parseWatched(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? clamp01(v > 1 ? v / 100 : v) : undefined;
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t) return undefined;
  const hasPct = t.endsWith('%');
  const n = parseFloat(t.replace('%', ''));
  if (!Number.isFinite(n)) return undefined;
  return clamp01(hasPct || n > 1 ? n / 100 : n);
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

function parseAt(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const t = Date.parse(v.trim());
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

/** Read rows from CSV text or a JSON array / {rows|lectures|progress: [...]}. Throws MigrationError if no usable columns. */
export function parseProgressFile(text: string): ProgressRow[] {
  const t = text.replace(/^\uFEFF/, '').trim();
  if (!t) throw new MigrationError('The file is empty.');
  let objs: { line: number; rec: Record<string, unknown> }[];
  if (t.startsWith('[') || t.startsWith('{')) {
    let j: unknown;
    try {
      j = JSON.parse(t);
    } catch {
      throw new MigrationError('This file is damaged or was cut off, so it cannot be read. Nothing has changed.');
    }
    const arr = Array.isArray(j) ? j : ((j as Record<string, unknown>).rows ?? (j as Record<string, unknown>).lectures ?? (j as Record<string, unknown>).progress);
    if (!Array.isArray(arr)) throw new MigrationError('Expected a JSON list of rows with module and lecture fields.');
    objs = arr.filter((r) => r && typeof r === 'object').map((rec, i) => ({ line: i + 1, rec: rec as Record<string, unknown> }));
  } else {
    const table = parseCsv(t);
    if (table.length < 2) throw new MigrationError('The CSV needs a header row and at least one data row.');
    const head = table[0].map(norm);
    objs = table.slice(1).map((cells, i) => {
      const rec: Record<string, unknown> = {};
      head.forEach((h, c) => (rec[h] = cells[c] ?? ''));
      return { line: i + 2, rec };
    });
  }
  const find = (rec: Record<string, unknown>, key: keyof typeof HEADER_ALIASES): unknown => {
    const keys = Object.keys(rec).map((k) => [norm(k), k] as const);
    for (const alias of HEADER_ALIASES[key]) {
      const hit = keys.find(([n]) => n === alias);
      if (hit) return rec[hit[1]];
    }
    return undefined;
  };
  const rows = objs.map(({ line, rec }): ProgressRow => {
    const w = find(rec, 'watched');
    const d = find(rec, 'done');
    let done = parseDoneFlag(d);
    // A status column may hold text such as "watched 40%": treat it as no completion statement.
    if (done === undefined && typeof d === 'string' && d.trim() && parseWatched(d) !== undefined) done = undefined;
    return {
      line,
      module: String(find(rec, 'module') ?? '').trim(),
      lecture: String(find(rec, 'lecture') ?? '').trim(),
      done,
      watched: parseWatched(w),
      at: parseAt(find(rec, 'at')),
    };
  });
  if (!rows.some((r) => r.module || r.lecture)) throw new MigrationError('Could not find module and lecture columns in that file.');
  return rows;
}

export type ProgressOutcome =
  /** Will change the lecture. */
  | 'apply'
  /** Already matches. */
  | 'same'
  /** Skipped because you changed completion more recently than the file. */
  | 'skip-manual'
  /** The file says not done but you have it done: kept. */
  | 'conflict'
  | 'unknown-module'
  | 'unknown-lecture'
  | 'ambiguous';

export interface ProgressMatch {
  row: ProgressRow;
  outcome: ProgressOutcome;
  lectureId?: string;
  label: string;
  /** Plain-English reason for anything other than apply/same. */
  detail?: string;
  /** What apply would set. */
  setDone?: boolean;
  setWatched?: number;
  setAt?: string;
}

export interface ProgressPreview {
  matches: ProgressMatch[];
  counts: Record<ProgressOutcome, number>;
}

export function findModule(state: AppState, q: string): { id: string } | 'ambiguous' | null {
  const n = norm(q);
  if (!n) return null;
  const mods = state.modules.filter((m) => !m.archived);
  const byCode = mods.filter((m) => m.code && norm(m.code) === n);
  if (byCode.length === 1) return byCode[0];
  const exact = mods.filter((m) => norm(m.name) === n);
  if (exact.length === 1) return exact[0];
  const loose = mods.filter((m) => norm(m.name).includes(n) || n.includes(norm(m.name)) || (m.code && n.includes(norm(m.code))));
  if (loose.length === 1) return loose[0];
  return loose.length > 1 || exact.length > 1 || byCode.length > 1 ? 'ambiguous' : null;
}

function findLecture(lectures: Lecture[], q: string): Lecture | 'ambiguous' | null {
  const n = norm(q);
  if (!n) return null;
  const num = /^(?:lecture|lec|l)?\s*0*(\d+)$/.exec(n);
  if (num) return lectures.find((l) => l.index === Number(num[1])) ?? null;
  const exact = lectures.filter((l) => norm(l.title) === n);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return 'ambiguous';
  const loose = lectures.filter((l) => norm(l.title).includes(n));
  return loose.length === 1 ? loose[0] : loose.length > 1 ? 'ambiguous' : null;
}

/**
 * Work out what a prior-progress file would do. `asOf` is when the file was last saved (used for rows with no date):
 * a lecture whose completion you changed after that is left alone. With neither a row date nor `asOf`, any lecture
 * whose completion was ever changed by hand (completionChangedAt set) and is now not done is left alone.
 */
export function previewProgressImport(state: AppState, rows: ProgressRow[], opts: { asOf?: string } = {}): ProgressPreview {
  const byLecture = new Map<string, ProgressMatch>();
  const matches: ProgressMatch[] = [];
  for (const row of rows) {
    const label = `${row.module || '(no module)'} / ${row.lecture || '(no lecture)'}`;
    const base = { row, label };
    const mod = findModule(state, row.module);
    if (mod === null) {
      matches.push({ ...base, outcome: 'unknown-module', detail: `No module matches "${row.module}".` });
      continue;
    }
    if (mod === 'ambiguous') {
      matches.push({ ...base, outcome: 'ambiguous', detail: `"${row.module}" matches more than one module.` });
      continue;
    }
    const lec = findLecture(state.lectures.filter((l) => l.moduleId === mod.id), row.lecture);
    if (lec === null) {
      matches.push({ ...base, outcome: 'unknown-lecture', detail: `No lecture matches "${row.lecture}".` });
      continue;
    }
    if (lec === 'ambiguous') {
      matches.push({ ...base, outcome: 'ambiguous', detail: `"${row.lecture}" matches more than one lecture.` });
      continue;
    }
    const m = decide(lec, row, opts.asOf);
    const prev = byLecture.get(lec.id);
    if (prev) {
      // Later row for the same lecture: the earlier one is superseded (kept in the list as same with a note).
      prev.outcome = 'same';
      prev.detail = 'Repeated in the file; the later row is used.';
      prev.setDone = undefined;
      prev.setWatched = undefined;
    }
    byLecture.set(lec.id, m);
    matches.push(m);
  }
  const counts = { apply: 0, same: 0, 'skip-manual': 0, conflict: 0, 'unknown-module': 0, 'unknown-lecture': 0, ambiguous: 0 } as Record<ProgressOutcome, number>;
  for (const m of matches) counts[m.outcome]++;
  return { matches, counts };
}

function decide(lec: Lecture, row: ProgressRow, asOf?: string): ProgressMatch {
  const label = `${row.module} / ${lec.index}. ${lec.title}`;
  const out: ProgressMatch = { row, label, lectureId: lec.id, outcome: 'same' };
  const at = row.at ?? asOf;
  const wantDone = row.done === true;
  const wantsUndone = row.done === false;
  let setWatched: number | undefined;
  if (row.watched !== undefined && row.watched > (lec.watchedFraction ?? 0) + 1e-9) setWatched = row.watched;
  if (wantsUndone && lec.done) {
    out.outcome = setWatched === undefined ? 'conflict' : 'apply';
    out.detail = 'The file says not done, but you have it done. Completion kept.';
    out.setWatched = setWatched;
    if (out.outcome === 'apply') out.detail += ' Coverage raised.';
    return out;
  }
  let setDone = false;
  if (wantDone && !lec.done) {
    const local = ts(lec.completionChangedAt);
    const rowAt = ts(at);
    if (!Number.isNaN(local) && (Number.isNaN(rowAt) || local > rowAt)) {
      // You changed completion after the file was made (or the file cannot say when): respect it.
      out.outcome = 'skip-manual';
      out.detail = 'You changed this lecture after the file was saved. Left as is.';
      return out;
    }
    setDone = true;
  }
  if (!setDone && setWatched === undefined) return out;
  out.outcome = 'apply';
  out.setDone = setDone || undefined;
  out.setWatched = setWatched;
  out.setAt = setDone ? row.at : undefined;
  return out;
}

/** Apply the 'apply' rows of a preview. Completion source is 'import'; coverage only ever rises. */
export function applyProgressImport(state: AppState, preview: ProgressPreview, now = new Date()): AppState {
  const nowIso = now.toISOString();
  const byId = new Map<string, ProgressMatch>();
  for (const m of preview.matches) if (m.outcome === 'apply' && m.lectureId) byId.set(m.lectureId, m);
  if (!byId.size) return state;
  const lectures = state.lectures.map((l) => {
    const m = byId.get(l.id);
    if (!m) return l;
    let next: Lecture = { ...l };
    if (m.setWatched !== undefined) next.watchedFraction = Math.max(l.watchedFraction ?? 0, m.setWatched);
    if (m.setDone && !l.done) {
      next = { ...next, done: true, doneAt: m.setAt ?? nowIso, completion: { source: 'import', at: nowIso }, completionChangedAt: nowIso };
    }
    return next;
  });
  return { ...state, lectures, isSample: false, updatedAt: nowIso };
}

/* ------------------------------------------------------------------ */
/* ZIP (store only)                                                    */
/* ------------------------------------------------------------------ */

let CRC_TABLE: Uint32Array | null = null;

export function crc32(data: Uint8Array, crc = 0): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = ~crc >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  /** Defaults to now. */
  date?: Date;
}

function dosDateTime(d: Date): { time: number; date: number } {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * Writes a ZIP archive with no compression (PDFs are already compressed) piece by piece, so that a large one never
 * has to be in memory: put `header(...)`, then that file's bytes, for each file, and `end()` last. UTF-8 names.
 * Up to 65535 files and 4 GB.
 */
export class ZipWriter {
  /** Bytes written so far. */
  offset = 0;
  private central: Uint8Array[] = [];
  private names = new Set<string>();

  header(wanted: string, crc: number, size: number, when = new Date()): Uint8Array {
    const nameBytes = new TextEncoder().encode(this.unique(wanted.replace(/\\/g, '/').replace(/^\/+/, '')));
    const { time, date } = dosDateTime(when);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const cen = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    // The same fields, from "version needed" to the name length.
    cen.set(local.subarray(4, 28), 6);
    cv.setUint32(42, this.offset, true);
    cen.set(nameBytes, 46);
    this.central.push(cen);
    this.offset += local.length + size;
    return local;
  }

  end(): Uint8Array[] {
    const size = this.central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, this.central.length, true);
    ev.setUint16(10, this.central.length, true);
    ev.setUint32(12, size, true);
    ev.setUint32(16, this.offset, true);
    return [...this.central, end];
  }

  private unique(name: string): string {
    const dot = name.lastIndexOf('.');
    let out = name;
    for (let i = 2; this.names.has(out.toLowerCase()); i++) out = dot > 0 ? `${name.slice(0, dot)} (${i})${name.slice(dot)}` : `${name} (${i})`;
    this.names.add(out.toLowerCase());
    return out;
  }
}

/** The header before a file's bytes in an archive that ZipWriter wrote. `size` bytes follow it. Null if it is not one. */
export function readZipHeader(b: Uint8Array): { name: string; crc: number; size: number; length: number } | null {
  if (b.length < 30) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(0, true) !== 0x04034b50 || v.getUint16(8, true) !== 0 || v.getUint16(6, true) & 8) return null;
  const nameLength = v.getUint16(26, true);
  const length = 30 + nameLength + v.getUint16(28, true);
  if (b.length < length) return null;
  return { name: new TextDecoder().decode(b.subarray(30, 30 + nameLength)), crc: v.getUint32(14, true), size: v.getUint32(18, true), length };
}

/** A small ZIP archive in one go. */
export function zipStore(entries: ZipEntry[]): Uint8Array {
  const zip = new ZipWriter();
  const all: Uint8Array[] = [];
  for (const e of entries) all.push(zip.header(e.name, crc32(e.data), e.data.length, e.date), e.data);
  all.push(...zip.end());
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
