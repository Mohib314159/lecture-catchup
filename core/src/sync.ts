import type {
  AppState,
  Completion,
  CompletionSource,
  EchoLessonSnapshot,
  EchoWatchRecord,
  ExtensionData,
  ISODate,
  ISODateTime,
  Lecture,
  EchoSectionSnapshot,
  Module,
  MoodleCourseSnapshot,
  MoodleItem,
  MoodleSnapshot,
  Preferences,
  ProblemSheet,
  StudySession,
  WatchEvent,
} from './types';
import { toISODate } from './dates';
import { mergeEchoHistory } from './history';
import { academicYearOf, courseYearScope, isPastEchoSection } from './academic-year';
import { labelNumber } from './library';
import { DEFAULT_MODULE_OVERHEAD, isSampleModule, LEGACY_SAMPLE_IDS, MODULE_COLORS } from './sample';
import { cleanCourseName, isGenericLectureTitle, moduleCodeOf } from './titles';
import { contentFraction, coverageFractionReached, coverageThresholdOf, stillWatching } from './coverage';

/* ------------------------------ completion ------------------------------ */

/**
 * Completion rules shared by the dashboard (ticks), the merge below (tracker events) and the
 * Echo360 overlay (effective status before the app has merged).
 *
 * - Completion is separate from coverage: nothing here touches `watchedFraction`.
 * - Every change stamps `completionChangedAt`. A tracker event is applied only if it is newer
 *   than that stamp, so an unchanged record can never undo a deliberate untick (or re-tick it).
 */

function timeOf(iso: string | undefined): number | undefined {
  if (typeof iso !== 'string' || !iso) return undefined;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : undefined;
}

/** Lecture with its completion set or cleared by `source` at `at`. Never changes watchedFraction. */
export function withLectureCompletion(
  l: Lecture,
  done: boolean,
  source: CompletionSource,
  at: ISODateTime,
  eventId?: string,
): Lecture {
  if (done) {
    const completion: Completion = eventId ? { source, at, eventId } : { source, at };
    return { ...l, done: true, doneAt: l.done && l.doneAt ? l.doneAt : at, completion, completionChangedAt: at };
  }
  const { doneAt: _doneAt, completion: _completion, ...rest } = l;
  return { ...rest, done: false, completionChangedAt: at };
}

const EVENT_TYPES = new Set(['complete', 'uncomplete']);
const EVENT_SOURCES = new Set<CompletionSource>(['coverage', 'final-window', 'overlay', 'app', 'bulk', 'import']);

