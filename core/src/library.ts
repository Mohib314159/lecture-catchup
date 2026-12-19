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
 *   autoCacheModuleIds / autoCacheCandidates / offlineStatus
 *
 * Observed facts (LibraryResource) and user edits (AppState.resourceEdits) are kept apart:
 * nothing here writes an edit, and matching only ever ADDS links (never touches a manual one).
 */
import type {
  AppState,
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
      const src = fileSourcePath(o.fileUrl);
      if (src && cached.sourceUrl && src !== cached.sourceUrl) cached.stale = true;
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

/** Solutions resources for a sheet (same module and number), for an explicit "Show solutions". */
export function solutionsForSheet(state: AppState, resources: LibraryItem[] | Record<string, LibraryResource> | LibraryResource[], sheetId: string): LibraryItem[] {
  const sheet = state.sheets.find((s) => s.id === sheetId);
  const n = sheet ? labelNumber(sheet.title) : undefined;
  if (!sheet || n === undefined) return [];
  return toItems(resources, state)
    .filter((r) => r.moduleId === sheet.moduleId && r.kind === 'solutions' && !r.removed && !r.hidden)
    .filter((r) => (labelNumber(r.title) ?? labelNumber(r.fileName)) === n)
    .sort(compareResources);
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
