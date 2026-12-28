/**
 * Library domain logic (pure, no DOM, no storage). OWNER: library agent.
 *
 *   classifyResource(title, modType, fileName)   -> ResourceKind
 *   labelNumber(text) / numberInfo(text)         the "3" in "Sheet 3", "PS3", "Exercises 3", "Week 3"
 *   weekFromSection(name)                        'Week 3' -> 3
 *   effectiveResources(snapshot, edits, modules) observed data + user edits (title/kind/module/hidden)
 *   compareResources(a, b)                       Library order: section, kind, number, title
 *   mergeLibrary(prev, observed, opts)           stable ids, firstSeenAt kept, vanished -> removed: true
 *   diffLibrary(prev, next)                      new / changed / removed (for the inbox)
 *   findDuplicates(resources)                    same bytes (hash) in several places
 *   matchSheetResources(state, resources)        high-confidence auto links + suggestions
 *   suggestResourcesForSheet / solutionsForSheet / applyAutoLinks
 *   autoCacheModuleIds / autoCacheCandidates / updateCheckIds / offlineStatus
 *
 * Observed facts (LibraryResource) and user edits (AppState.resourceEdits) are kept apart:
 * nothing here writes an edit, and matching only ever ADDS links (never touches a manual one).
 */
import type {
  AppState,
  CachedFileInfo,
  LibraryCourse,
  LibraryResource,
  LibrarySnapshot,
  Module,
  ModuleId,
  Preferences,
  ProblemSheet,
  ResourceEdit,
  ResourceKind,
} from './types';

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