/** Valid events (storage is untrusted), deduped by id, oldest first (ties by id). */
export function sortedWatchEvents(events: unknown): WatchEvent[] {
  if (!Array.isArray(events)) return [];
  const byId = new Map<string, WatchEvent>();
  for (const e of events) {
    if (!e || typeof e !== 'object') continue;
    const ev = e as Partial<WatchEvent>;
    if (typeof ev.id !== 'string' || !ev.id || !EVENT_TYPES.has(ev.type as string)) continue;
    if (!EVENT_SOURCES.has(ev.source as CompletionSource) || timeOf(ev.at) === undefined) continue;
    if (!byId.has(ev.id)) byId.set(ev.id, { id: ev.id, type: ev.type!, source: ev.source!, at: ev.at! });
  }
  return [...byId.values()].sort((a, b) => timeOf(a.at)! - timeOf(b.at)! || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Apply a watch record's completion to a lecture:
 * - events in time order, each only if newer than `completionChangedAt` (or that is unset);
 * - a LEGACY record (`completed: true`, no events) only if `completionChangedAt` is unset,
 *   stamping it so it is applied once.
 * Returns the same reference when nothing changes.
 */
export function applyRecordCompletion(l: Lecture, rec: Pick<EchoWatchRecord, 'events' | 'completed' | 'updatedAt' | 'firstSeenAt'>): Lecture {
  const events = sortedWatchEvents(rec.events);
  let cur = l;
  if (events.length) {
    for (const ev of events) {
      const changed = timeOf(cur.completionChangedAt);
      if (changed !== undefined && timeOf(ev.at)! <= changed) continue;
      cur = withLectureCompletion(cur, ev.type === 'complete', ev.source, ev.at, ev.id);
    }
    return cur;
  }
  if (rec.completed === true && timeOf(cur.completionChangedAt) === undefined) {
    const at = timeOf(rec.updatedAt) !== undefined ? rec.updatedAt : timeOf(rec.firstSeenAt) !== undefined ? rec.firstSeenAt : new Date(0).toISOString();
    cur = cur.done ? { ...cur, completionChangedAt: at } : withLectureCompletion(cur, true, 'coverage', at);
  }
  return cur;
}

/** Earlier timestamps are placeholders: the 0.1.0 -> 0.2.0 migration dated unknown completions at the epoch. */
const REAL_TIME_FROM = Date.parse('2001-01-01T00:00:00Z');

/**
 * True when a lecture's completion is genuine progress, i.e. recorded by the tracker or deliberately
 * confirmed by the user. Every real completion (app tick, bulk, overlay, auto rules, import) records
 * its real time in `completion.at`, so:
 * - `completion.at` is a real timestamp (after 2001): genuine, whatever the source;
 * - the time is the epoch / missing / unparseable (a 0.1.0 tick the v1 -> v2 step could not date):
 *   genuine only on a lecture that is not demo data. 0.1.0's "completed through lecture N" set done
 *   without a time, so on a lecture the user, the importer or the merge created this is still a
 *   deliberate tick; on a sample lecture (`sample: true` or an old m<k>-l<i> id) it is the sample's
 *   fake progress.
 * `completionChangedAt` alone proves nothing: the legacy-record path stamps it on a lecture that was
 * already done without touching its completion. A done lecture without any completion record is never
 * genuine (only the sample made those).
 */
export function isGenuineCompletion(l: Pick<Lecture, 'id' | 'done' | 'completion' | 'completionChangedAt' | 'sample'>): boolean {
  if (l.done !== true) return false;
  const c = l.completion;
  if (!c || typeof c !== 'object') return false;
  const at = timeOf(c.at);
  if (at !== undefined && at >= REAL_TIME_FROM) return true;
  return l.sample !== true && !LEGACY_SAMPLE_IDS.lecture.test(String(l.id));
}

/** The lecture marked not done with no completion provenance at all (done, doneAt, completion and completionChangedAt removed). */
export function withoutCompletion<T extends Lecture>(l: T): T {
  const { doneAt: _d, completion: _c, completionChangedAt: _t, ...rest } = l;
  return { ...rest, done: false } as T;
}

/** Completion as the player should show it: the app's lecture (if linked) plus unmerged record events. */
export function effectiveCompletion(
  lecture: Lecture | undefined,
  rec: Pick<EchoWatchRecord, 'events' | 'completed' | 'updatedAt' | 'firstSeenAt'> | undefined,
): { done: boolean; completion?: Completion } {
  const base: Lecture = lecture ?? { id: '', moduleId: '', index: 0, title: '', durationMin: 0, watchedFraction: 0, done: false, source: 'echo360' };
  const l = rec ? applyRecordCompletion(base, rec) : base;
  return l.done ? { done: true, completion: l.completion } : { done: false };
}

/* ------------------------------ matching ------------------------------ */

const ROMAN: Record<string, string> = {
  i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10',
};

/** Lowercase, drop years like 2026/27, drop punctuation, roman numerals I-X -> digits. */
function norm(s: string): string {
  const noYears = s.toLowerCase().replace(/\b(19|20)\d{2}(\s*[/-]\s*\d{2,4})?\b/g, ' ');
  return noYears
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => ROMAN[t] ?? t)
    .join(' ');
}

function plain(s: string): string {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ');
}

function moduleMatches(m: Module, text: string): boolean {
  if (m.code) {
    const code = plain(m.code);
    if (code && ` ${plain(text)} `.includes(` ${code} `)) return true;
  }
  const name = norm(m.name);
  return !!name && ` ${norm(text)} `.includes(` ${name} `);
}

function uniqueMatch(candidates: Module[], text: string): Module | undefined {
  const hits = candidates.filter((m) => moduleMatches(m, text));
  return hits.length === 1 ? hits[0] : undefined;
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  taken.add(id);
  return id;
}

function localDate(iso: string): ISODate | undefined {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : toISODate(d);
}

const finiteNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/* ------------------------------ discovery ------------------------------ */

/**
 * Why a Moodle course is (or is not) a module:
 * - 'excluded': the user excluded it (prefs.discovery.excludedCourseIds). Wins over everything.
 * - 'included': the user included it (prefs.discovery.includedCourseIds).
 * - 'other-year': another academic year's course (year tag or Moodle dates, relative to `ref`).
 * - 'module-code': its name carries a Warwick module code (MA258, MA2K4, ST202, CS241).
 * - 'echo360': its page links to Echo360 recordings.
 * - 'not-a-module': none of these (department hubs, skills courses, ...).
 */
export type CourseDiscoveryReason = 'excluded' | 'included' | 'other-year' | 'module-code' | 'echo360' | 'not-a-module';

export interface CourseRelevance {
  included: boolean;
  reason: CourseDiscoveryReason;
  /** Start year of the course's academic year when it is another year's ('other-year'). */
  year?: number;
}

/**
 * Whether a Moodle course (from the in-progress enrolled snapshot) becomes a module. Pure.
 * `ref` (usually the snapshot's scrapedAt) enables the academic-year rule: only the current year's
 * courses become modules unless the user included one.
 */
export function courseRelevance(
  course: Pick<MoodleCourseSnapshot, 'id' | 'fullname' | 'shortname' | 'echoLinks'> & Partial<Pick<MoodleCourseSnapshot, 'idnumber' | 'startdate' | 'enddate'>>,
  prefs?: Pick<Preferences, 'discovery'> | null,
  ref?: Date | number | string,
): CourseRelevance {
  const d = prefs?.discovery;
  if (Array.isArray(d?.excludedCourseIds) && d!.excludedCourseIds!.includes(course.id)) return { included: false, reason: 'excluded' };
  if (Array.isArray(d?.includedCourseIds) && d!.includedCourseIds!.includes(course.id)) return { included: true, reason: 'included' };
  if (ref !== undefined && !Number.isNaN(new Date(ref).getTime())) {
    const ys = courseYearScope(course, ref);
    if (ys.scope === 'past' || ys.scope === 'future') return { included: false, reason: 'other-year', year: ys.year };
  }
  if (moduleCodeOf(course.fullname) || moduleCodeOf(course.shortname)) return { included: true, reason: 'module-code' };
  if (Array.isArray(course.echoLinks) && course.echoLinks.length > 0) return { included: true, reason: 'echo360' };
  return { included: false, reason: 'not-a-module' };
}

export interface DiscoveredCourse extends CourseRelevance {
  course: MoodleCourseSnapshot;
  /** Module linked to this course, if any (created by discovery or linked by the user). */
  moduleId?: string;
  /** Module name and code discovery uses (or would use) for it. */
  name: string;
  code?: string;
}

/**
 * Every course in the Moodle snapshot with its discovery verdict, for a Settings list
 * ("Modules found on Moodle": include / exclude toggles). Sorted: modules first, then by name.
 */
export function discoveredCourses(state: Pick<AppState, 'modules' | 'prefs'>, moodle: MoodleSnapshot | null | undefined): DiscoveredCourse[] {
  const courses = Array.isArray(moodle?.courses) ? moodle!.courses : [];
  return courses
    .map((course) => {
      const rel = courseRelevance(course, state.prefs, moodle?.scrapedAt);
      const mod = state.modules.find((m) => m.moodleCourseId === course.id && !isSampleModule(m));
      const code = moduleCodeOf(course.fullname) ?? moduleCodeOf(course.shortname);
      const out: DiscoveredCourse = { course, ...rel, name: cleanCourseName(course.fullname, course.shortname) };
      if (code) out.code = code;
      if (mod) out.moduleId = mod.id;
      return out;
    })
    .sort((a, b) => Number(b.included) - Number(a.included) || a.name.localeCompare(b.name) || a.course.id - b.course.id);
}

/**
 * Preferences with a course's discovery override set: 'include' / 'exclude' put its id in that list
 * (and take it out of the other), 'auto' removes it from both. Pure; for a Settings toggle.
 * Excluding a course stops discovery from creating (or re-creating) its module and importing its
 * sheets; it does not delete a module that already exists.
 */
export function withCourseDiscovery(prefs: Preferences, courseId: number, mode: 'include' | 'exclude' | 'auto'): Preferences {
  const d = prefs.discovery ?? {};
  const inc = (d.includedCourseIds ?? []).filter((id) => id !== courseId);
  const exc = (d.excludedCourseIds ?? []).filter((id) => id !== courseId);
  if (mode === 'include') inc.push(courseId);
  if (mode === 'exclude') exc.push(courseId);
  return { ...prefs, discovery: { ...d, includedCourseIds: inc, excludedCourseIds: exc } };
}

/**
 * Remove a module so that discovery respects it. A module linked to Moodle or Echo360 (discovered or
 * linked by hand) is ARCHIVED, keeping its links so the next sync finds it instead of re-creating it,
 * and its Moodle course is added to the discovery exclusions. Any other module (manual, sample) is
 * deleted with its lectures and sheets. Pure; same reference if the module does not exist.
 */
export function withModuleRemoved(state: AppState, moduleId: string): AppState {
  const mod = state.modules.find((m) => m.id === moduleId);
  if (!mod) return state;
  const linked = !isSampleModule(mod) && (mod.moodleCourseId !== undefined || !!mod.echoSectionId);
  if (!linked) {
    const { [moduleId]: _papers, ...exams } = state.exams ?? {};
    return {
      ...state,
      ...(state.exams && { exams }),
      modules: state.modules.filter((m) => m.id !== moduleId),
      lectures: state.lectures.filter((l) => l.moduleId !== moduleId),
      sheets: state.sheets.filter((x) => x.moduleId !== moduleId),
    };
  }
  const next: AppState = { ...state, modules: state.modules.map((m) => (m.id === moduleId ? { ...m, archived: true } : m)) };
  if (mod.moodleCourseId !== undefined && state.prefs) next.prefs = withCourseDiscovery(state.prefs, mod.moodleCourseId, 'exclude');
  else if (mod.moodleCourseId !== undefined) next.prefs = { discovery: { excludedCourseIds: [mod.moodleCourseId] } } as Preferences;
  return next;
}

function isExcluded(s: AppState, courseId: number): boolean {
  return !!s.prefs?.discovery?.excludedCourseIds?.includes(courseId);
}

/** Excluded by the user, or another academic year's course (per the Moodle snapshot), unless the user included it. */
function isOutOfScope(s: AppState, moodle: MoodleSnapshot | undefined, courseId: number): boolean {
  if (isExcluded(s, courseId)) return true;
  const course = moodle?.courses?.find((c) => c && c.id === courseId);
  return !!course && courseRelevance(course, s.prefs, moodle!.scrapedAt).reason === 'other-year';
}

/** Moodle course an Echo360 section was opened from (the service worker's map; keys are lowercase). */
function courseForSection(ext: ExtensionData, sid: string): number | undefined {
  const map = ext.echoCourseMap;
  if (!map || typeof map !== 'object') return undefined;
  const v = map[sid.toLowerCase()] ?? map[sid];
  return finiteNum(v) ? v : undefined;
}

function nextColor(modules: Module[]): string {
  const used = new Set(modules.filter((m) => !isSampleModule(m)).map((m) => String(m.color).toLowerCase()));
  return MODULE_COLORS.find((c) => !used.has(c.toLowerCase())) ?? MODULE_COLORS[modules.length % MODULE_COLORS.length];
}

function createModule(s: AppState, idBase: string, name: string, code: string | undefined, origin: 'moodle' | 'echo360'): Module {
  const speed = s.prefs?.playback?.defaultSpeed;
  const mod: Module = {
    id: uniqueId(idBase, new Set(s.modules.map((m) => m.id))),
    name,
    color: nextColor(s.modules),
    priority: 2,
    playbackSpeed: finiteNum(speed) && speed > 0 ? speed : 2,
    overhead: DEFAULT_MODULE_OVERHEAD,
    origin,
  };
  if (code) mod.code = code;
  s.modules.push(mod);
  return mod;
}

/** Modules that automatic linking may attach to: real (not sample). */
const real = (m: Module) => !isSampleModule(m);

/**
 * Moodle courses -> modules. A course keeps its module (moodleCourseId); else an unlinked real
 * module whose Echo360 section was opened from this course, or a unique name/code match, is linked;
 * else, if the course is relevant (courseRelevance), a module is created (origin 'moodle', id
 * mc-<courseId>). Excluded courses are skipped entirely.
 */
function discoverMoodleModules(s: AppState, ext: ExtensionData, moodle: MoodleSnapshot): void {
  const courses = [...(moodle.courses ?? [])].filter((c) => c && finiteNum(c.id)).sort((a, b) => a.id - b.id);
  for (const course of courses) {
    const rel = courseRelevance(course, s.prefs, moodle.scrapedAt);
    if (rel.reason === 'excluded' || rel.reason === 'other-year') continue;
    if (s.modules.some((m) => m.moodleCourseId === course.id && real(m))) continue;
    const unlinked = s.modules.filter((m) => m.moodleCourseId === undefined && real(m));
    let mod =
      unlinked.find((m) => m.echoSectionId && courseForSection(ext, m.echoSectionId) === course.id) ??
      uniqueMatch(unlinked, `${course.fullname} ${course.shortname}`) ??
      uniqueMatch(unlinked, course.fullname) ??
      uniqueMatch(unlinked, course.shortname);
    if (mod) {
      mod.moodleCourseId = course.id;
      continue;
    }
    if (!rel.included) continue;
    const code = moduleCodeOf(course.fullname) ?? moduleCodeOf(course.shortname);
    mod = createModule(s, `mc-${course.id}`, cleanCourseName(course.fullname, code ?? course.shortname), code, 'moodle');
    mod.moodleCourseId = course.id;
  }
}

/** A section whose every recording is from an earlier academic year is a past year's: it may link to a module, never create one. */
function isPastSection(section: EchoSectionSnapshot): boolean {
  const ref = timeOf(section.scrapedAt);
  return ref !== undefined && isPastEchoSection(section, ref);
}

/**
 * Archive modules discovery made for another academic year's course or Echo360 section (marked
 * autoArchived so they come back by themselves if the course is included again). Archiving keeps
 * every lecture, sheet, note and tick; archived modules are left out of plans, Today and the backlog.
 * Modules you created yourself are never touched.
 */
function archiveOtherYears(s: AppState, ext: ExtensionData): void {
  const moodle = ext.moodle;
  for (const m of s.modules) {
    if (!real(m) || (m.origin !== 'moodle' && m.origin !== 'echo360')) continue;
    let otherYear: boolean | undefined;
    if (m.moodleCourseId !== undefined && moodle?.courses?.some((c) => c && c.id === m.moodleCourseId)) {
      otherYear = isOutOfScope(s, moodle, m.moodleCourseId) && !isExcluded(s, m.moodleCourseId);
    } else if (m.moodleCourseId === undefined && m.echoSectionId) {
      const sec = ext.echoSections?.[m.echoSectionId] ?? ext.echoSections?.[m.echoSectionId.toLowerCase()];
      if (sec) otherYear = isPastSection(sec);
    }
    if (otherYear === true && !m.archived) {
      m.archived = true;
      m.autoArchived = 'other-year';
    } else if (otherYear === false && m.archived && m.autoArchived === 'other-year') {
      m.archived = false;
      delete m.autoArchived;
    }
  }
}

/** The module an Echo360 section's recordings belong to, linking or creating it. Undefined: skip the section. */
function moduleForSection(s: AppState, ext: ExtensionData, sid: string, section: EchoSectionSnapshot): Module | undefined {
  const linked = s.modules.find((m) => m.echoSectionId === sid && real(m));
  if (linked) return linked;

  // Opened from a Moodle course's Echo360 link: that course's module (a course can have several sections).
  const courseId = courseForSection(ext, sid);
  if (courseId !== undefined) {
    if (isOutOfScope(s, ext.moodle, courseId)) return undefined;
    const byCourse = s.modules.find((m) => m.moodleCourseId === courseId && real(m));
    if (byCourse) {
      if (!byCourse.echoSectionId) byCourse.echoSectionId = sid;
      return byCourse;
    }
  }

  const name = section.name ?? '';
  const candidates = s.modules.filter((m) => !m.echoSectionId && real(m) && (courseId === undefined || m.moodleCourseId === undefined));
  let mod = uniqueMatch(candidates, name);
  if (!mod) {
    if (isPastSection(section)) return undefined;
    const code = moduleCodeOf(name);
    mod = createModule(s, `me-${hash(sid)}`, cleanCourseName(name, code ?? 'Recordings'), code, 'echo360');
    if (courseId !== undefined && !s.modules.some((m) => m.moodleCourseId === courseId)) mod.moodleCourseId = courseId;
  }
  mod.echoSectionId = sid;
  return mod;
}

/* ------------------------------ echo360 ------------------------------ */

/**
 * A manual placeholder lecture taken over by a real recording. It keeps its id (notes, bookmarks),
 * index, title, a part the user ticked (manualFraction) and a GENUINE completion only
 * (isGenuineCompletion). Coverage, position, active time and duration are the recording's own:
 * coverage 0 and the scheduled length until mergeWatch fills the measured values from lc:watch;
 * actualMin is the time the user logged on it.
 */
function adoptPlaceholder(p: Lecture, lesson: EchoLessonSnapshot, loggedMin: number): Lecture {
  const { positionSec: _p, watchActiveMin: _w, actualMin: _a, durationVerified: _v, sample: _s, ...rest } = p;
  let out: Lecture = {
    ...rest,
    watchedFraction: 0,
    durationMin: finiteNum(lesson.scheduledMin) && lesson.scheduledMin > 0 ? lesson.scheduledMin : 50,
  };
  if (loggedMin > 0) out.actualMin = loggedMin;
  // A tick or untick on a placeholder was about "lecture N", not this recording: only a genuine completion carries over.
  if (!isGenuineCompletion(p)) out = withoutCompletion(out);
  return out;
}

function mergeEcho(s: AppState, ext: ExtensionData): void {
  const sections = ext.echoSections ?? {};
  const sectionIds = Object.keys(sections).sort();
  const lectureIds = new Set(s.lectures.map((l) => l.id));

  for (const sid of sectionIds) {
    const section = sections[sid];
    if (!section || typeof section !== 'object') continue;
    const mod = moduleForSection(s, ext, sid, section);
    if (!mod) continue;
    const moduleId = mod.id;
    const context = [mod.name, mod.code, section.name, cleanCourseName(section.name)];
    const lessons: EchoLessonSnapshot[] = (section.lessons ?? [])
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l && !l.future && typeof l.lessonId === 'string')
      .sort((a, b) => (a.l.startISO ?? '').localeCompare(b.l.startISO ?? '') || a.i - b.i)
      .map(({ l }) => l);

    const byLesson = new Map<string, Lecture>();
    for (const lec of s.lectures) {
      if (lec.moduleId === moduleId && lec.echoLessonId) byLesson.set(lec.echoLessonId, lec);
    }
    // Placeholders a recording may take over: the user's own manual lectures, never sample ones.
    const manual = s.lectures
      .filter((l) => l.moduleId === moduleId && !l.echoLessonId && l.sample !== true)
      .sort((a, b) => a.index - b.index);
    let maxIndex = s.lectures.filter((l) => l.moduleId === moduleId).reduce((x, l) => Math.max(x, l.index), 0);

    for (const lesson of lessons) {
      const titleOk = !!lesson.title && !isGenericLectureTitle(lesson.title, context);
      let lec = byLesson.get(lesson.lessonId);
      if (!lec) {
        const adopt = manual.shift();
        if (adopt) {
          lec = adoptPlaceholder(adopt, lesson, loggedMinutes(s, adopt.id));
          s.lectures[s.lectures.indexOf(adopt)] = lec;
        } else {
          const index = ++maxIndex;
          lec = {
            id: uniqueId(`${moduleId}-echo-${hash(lesson.lessonId)}`, lectureIds),
            moduleId,
            index,
            title: titleOk ? lesson.title : `Lecture ${index}`,
            durationMin: finiteNum(lesson.scheduledMin) && lesson.scheduledMin > 0 ? lesson.scheduledMin : 50,
            watchedFraction: 0,
            done: false,
            source: 'echo360',
          };
          s.lectures.push(lec);
        }
        byLesson.set(lesson.lessonId, lec);
      }
      lec.source = 'echo360';
      lec.echoLessonId = lesson.lessonId;
      if (lesson.url) lec.url = lesson.url;
      if (lesson.startISO) lec.recordedAt = lesson.startISO;
      if (titleOk && isGenericLectureTitle(lec.title, context) && lec.title !== lesson.title) lec.title = lesson.title;
    }

    // Echo360's Viewed markers become suggestions on Lecture.history only (never completion or coverage).
    mergeEchoHistory(s.lectures, moduleId, lessons, section.scrapedAt);

    // Renumber: echo-linked lectures chronologically, then manual-only lectures in their old order.
    const own = s.lectures.filter((l) => l.moduleId === moduleId);
    const echoL = own
      .filter((l) => l.echoLessonId)
      .sort((a, b) => {
        const ra = a.recordedAt ?? '\uffff';
        const rb = b.recordedAt ?? '\uffff';
        return ra.localeCompare(rb) || a.index - b.index;
      });
    if (echoL.length === 0) continue;
    const rest = own.filter((l) => !l.echoLessonId).sort((a, b) => a.index - b.index);
    [...echoL, ...rest].forEach((l, i) => {
      if (l.index !== i + 1) l.index = i + 1;
    });
    // A recording without a real title is "Lecture {index}" (its date is in recordedAt).
    for (const l of echoL) {
      if (isGenericLectureTitle(l.title, context) && l.title !== `Lecture ${l.index}`) l.title = `Lecture ${l.index}`;
    }
  }
}

/** Minutes the user logged on a lecture themselves (timer, manual, workspace; not the tracker, not the sample). */
function loggedMinutes(s: AppState, lectureId: string): number {
  let total = 0;
  for (const x of s.sessions) {
    if (x && x.kind === 'lecture' && x.refId === lectureId && x.source !== 'extension' && x.sample !== true && finiteNum(x.minutes) && x.minutes > 0) total += x.minutes;
  }
  return total;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The coverage policy, applied to a lecture nobody ever ticked or unticked: when the record's content
 * coverage (coverage.ts) has reached prefs.tracking.coverageThreshold, tick it with source 'coverage', as
 * the player's coverage rule would have (records from before completion events, a threshold lowered in
 * Settings, coverage that grew while no player overlay ran). Any earlier completion change
 * (`completionChangedAt`), including an explicit untick, wins, and so does "not watched" on an Echo360
 * suggestion. Waits while the lecture is still on. Stamps completionChangedAt, so it applies once. Same
 * reference when nothing changes.
 */
export function reconcileCoverage(l: Lecture, rec: Pick<EchoWatchRecord, 'intervals' | 'coveredSec' | 'durationSec' | 'positionSec' | 'updatedAt' | 'firstSeenAt' | 'edges'>, t: Partial<Preferences['tracking']> | undefined): Lecture {
  if (l.done || timeOf(l.completionChangedAt) !== undefined || l.history?.confirmed === 'not-done') return l;
  if (!coverageFractionReached(contentFraction(rec, t, l.moduleId), coverageThresholdOf(t)) || stillWatching(rec)) return l;
  const at = timeOf(rec.updatedAt) !== undefined ? rec.updatedAt : timeOf(rec.firstSeenAt) !== undefined ? rec.firstSeenAt : new Date(0).toISOString();
  return withLectureCompletion(l, true, 'coverage', at);
}