/** Lowercase words; letters and digits split apart ("PS3_sol.pdf" -> "ps 3 sol pdf"). */
export function normLabel(s: string): string {
  return ` ${s
    .toLowerCase()
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

/** Remove things whose digits are not label numbers: years, academic years, dates, module codes, sizes. */
function stripNoise(s: string): string {
  return s
    .replace(/\b(?:19|20)\d{2}\s*[/-]\s*\d{2,4}\b/g, ' ') // 2026/27, 2026-2027
    .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, ' ') // 12/10/2026
    .replace(/\b(?:19|20)\d{2}\b/g, ' ') // 2026
    .replace(/\b[A-Za-z]{2,4}\s?\d{3,4}[A-Za-z]?\b/g, ' ') // MA270, CS 132, MA2710
    .replace(/\b\d+(?:\.\d+)?\s*(?:kb|mb|gb|bytes?)\b/gi, ' ') // 1.2 MB
    .replace(/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/gi, ' ') // 6 October
    .replace(/\bv(?:ersion)?\s*\d+(?:\.\d+)*\b/gi, ' '); // v2, version 3
}

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };

export type NumberStrength = 'sheet' | 'lecture' | 'week' | 'other';
export interface NumberInfo {
  n: number;
  strength: NumberStrength;
}

const SHEET_WORDS = 'sheets?|sets?|ps|problems?|exercises?|exercise sheets?|assignments?|homeworks?|worksheets?|questions?|tutorials?|hw|ex|no|number';
const LECTURE_WORDS = 'lectures?|lec|chapters?|ch|parts?|sections?|topics?|units?|notes?|slides?|handouts?';

/**
 * The label number of a title or file name, with how sure we are about its meaning.
 * "Problem Sheet 3" -> {3, sheet}; "PS03.pdf" -> {3, sheet}; "Lecture 5 notes" -> {5, lecture};
 * "Week 3 exercises" -> {3, week}; "Handout 2" -> {2, lecture}; "Sheet IV" -> {4, sheet}.
 */
export function numberInfo(text: string | undefined): NumberInfo | undefined {
  if (!text) return undefined;
  const t = normLabel(stripNoise(text));
  const tryRe = (words: string, strength: NumberStrength): NumberInfo | undefined => {
    const m = new RegExp(` (?:${words}) (?:no |number )?0*(\\d{1,3}) `).exec(t);
    if (m) return { n: parseInt(m[1], 10), strength };
    const r = new RegExp(` (?:${words}) (i{1,3}|iv|vi{0,3}|ix|xi{0,2}) `).exec(t);
    if (r && ROMAN[r[1]]) return { n: ROMAN[r[1]], strength };
    return undefined;
  };
  const found = tryRe(SHEET_WORDS, 'sheet') ?? tryRe(LECTURE_WORDS, 'lecture') ?? tryRe('weeks?|wk|w', 'week');
  if (found) return found;
  // "3. Problems", "Problems (3)", "03 - exercises": a lone small number.
  const nums = [...t.matchAll(/ 0*(\d{1,3}) /g)].map((m) => parseInt(m[1], 10)).filter((n) => n >= 0 && n < 200);
  return nums.length ? { n: nums[0], strength: 'other' } : undefined;
}

/** Just the number ("Sheet 3" -> 3). Used for ordering. */
export function labelNumber(text: string | undefined): number | undefined {
  return numberInfo(text)?.n;
}

/** 'Week 3', 'Wk 3: Groups', 'W3' -> 3. */
export function weekFromSection(name: string | undefined): number | undefined {
  if (!name) return undefined;
  const m = / (?:week|wk|w) 0*(\d{1,2}) /.exec(normLabel(name));
  return m ? parseInt(m[1], 10) : undefined;
}

/* ------------------------------------------------------------------ */
/* Classification                                                      */
/* ------------------------------------------------------------------ */

const SOLUTIONS_RE = / (?:solutions?|soln?s?|sols|answers?|answer key|model answers?|mark ?schemes?|marking schemes?|worked examples? solutions?) /;
const HANDOUT_RE = / (?:formula sheets?|cheat sheets?|cover sheets?|info(?:rmation)? sheets?|data sheets?|reference sheets?|module (?:info|information|handbook|outline|guide)|syllabus|handouts?|handbook|reading list|outline|timetable|guidance|summary sheet) /;
const SLIDES_RE = / (?:slides?|presentation|beamer|pptx?|keynote) /;
const SHEET_RE = / (?:(?:problem|example|exercise|support|assignment|homework|question|practice|tutorial|work|revision|examples) sheets?|sheets? \d+|ps \d+|problem sets?|problems?(?: \d+)?|exercises?(?: \d+)?|assignments? \d+|homeworks? \d+|worksheets?|hw \d+|example sheets?) /;
const NOTES_RE = / (?:lecture notes?|notes?|chapters? \d+|chapters|lectures? \d+|course notes|printed notes|typed notes|handwritten|transcripts?|lecture) /;

/**
 * What a Moodle resource is, from its title, activity type and file name. Solutions win over
 * everything (so they are never matched to a sheet or shown when hidden).
 */
/** Activity types that hold documents. Everything else (quiz, forum, LTI, ...) is 'other', except hand-ins titled as sheets. */
const CONTENT_TYPES = new Set(['resource', 'folder', 'file', 'url', 'page', 'book', 'local']);

export function classifyResource(title: string, modType?: string, fileName?: string): ResourceKind {
  const t = normLabel(`${title ?? ''} ${fileName ?? ''}`);
  const content = !modType || CONTENT_TYPES.has(modType);
  if (modType === 'assign') return SHEET_RE.test(t) && !SOLUTIONS_RE.test(t) ? 'sheet' : 'other';
  if (!content) return 'other';
  if (SOLUTIONS_RE.test(t)) return 'solutions';
  if (HANDOUT_RE.test(t)) return 'handout';
  if (/\.(pptx?|key)$/i.test(fileName ?? '') || SLIDES_RE.test(t)) return 'slides';
  if (SHEET_RE.test(t)) return 'sheet';
  if (NOTES_RE.test(t)) return 'notes';
  return 'other';
}

/** 'assignment' (assessed series) vs 'sheet' (problem/example/exercise series), when the title says. */
export function sheetFamily(text: string | undefined): 'assignment' | 'sheet' | undefined {
  const t = normLabel(text ?? '');
  if (/ (?:assignments?|homeworks?|hw|assessed|coursework) /.test(t)) return 'assignment';
  if (/ (?:sheets?|ps|problems?|exercises?|problem sets?|worksheets?) /.test(t)) return 'sheet';
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Effective resources (observed + user edits)                         */
/* ------------------------------------------------------------------ */

export interface LibraryItem extends LibraryResource {
  /** User hid it (ResourceEdit.hidden). */
  hidden?: boolean;
  /** True if any user edit applies. */
  edited?: boolean;
  /** The observed values before edits, for "reset". */
  original: { title: string; kind: ResourceKind; moduleId?: ModuleId };
}

/** Module of a resource: the user's choice, else the module linked to its Moodle course, else the one seen at import. */
export function resolveModuleId(r: Pick<LibraryResource, 'courseId' | 'moduleId'>, modules: Module[], edit?: ResourceEdit): ModuleId | undefined {
  if (edit?.moduleId && modules.some((m) => m.id === edit.moduleId)) return edit.moduleId;
  const linked = r.courseId ? modules.find((m) => m.moodleCourseId === r.courseId) : undefined;
  if (linked) return linked.id;
  return r.moduleId && modules.some((m) => m.id === r.moduleId) ? r.moduleId : undefined;
}

export function effectiveResource(r: LibraryResource, edit: ResourceEdit | undefined, modules: Module[]): LibraryItem {
  const moduleId = resolveModuleId(r, modules, edit);
  const item: LibraryItem = {
    ...r,
    title: edit?.title?.trim() || r.title,
    kind: edit?.kind ?? r.kind,
    original: { title: r.title, kind: r.kind, moduleId: r.moduleId },
  };
  if (moduleId) item.moduleId = moduleId;
  else delete item.moduleId;
  if (edit?.hidden) item.hidden = true;
  if (edit && (edit.title || edit.kind || edit.moduleId || edit.hidden)) item.edited = true;
  return item;
}

export function effectiveResources(
  snapshot: LibrarySnapshot | undefined,
  edits: Record<string, ResourceEdit> | undefined,
  modules: Module[],
): LibraryItem[] {
  const out = Object.values(snapshot?.resources ?? {}).map((r) => effectiveResource(r, edits?.[r.id], modules));
  return out.sort(compareResources);
}

const KIND_ORDER: Record<ResourceKind, number> = { sheet: 0, solutions: 1, notes: 2, slides: 3, handout: 4, other: 5 };

/** Library order inside a module: Moodle section, then kind, then label number, then title. */
export function compareResources(a: LibraryResource, b: LibraryResource): number {
  const sa = a.sectionNumber ?? a.week ?? 999;
  const sb = b.sectionNumber ?? b.week ?? 999;
  if (sa !== sb) return sa - sb;
  if (KIND_ORDER[a.kind] !== KIND_ORDER[b.kind]) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  const na = labelNumber(a.title) ?? labelNumber(a.fileName) ?? 999;
  const nb = labelNumber(b.title) ?? labelNumber(b.fileName) ?? 999;
  if (na !== nb) return na - nb;
  const t = a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  return t !== 0 ? t : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/* ------------------------------------------------------------------ */
/* Snapshot merge and diff                                             */
/* ------------------------------------------------------------------ */

/** What a sync observed for one resource (no timestamps, no cache info). */
export type ObservedResource = Omit<LibraryResource, 'firstSeenAt' | 'lastSeenAt' | 'cached' | 'removed'>;

/** Pluginfile path without query/hash: Moodle bumps a revision number in it when the file is replaced. */
export function fileSourcePath(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.split(/[?#]/)[0];
  }
}

/** Two links to different files. The same link written in another way ("%20" or a space) is not a change. */
export function isOtherFile(a: string | undefined, b: string | undefined): boolean {
  const plain = (url: string | undefined) => {
    const path = fileSourcePath(url);
    if (!path) return undefined;
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  };
  const [x, y] = [plain(a), plain(b)];
  return x !== undefined && y !== undefined && x !== y;
}

export interface MergeOptions {
  now: string;
  /** Courses whose page was fetched and parsed in this sync. Only their missing resources become `removed`. */
  syncedCourseIds: number[];
  courses?: LibraryCourse[];
}

/**
 * Fold one sync's observations into the stored snapshot. Ids are stable (`moodle:<course>:<cmid>[:file]`),
 * firstSeenAt and cached copies are kept, resources that vanished from a course that synced get
 * `removed: true` (never deleted), local imports are never touched.
 */
export function mergeLibrary(prev: LibrarySnapshot | undefined, observed: ObservedResource[], opts: MergeOptions): LibrarySnapshot {
  const resources: Record<string, LibraryResource> = {};
  const prevRes = prev?.resources ?? {};
  const synced = new Set(opts.syncedCourseIds);
  const seen = new Set<string>();

  for (const o of observed) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    const p = prevRes[o.id];
    const next: LibraryResource = { ...o, firstSeenAt: p?.firstSeenAt ?? opts.now, lastSeenAt: opts.now };
    if (!next.fileUrl && p?.fileUrl) next.fileUrl = p.fileUrl;
    if (!next.mimeType && p?.mimeType) next.mimeType = p.mimeType;
    if (p?.cached) {
      const cached = { ...p.cached };
      // A copy that does not say where it came from was made from the link known until now.
      if (isOtherFile(o.fileUrl, cached.sourceUrl ?? p.fileUrl)) cached.stale = true;
      next.cached = cached;
    }
    resources[o.id] = next;
  }
  for (const [id, p] of Object.entries(prevRes)) {
    if (seen.has(id)) continue;
    if (!id.startsWith('local:') && synced.has(p.courseId) && !p.removed) resources[id] = { ...p, removed: true };
    else resources[id] = p;
  }

  const courses = new Map<number, LibraryCourse>();
  for (const c of prev?.courses ?? []) courses.set(c.id, c);
  for (const c of opts.courses ?? []) courses.set(c.id, c);

  const out: LibrarySnapshot = { resources, syncedAt: opts.now };
  if (courses.size) out.courses = [...courses.values()].sort((a, b) => a.id - b.id);
  return out;
}

/* ------------------------------------------------------------------ */
/* The list of files in a backup                                       */
/* ------------------------------------------------------------------ */

/** The saved copy of `r`, with only the versions whose bytes are in this browser. */
function copyHere(r: LibraryResource, have: ReadonlySet<string>): CachedFileInfo | undefined {
  if (!r.cached || !have.has(r.cached.hash)) return undefined;
  const { previous, ...rest } = r.cached;
  const kept = previous?.filter((h) => have.has(h));
  return kept?.length ? { ...rest, previous: kept } : rest;
}

/**
 * Bring back the list of files a backup holds: entries that are not here are added and nothing here is changed
 * or removed. A saved copy counts only when its bytes are in this browser (`have`: their SHA-256). `moduleOf`
 * gives the id a module of the file has here. Returns `here` itself when there is nothing to bring back.
 */
export function mergeFileList(here: LibrarySnapshot, file: LibrarySnapshot, have: ReadonlySet<string>, moduleOf: (id: string) => string = (id) => id): LibrarySnapshot {
  const resources = { ...here.resources };
  let changed = false;
  for (const r of Object.values(file.resources)) {
    if (r.modType === 'assign') continue;
    const mine = resources[r.id];
    const cached = copyHere(r, have);
    if (!mine) {
      const { cached: _c, moduleId, ...rest } = r;
      void _c;
      resources[r.id] = { ...rest, ...(moduleId ? { moduleId: moduleOf(moduleId) } : {}), ...(cached ? { cached } : {}) };
      changed = true;
    } else if (cached && !mine.cached) {
      resources[r.id] = { ...mine, cached: isOtherFile(mine.fileUrl, cached.sourceUrl) ? { ...cached, stale: true } : cached };
      changed = true;
    } else if (cached && mine.cached) {
      // Older versions kept on the other computer.
      const own = mine.cached;
      const more = [cached.hash, ...(cached.previous ?? [])].filter((h) => h !== own.hash && !own.previous?.includes(h));
      if (!more.length) continue;
      resources[r.id] = { ...mine, cached: { ...own, previous: [...(own.previous ?? []), ...more] } };
      changed = true;
    }
  }
  if (!changed) return here;
  const out: LibrarySnapshot = { ...here, resources };
  const courses = new Map([...(file.courses ?? []), ...(here.courses ?? [])].map((c) => [c.id, c]));
  if (courses.size) out.courses = [...courses.values()].sort((a, b) => a.id - b.id);
  // Which courses are this year's is only known here once Moodle has been read.
  if (!here.syncedAt && !here.outOfScopeCourseIds && file.outOfScopeCourseIds) out.outOfScopeCourseIds = file.outOfScopeCourseIds;
  return out;
}

export interface FilesNotBack {
  /** Added by hand: only the student has them. */
  add: string[];
  /** Saved from Moodle: they can be downloaded again. */
  download: string[];
  /** Saved from Moodle, which no longer has them. */
  gone: string[];
}

/** Titles of the files that had a saved copy in the backup and have none in `now`. Hidden files are left out. */
export function filesNotBack(file: LibrarySnapshot | undefined, now: LibrarySnapshot, edits: Record<string, ResourceEdit> | undefined): FilesNotBack {
  const out: FilesNotBack = { add: [], download: [], gone: [] };
  for (const r of Object.values(file?.resources ?? {})) {
    if (r.modType === 'assign' || edits?.[r.id]?.hidden || now.resources[r.id]?.cached) continue;
    const local = r.id.startsWith('local:');
    if (!local && !r.cached) continue;
    if (local && r.removed) continue;
    const list = local ? out.add : r.removed || now.resources[r.id]?.removed ? out.gone : out.download;
    list.push(edits?.[r.id]?.title ?? r.title);
  }
  for (const l of [out.add, out.download, out.gone]) l.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return out;
}

export interface LibraryDiff {
  added: LibraryResource[];
  changed: { before: LibraryResource; after: LibraryResource; fields: string[] }[];
  removed: LibraryResource[];
}

const DIFF_FIELDS: (keyof LibraryResource)[] = ['title', 'kind', 'section', 'fileUrl', 'url'];

/** What changed between two snapshots. A resource that comes back after removal counts as added. */
export function diffLibrary(prev: LibrarySnapshot | undefined, next: LibrarySnapshot | undefined): LibraryDiff {
  const a = prev?.resources ?? {};
  const b = next?.resources ?? {};
  const diff: LibraryDiff = { added: [], changed: [], removed: [] };
  for (const [id, after] of Object.entries(b)) {
    const before = a[id];
    if (after.removed) {
      if (before && !before.removed) diff.removed.push(after);
      continue;
    }
    if (!before || before.removed) {
      diff.added.push(after);
      continue;
    }
    const fields: string[] = DIFF_FIELDS.filter((f) => before[f] !== after[f]) as string[];
    if (before.cached?.hash && after.cached?.hash && before.cached.hash !== after.cached.hash) fields.push('content');
    if (!before.cached?.stale && after.cached?.stale) fields.push('stale');
    if (fields.length) diff.changed.push({ before, after, fields });
  }
  return diff;
}

/** Groups (2+ ids) of resources whose cached bytes are identical. */
export function findDuplicates(resources: LibraryResource[]): string[][] {
  const byHash = new Map<string, string[]>();
  for (const r of resources) {
    if (!r.cached?.hash || r.removed) continue;
    const g = byHash.get(r.cached.hash) ?? [];
    g.push(r.id);
    byHash.set(r.cached.hash, g);
  }
  return [...byHash.values()].filter((g) => g.length > 1).map((g) => g.sort());
}

/* ------------------------------------------------------------------ */
/* Offline status and auto-cache                                       */
/* ------------------------------------------------------------------ */

export type OfflineStatus = 'available' | 'stale' | 'not-cached';

export function offlineStatus(r: Pick<LibraryResource, 'cached'>): OfflineStatus {
  if (!r.cached) return 'not-cached';
  return r.cached.stale ? 'stale' : 'available';
}

/**
 * Can this resource be downloaded as a file? Moodle file activities, files inside folders and files
 * linked from labels/section summaries ('file'). Never links, pages, quizzes or assignment hand-ins.
 */
export function isDownloadable(r: Pick<LibraryResource, 'modType' | 'mimeType' | 'id' | 'fileUrl'>): boolean {
  if (r.id.startsWith('local:')) return false;
  const ok = r.modType === 'resource' || ((r.modType === 'folder' || r.modType === 'file') && !!r.fileUrl);
  return ok && (!r.mimeType || isPdfMime(r.mimeType));
}

export function isPdfMime(m: string | undefined): boolean {
  if (!m) return false;
  return /pdf|octet-stream|force-download/i.test(m);
}

/** Modules whose PDFs are downloaded automatically. Default: every module (opt-out list). */
export function autoCacheModuleIds(prefs: Preferences['library'], modules: Module[]): Set<ModuleId> {
  const live = modules.filter((m) => !m.archived);
  if (prefs.autoCacheAll !== false) {
    const off = new Set(prefs.autoCacheExcluded ?? []);
    return new Set(live.filter((m) => !off.has(m.id)).map((m) => m.id));
  }
  const on = new Set(prefs.autoCacheModules ?? []);
  return new Set(live.filter((m) => on.has(m.id)).map((m) => m.id));
}

/**
 * Resources to download automatically, in Library order: not yet cached (or stale), downloadable,
 * of an auto-cached module, not hidden, still on Moodle. Solutions are included (they stay hidden in
 * the UI behind "Show solutions" when hideSolutions is on).
 */
export function autoCacheCandidates(items: LibraryItem[], prefs: Preferences['library'], modules: Module[], skip?: Set<string>): LibraryItem[] {
  const mods = autoCacheModuleIds(prefs, modules);
  const order = new Map(modules.map((m, i) => [m.id, i]));
  return items
    .filter((r) => !r.removed && !r.hidden && r.moduleId && mods.has(r.moduleId))
    .filter((r) => (!r.cached || r.cached.stale) && isDownloadable(r) && !skip?.has(r.id))
    .sort((a, b) => (order.get(a.moduleId!) ?? 0) - (order.get(b.moduleId!) ?? 0) || compareResources(a, b));
}

const HOUR = 3_600_000;
/** A sheet still to be done is asked about daily: a late correction or an extra question matters before the deadline. */
const CHECK_OPEN_SHEET_MS = 20 * HOUR;
const CHECK_OTHER_MS = 72 * HOUR;

/**
 * Saved copies to ask Moodle about now, in case the lecturer replaced the file: sheets still to be done every day and
 * everything else every three days. Sheets still to be done come first, then whatever has waited longest, so with
 * more files than one round takes, every file still gets its turn. `skip`: files that just failed to answer.
 */
export function updateCheckIds(items: LibraryItem[], moduleIds: Set<string>, sheets: Pick<ProblemSheet, 'done' | 'resourceId'>[], now: number, opts: { skip?: Set<string>; limit?: number } = {}): string[] {
  const open = new Set(sheets.filter((s) => !s.done && s.resourceId).map((s) => s.resourceId));
  return items
    .filter((r) => r.cached && !r.cached.stale && !r.removed && r.moduleId && moduleIds.has(r.moduleId) && isDownloadable(r) && !opts.skip?.has(r.id))
    .map((r) => ({ id: r.id, soon: open.has(r.id), at: Date.parse(r.cached!.checkedAt ?? r.cached!.cachedAt) || 0 }))
    .filter((r) => now - r.at > (r.soon ? CHECK_OPEN_SHEET_MS : CHECK_OTHER_MS))
    .sort((a, b) => Number(b.soon) - Number(a.soon) || a.at - b.at)
    .slice(0, opts.limit ?? 30)
    .map((r) => r.id);
}

/* ------------------------------------------------------------------ */
/* Sheet <-> resource matching                                         */
/* ------------------------------------------------------------------ */

export interface SheetMatch {
  sheetId: string;
  resourceId: string;
  /** 0..~1.2, higher is better. >= AUTO_LINK_SCORE with a clear margin is linked automatically. */
  score: number;
  /** Plain reason for the UI, e.g. 'Same number (3) in Analysis 3'. */
  reason: string;
}

export interface MatchResult {
  /** High-confidence links for sheets that have no resource yet. */
  links: SheetMatch[];
  /** Ranked candidates for sheets that are not linked and not confidently matched. */
  suggestions: Record<string, SheetMatch[]>;
}

export const AUTO_LINK_SCORE = 0.8;
const AUTO_MARGIN = 0.15;
const SUGGEST_MIN = 0.3;

function isFileLike(r: LibraryResource): boolean {
  return r.modType === 'resource' || r.modType === 'folder' || r.modType === 'file' || r.modType === 'local' || isPdfMime(r.mimeType);
}

function sameText(a: string, b: string): boolean {
  return normLabel(stripNoise(a)) === normLabel(stripNoise(b));
}

function scoreSheet(sheet: ProblemSheet, r: LibraryItem): SheetMatch | null {
  const sNum = numberInfo(sheet.title);
  const rNum = numberInfo(r.title) ?? numberInfo(r.fileName);
  const fileLike = isFileLike(r);
  const sameUrl = !!sheet.url && sheet.url === r.url;
  let score = 0;
  const why: string[] = [];

  if (sNum && rNum && sNum.n === rNum.n) {
    const strong = sNum.strength === 'sheet' && rNum.strength === 'sheet';
    score += strong ? 0.7 : 0.5;
    why.push(`same number (${sNum.n})`);
  } else if (sNum && rNum) {
    if (!sameUrl) return null; // different numbers never match unless it is the very same Moodle activity
  }
  const sf = sheetFamily(sheet.title);
  const rf = sheetFamily(`${r.title} ${r.fileName ?? ''}`);
  if (score > 0) {
    if (sf && rf) score += sf === rf ? 0.15 : -0.25;
    else score += 0.05;
  }
  if (sameUrl) {
    score += fileLike ? 0.3 : 0.1;
    why.push('same Moodle item');
  }
  if (sameText(sheet.title, r.title)) {
    score += 0.15;
    if (!why.length) why.push('same title');
  }
  if (score <= 0) return null;
  score += fileLike ? 0.1 : -0.1;
  return { sheetId: sheet.id, resourceId: r.id, score: Math.round(score * 100) / 100, reason: why.join(', ') || 'same module' };
}

function candidatesFor(sheet: ProblemSheet, items: LibraryItem[]): SheetMatch[] {
  const pool = items.filter((r) => r.moduleId === sheet.moduleId && !r.removed && !r.hidden && r.kind === 'sheet');
  const scored = pool.map((r) => ({ r, m: scoreSheet(sheet, r) })).filter((x): x is { r: LibraryItem; m: SheetMatch } => !!x.m);
  // Prefer the PDF: when a file candidate exists, Moodle pages/links/hand-ins only count if nothing else does.
  const files = scored.filter((x) => isFileLike(x.r) && x.m.score >= 0.5);
  const use = files.length ? files : scored;
  return use.map((x) => x.m).sort((a, b) => b.score - a.score || (a.resourceId < b.resourceId ? -1 : 1));
}

function toItems(resources: LibraryItem[] | Record<string, LibraryResource> | LibraryResource[], state: AppState): LibraryItem[] {
  const list = Array.isArray(resources) ? resources : Object.values(resources);
  return list.map((r) => ('original' in r ? (r as LibraryItem) : effectiveResource(r, state.resourceEdits?.[r.id], state.modules)));
}

/**
 * Match unlinked sheets to library resources by module + number (+ series and same Moodle item).
 * Solutions, hidden and removed resources are never candidates. Sheets that already have a
 * resourceId (manual or auto) are left alone. No lecture dependency is inferred.
 */
export function matchSheetResources(
  state: AppState,
  resources: LibraryItem[] | Record<string, LibraryResource> | LibraryResource[],
): MatchResult {
  const items = toItems(resources, state);
  const result: MatchResult = { links: [], suggestions: {} };
  const taken = new Set(state.sheets.map((s) => s.resourceId).filter(Boolean) as string[]);
  for (const sheet of state.sheets) {
    if (sheet.resourceId) continue;
    const c = candidatesFor(sheet, items).filter((m) => !taken.has(m.resourceId));
    if (!c.length) continue;
    const [best, second] = c;
    if (best.score >= AUTO_LINK_SCORE && (!second || best.score - second.score >= AUTO_MARGIN)) {
      result.links.push(best);
      taken.add(best.resourceId);
    } else {
      const sug = c.filter((m) => m.score >= SUGGEST_MIN).slice(0, 5);
      if (sug.length) result.suggestions[sheet.id] = sug;
    }
  }
  return result;
}

/**
 * Ranked resources to offer for one sheet (the workspace "choose the PDF" picker): matches first,
 * then the module's other sheet-like files in Library order. Never solutions.
 */
export function suggestResourcesForSheet(
  state: AppState,
  resources: LibraryItem[] | Record<string, LibraryResource> | LibraryResource[],
  sheetId: string,
  limit = 6,
): SheetMatch[] {
  const sheet = state.sheets.find((s) => s.id === sheetId);
  if (!sheet) return [];
  const items = toItems(resources, state);
  const ranked = candidatesFor(sheet, items).filter((m) => m.resourceId !== sheet.resourceId);
  const have = new Set(ranked.map((m) => m.resourceId));
  const rest = items
    .filter((r) => r.moduleId === sheet.moduleId && !r.removed && !r.hidden && r.kind === 'sheet' && !have.has(r.id) && r.id !== sheet.resourceId)
    .sort(compareResources)
    .map((r) => ({ sheetId, resourceId: r.id, score: 0.1, reason: 'same module' }));
  return [...ranked, ...rest].slice(0, limit);
}

export interface SolutionMatch {
  /** The best solutions resource, when there is one. */
  item?: LibraryItem;
  /**
   * 'high': the user chose it, or the number matches exactly one released solutions file.
   * 'low': only a plausible guess (no number to compare, duplicates, or a different series): offer, never reveal silently.
   */
  confidence: 'high' | 'low' | 'none';
  /** Every plausible solutions resource, best first (the picker for "Not this one"). */
  candidates: LibraryItem[];
  /** Plain reason for the UI. */
  reason: string;
}

/** Number of a solutions file from its title/file name; a lecture/chapter number says nothing about a sheet. */
function solutionNumber(r: LibraryItem): NumberInfo | undefined {
  const t = numberInfo(r.title);
  const f = numberInfo(r.fileName);
  const pick = (t && t.strength !== 'other' ? t : undefined) ?? (f && f.strength !== 'other' ? f : undefined) ?? t ?? f;
  return pick && pick.strength !== 'lecture' ? pick : undefined;
}

/**
 * The released solutions file for a sheet. Local rules only; never crosses modules and only looks at
 * resources already in the Library (removed/hidden excluded). A choice the user made (solutionLink
 * 'manual') always wins. Otherwise: same module, same sheet/week number in the title or file name
 * ("Sheet 3 solutions", "Assignment 3 - solutions", "Exercises 3 sols", "Week 3 answers").
 */
export function matchSolution(
  state: AppState,
  resources: LibraryItem[] | Record<string, LibraryResource> | LibraryResource[],
  sheetId: string,
): SolutionMatch {
  const none = (reason: string): SolutionMatch => ({ confidence: 'none', candidates: [], reason });
  const sheet = state.sheets.find((s) => s.id === sheetId);
  if (!sheet) return none('Unknown sheet');
  const items = toItems(resources, state);

  if (sheet.solutionLink === 'manual' && sheet.solutionResourceId) {
    const chosen = items.find((r) => r.id === sheet.solutionResourceId && !r.removed);
    if (chosen) return { item: chosen, confidence: 'high', candidates: [chosen], reason: 'Chosen by you' };
  }

  const pool = items.filter((r) => r.moduleId === sheet.moduleId && r.kind === 'solutions' && !r.removed && !r.hidden).sort(compareResources);
  if (!pool.length) return none('No released solutions in this module yet');

  const linked = sheet.resourceId ? items.find((r) => r.id === sheet.resourceId) : undefined;
  const sNum = numberInfo(sheet.title) ?? numberInfo(linked?.title) ?? numberInfo(linked?.fileName);
  const sFamily = sheetFamily(sheet.title) ?? sheetFamily(linked?.title);
  const sameNumber = sNum ? pool.filter((r) => solutionNumber(r)?.n === sNum.n) : [];

  if (sameNumber.length) {
    // Same number, but "Assignment 3" is not "Sheet 3": narrow by series, then by section.
    let best = sameNumber;
    const fam = best.filter((r) => {
      const f = sheetFamily(`${r.title} ${r.fileName ?? ''}`);
      return !f || !sFamily || f === sFamily;
    });
    if (fam.length) best = fam;
    const conflict = fam.length === 0;
    if (best.length > 1 && linked?.sectionNumber !== undefined) {
      const sec = best.filter((r) => r.sectionNumber === linked.sectionNumber);
      if (sec.length) best = sec;
    }
    const ordered = [...best, ...sameNumber.filter((r) => !best.includes(r))];
    if (best.length === 1 && !conflict) {
      return { item: best[0], confidence: 'high', candidates: ordered, reason: `Same number (${sNum!.n}) in ${best[0].title}` };
    }
    return {
      item: best[0],
      confidence: 'low',
      candidates: ordered,
      reason: conflict ? `Number ${sNum!.n} matches but it is a different series` : `${best.length} solutions files match number ${sNum!.n}`,
    };
  }

  // No number match. A different number rules a file out; the rest are only guesses.
  let plausible = pool.filter((r) => {
    const n = solutionNumber(r);
    return !sNum || !n || (n.strength === 'week' && linked?.week !== undefined && n.n === linked.week);
  });
  // With a linked sheet PDF, solutions in the same course section are closer than the rest.
  if (plausible.length > 1 && linked?.sectionNumber !== undefined) {
    const sec = plausible.filter((r) => r.sectionNumber === linked.sectionNumber);
    if (sec.length) plausible = sec;
  }
  if (plausible.length === 1) return { item: plausible[0], confidence: 'low', candidates: plausible, reason: 'Only solutions file for this module, no number to confirm' };
  if (plausible.length) return { confidence: 'none', candidates: plausible, reason: 'Several solutions files and none matches this sheet number' };
  return none(sNum ? `No solutions for number ${sNum.n}` : 'No matching solutions');
}

/** Solutions resources for a sheet, best first, for an explicit "Show solutions". Consistent with matchSolution. */
export function solutionsForSheet(state: AppState, resources: LibraryItem[] | Record<string, LibraryResource> | LibraryResource[], sheetId: string): LibraryItem[] {
  const m = matchSolution(state, resources, sheetId);
  if (m.confidence === 'none') return [];
  return m.item ? [m.item, ...m.candidates.filter((r) => r.id !== m.item!.id)] : m.candidates;
}

/** The sheet with the user's solutions choice remembered (a correction), or cleared with undefined. */
export function withSolutionChoice(sheet: ProblemSheet, resourceId: string | undefined): ProblemSheet {
  if (resourceId) {
    if (sheet.solutionResourceId === resourceId && sheet.solutionLink === 'manual') return sheet;
    return { ...sheet, solutionResourceId: resourceId, solutionLink: 'manual' };
  }
  if (sheet.solutionResourceId === undefined && sheet.solutionLink === undefined) return sheet;
  const { solutionResourceId: _r, solutionLink: _l, ...rest } = sheet;
  return rest;
}

/** Apply auto links: sets resourceId + resourceLink 'auto' ONLY where a sheet has no resourceId. Same reference if nothing changes. */
export function applyAutoLinks(state: AppState, links: SheetMatch[]): AppState {
  if (!links.length) return state;
  const byId = new Map(links.map((l) => [l.sheetId, l.resourceId]));
  let changed = false;
  const sheets = state.sheets.map((s) => {
    const rid = byId.get(s.id);
    if (!rid || s.resourceId) return s;
    changed = true;
    return { ...s, resourceId: rid, resourceLink: 'auto' as const };
  });
  return changed ? { ...state, sheets } : state;
}