function mergeWatch(s: AppState, ext: ExtensionData): void {
  const watch = ext.watch ?? {};
  const sessionIdx = new Map<string, number>();
  s.sessions.forEach((x, i) => sessionIdx.set(x.id, i));

  for (let li = 0; li < s.lectures.length; li++) {
    let lec = s.lectures[li];
    if (!lec.echoLessonId) continue;
    const rec: EchoWatchRecord | undefined = watch[lec.echoLessonId];
    if (!rec) continue;

    // Measured duration replaces the scheduled estimate (the lecture id stays the same).
    if (finiteNum(rec.durationSec) && rec.durationSec > 0) {
      const dm = Math.max(1, Math.round(rec.durationSec / 60));
      if (lec.durationMin !== dm) lec.durationMin = dm;
      if (lec.durationVerified !== true) lec.durationVerified = true;
      // Coverage only ever raises watchedFraction; completion never inflates it. It is content coverage
      // (coverage.ts: configured intro and outro left out), the number the player shows too.
      const frac = contentFraction(rec, s.prefs?.tracking, lec.moduleId) ?? 0;
      if (frac > (lec.watchedFraction ?? 0)) lec.watchedFraction = frac;
    }
    // Resume point (where you left off, not the furthest point).
    if (finiteNum(rec.positionSec) && rec.positionSec >= 0) {
      const p = Math.round(rec.positionSec);
      if (lec.positionSec !== p) lec.positionSec = p;
    }
    // Actual active watching time (rewatching counts; the record only grows).
    const active = finiteNum(rec.activeSec) ? round1(rec.activeSec / 60) : 0;
    if (active > 0 && active > (lec.watchActiveMin ?? 0)) lec.watchActiveMin = active;
    const cur = lec.actualMin ?? 0;
    if (active > cur) lec.actualMin = active;

    let next = applyRecordCompletion(lec, rec);
    next = reconcileCoverage(next, rec, s.prefs?.tracking);
    if (next !== lec) {
      s.lectures[li] = next;
      lec = next;
    }

    const dates = Object.keys(rec.activeByDate ?? {}).sort();
    for (const date of dates) {
      const minutes = Math.round(rec.activeByDate[date] / 60);
      if (minutes < 1) continue;
      const id = `ext:${rec.lessonId}:${date}`;
      const at = sessionIdx.get(id);
      if (at !== undefined) {
        const ex = s.sessions[at];
        if (ex.minutes !== minutes) ex.minutes = minutes;
        if (ex.refId !== lec.id) ex.refId = lec.id;
        if (ex.moduleId !== lec.moduleId) ex.moduleId = lec.moduleId;
      } else {
        const sess: StudySession = {
          id,
          date,
          kind: 'lecture',
          refId: lec.id,
          moduleId: lec.moduleId,
          minutes,
          source: 'extension',
        };
        sessionIdx.set(id, s.sessions.length);
        s.sessions.push(sess);
      }
    }
  }
}

/* ------------------------------ moodle ------------------------------ */

function sheetNumber(title: string): number | undefined {
  const t = title.replace(/\b(19|20)\d{2}(\s*[/-]\s*\d{2,4})?\b/g, ' ');
  const m = /\d+/.exec(t);
  return m ? parseInt(m[0], 10) : undefined;
}

/** The sheet number of a title: "Problem Sheet 3", "MA258 Assignment 3" and "PS03" are all 3 (module codes and years are not numbers). */
function itemNumber(title: string | undefined): number | undefined {
  if (typeof title !== 'string') return undefined;
  return labelNumber(title) ?? sheetNumber(title);
}

/** A Moodle assignment (hand-in) page. */
const isAssignUrl = (url: string | undefined) => typeof url === 'string' && /\/mod\/assign\//.test(url);

function mergeMoodleSheets(s: AppState, moodle: MoodleSnapshot): void {
  const courses = [...(moodle.courses ?? [])].filter((c) => c && finiteNum(c.id)).sort((a, b) => a.id - b.id);
  const sheetIds = new Set(s.sheets.map((x) => x.id));
  for (const course of courses) {
    if (isOutOfScope(s, moodle, course.id)) continue;
    const mod = s.modules.find((m) => m.moodleCourseId === course.id && real(m));
    if (!mod) continue;
    mergeMoodleCourse(s, mod, course, moodle, sheetIds);
  }
}

/**
 * Sheets of one Moodle course.
 * - A sheet resource and an assignment with the same number are ONE sheet: the resource's link and
 *   title, the assignment's due date.
 * - An assignment never becomes a sheet next to a same-number sheet (in the snapshot, or already in
 *   the module, the user's own included); it only gives that sheet its due date.
 * - A sheet resource takes over a same-number sheet made earlier from its assignment (link, and the
 *   title unless renamed), or a link-less placeholder sheet the user typed in (link only; their title,
 *   estimate, progress and questions stay).
 * Existing ids and user edits are kept; nothing is deleted.
 */
function mergeMoodleCourse(
  s: AppState,
  mod: Module,
  course: MoodleCourseSnapshot,
  moodle: MoodleSnapshot,
  sheetIds: Set<string>,
): void {
  const items = (course.items ?? []).filter((i) => i && (i.kind === 'sheet' || i.kind === 'assignment') && typeof i.url === 'string');
  const nums = items.map((i) => itemNumber(i.title)).filter((n): n is number => n !== undefined);
  const maxNum = nums.length ? Math.max(...nums) : 0;
  const totalLectures = s.lectures.filter((l) => l.moduleId === mod.id).length;
  const events = moodle.events ?? [];

  const dueOf = (item: MoodleItem | undefined): ISODate | undefined => {
    if (!item) return undefined;
    const ev =
      events.find((e) => e.url && e.url === item.url) ??
      events.find(
        (e) =>
          (e.courseId === undefined || e.courseId === course.id) &&
          norm(e.name) === norm(item.title) &&
          norm(item.title) !== '',
      );
    const dueISO = ev?.dueISO ?? item.dueISO;
    return dueISO ? localDate(dueISO) : undefined;
  };

  // First sheet resource and first assignment per number in this course.
  const sheetByNum = new Map<number, MoodleItem>();
  const assignByNum = new Map<number, MoodleItem>();
  for (const item of items) {
    const n = itemNumber(item.title);
    if (n === undefined) continue;
    const map = item.kind === 'sheet' ? sheetByNum : assignByNum;
    if (!map.has(n)) map.set(n, item);
  }
  const ownSheets = () => s.sheets.filter((x) => x.moduleId === mod.id && x.sample !== true);
  const byUrl = (url: string | undefined) => (url ? s.sheets.find((x) => x.sample !== true && x.url === url) : undefined);

  for (const item of items) {
    const n = itemNumber(item.title);
    // Merged into the same-number sheet resource (handled with it).
    if (item.kind === 'assignment' && n !== undefined && sheetByNum.has(n)) continue;
    const partner = item.kind === 'sheet' && n !== undefined && sheetByNum.get(n) === item ? assignByNum.get(n) : undefined;
    const due = dueOf(partner) ?? dueOf(item);

    let existing = byUrl(item.url);
    if (!existing) {
      let takeOver: ProblemSheet | undefined;
      if (item.kind === 'sheet') {
        takeOver =
          byUrl(partner?.url) ??
          (n === undefined
            ? undefined
            : ownSheets().find((x) => x.source === 'moodle' && isAssignUrl(x.url) && itemNumber(x.title) === n) ??
              ownSheets().find((x) => !x.url && itemNumber(x.title) === n));
        if (takeOver) {
          // The resource is the sheet itself: open it, not the hand-in page.
          const madeFromAssignment = takeOver.source === 'moodle' && (takeOver.url === partner?.url || isAssignUrl(takeOver.url));
          if (madeFromAssignment && (takeOver.title === partner?.title || (partner === undefined && isAssignUrl(takeOver.url)))) {
            takeOver.title = item.title;
          }
          takeOver.url = item.url;
        }
      } else if (n !== undefined) {
        // A same-number sheet is already there (imported, or the user's own): the assignment only dates it.
        takeOver = ownSheets().find((x) => itemNumber(x.title) === n);
      }
      existing = takeOver;
    }
    if (existing) {
      if (existing.dueDate === undefined && due) existing.dueDate = due;
      continue;
    }

    let afterLecture: number | undefined;
    if (n !== undefined && maxNum > 0 && totalLectures > 0) {
      afterLecture = Math.min(totalLectures, Math.round((n * totalLectures) / maxNum));
    }
    const sheet: ProblemSheet = {
      id: uniqueId(`${mod.id}-moodle-${hash(item.url)}`, sheetIds),
      moduleId: mod.id,
      title: item.title,
      estMin: 150,
      progress: 0,
      done: false,
      source: 'moodle',
      url: item.url,
    };
    if (afterLecture !== undefined) sheet.afterLecture = afterLecture;
    if (due) sheet.dueDate = due;
    s.sheets.push(sheet);
  }
}

/* ------------------------------ entry ------------------------------ */

/**
 * Merge what the extension collected into the app state. Pure and idempotent; returns the same
 * reference when nothing changes.
 *
 * Order: Moodle courses become (or link to) modules first, so Echo360 sections opened from a course
 * (ext.echoCourseMap) land in its module; then recordings, then watch records, then sheets (which
 * need the lecture count). Sample modules and lectures are never linked, adopted or merged into.
 */
export function mergeExtensionData(state: AppState, ext: ExtensionData): AppState {
  const next: AppState = structuredClone(state);
  if (ext.moodle) discoverMoodleModules(next, ext, ext.moodle);
  mergeEcho(next, ext);
  mergeWatch(next, ext);
  if (ext.moodle) mergeMoodleSheets(next, ext.moodle);
  archiveOtherYears(next, ext);
  return JSON.stringify(next) === JSON.stringify(state) ? state : next;
}
