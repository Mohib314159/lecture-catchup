/**
 * Schema migrations. Every load and every import goes through migrateState(), so data saved by
 * an older version (0.1.0 = schema v1) is upgraded in place without losing anything.
 *
 * Rules: never drop unknown fields, never reset user data, only fill defaults and convert.
 */
import { SCHEMA_VERSION, type AppState, type Lecture, type Preferences, type ProblemSheet, type StudySession } from './types';
import { today } from './dates';
import { LEGACY_SAMPLE_IDS, SAMPLE_MODULE_NAMES } from './sample';
import { isGenericLectureTitle } from './titles';
import { isGenuineCompletion, withoutCompletion } from './sync';

export const DEFAULT_PREFS: Preferences = {
  tracking: {
    coverageThreshold: 0.9,
    finalWindowMin: 0,
    finalWindowPrompt: true,
    autoTickFinalWindow: true,
    autoTickMinCoverage: 0.5,
  },
  playback: { defaultSpeed: 2, applyModuleSpeed: true },
  desktop: {
    prepareSitesOnLaunch: true,
    studyFullscreen: true,
    autoReturn: true,
    autoReturnSec: 10,
    openOnBrowserStart: false,
  },
  library: { autoCacheModules: [], maxCacheMB: 500, hideSolutions: true },
  tutor: { enabled: true, unlockMin: [10, 20, 40] },
  appearance: { look: 'band', palette: 'night' },
  transcripts: { save: false },
};

/** Deep-fill missing preference keys with defaults, keeping every value the user set (and keys this build does not fill, e.g. `discovery`). */
export function withDefaultPrefs(p: Partial<Preferences> | undefined): Preferences {
  const src = (p ?? {}) as Partial<Record<keyof Preferences, Record<string, unknown>>>;
  const out = { ...src } as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_PREFS) as (keyof Preferences)[]) {
    out[key] = { ...(DEFAULT_PREFS[key] as object), ...((src[key] as object | undefined) ?? {}) };
  }
  return out as unknown as Preferences;
}

const DEFAULT_SETTINGS = (): AppState['settings'] => ({ startDate: today(), targetWeeks: 3, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 });
/** For old data that has no hours in it: what it was planned with all along. */
const DEFAULT_WEEKLY = (): AppState['availability']['weekly'] => [360, 540, 540, 540, 540, 540, 420];
/** A new install: 4 hours a day, so that someone who skips the intro does not start with ten lectures. */
const FIRST_WEEKLY = (): AppState['availability']['weekly'] => [240, 240, 240, 240, 240, 240, 240];

/**
 * A fresh, real, EMPTY state: no modules, lectures, sheets or sessions; default availability,
 * plan settings and preferences; not the sample. What a new install (extension or website) starts
 * with and what "Clear everything" leaves. Modules then appear by automatic discovery.
 */
export function emptyState(day: string = today()): AppState {
  return {
    version: SCHEMA_VERSION,
    modules: [],
    lectures: [],
    sheets: [],
    availability: { weekly: FIRST_WEEKLY(), overrides: {} },
    settings: { ...DEFAULT_SETTINGS(), startDate: day },
    sessions: [],
    prefs: { ...withDefaultPrefs(undefined), fullscreenDefaultApplied: true, outroOffApplied: true },
    bookmarks: [],
    notes: [],
    confusions: [],
    resourceEdits: {},
    inbox: { seen: {}, dismissed: {} },
    isSample: false,
  };
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

/** Cheap shape check used before migrating imported or stored JSON. */
export function looksLikeState(x: unknown): x is Partial<AppState> {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return Array.isArray(o.modules) && Array.isArray(o.lectures) && Array.isArray(o.sheets);
}

const noLength = (l: Lecture): boolean => !(finite(l.durationMin) && l.durationMin > 0);

/**
 * Upgrade any stored/imported state to the current schema. Idempotent: migrating current
 * data returns an equal object. Throws MigrationError if the input is not a Catch-up state
 * or comes from a NEWER schema than this build understands.
 */
export function migrateState(raw: unknown): AppState {
  if (!looksLikeState(raw)) throw new MigrationError('Not a Catch-up backup: modules, lectures or sheets missing.');
  const s = raw as AppState;
  if (s.version !== undefined && (typeof s.version !== 'number' || !Number.isInteger(s.version) || s.version < 1)) {
    throw new MigrationError('Not a Catch-up backup: the schema version is not valid.');
  }
  const from = typeof s.version === 'number' ? s.version : 1;
  if (from > SCHEMA_VERSION) {
    throw new MigrationError(`This data is from a newer version of Catch-up (schema ${from}). Update the extension first.`);
  }
  for (const key of ['modules', 'lectures', 'sheets'] as const) {
    const bad = (s[key] as unknown[]).some((x) => !x || typeof x !== 'object' || Array.isArray(x) || typeof (x as { id?: unknown }).id !== 'string');
    if (bad) throw new MigrationError(`Not a Catch-up backup: some ${key} are damaged (missing id).`);
  }
  let next: AppState = { ...s };

  if (from < 2) {
    // v1 -> v2: completion provenance, prefs, notes/bookmarks collections.
    next = {
      ...next,
      lectures: next.lectures.map((l) =>
        l.done && !l.completion
          ? { ...l, completion: { source: l.source === 'echo360' && (l.watchedFraction ?? 0) >= 0.9 ? 'coverage' : 'app', at: l.doneAt ?? new Date(0).toISOString() } }
          : l,
      ),
    };
  }

  if (from < 3) {
    // v2 -> v3: remove the demo sample and the fake progress it lent to real recordings.
    next = purgeLegacySample({ ...next, sessions: Array.isArray(next.sessions) ? next.sessions : [] });
    // Reaching the final minutes now completes a lecture by default (the old default was off, which
    // read as "the final-five-minute completion does nothing"). Settings > Tracking can turn it off.
    const p = next.prefs as Partial<Preferences> | undefined;
    if (p?.tracking && p.tracking.autoTickFinalWindow === false) {
      next = { ...next, prefs: { ...p, tracking: { ...p.tracking, autoTickFinalWindow: true } } as Preferences };
    }
  }

  const avail = (next.availability ?? {}) as Partial<AppState['availability']>;
  next = {
    ...next,
    version: SCHEMA_VERSION,
    // A lecture with no length could not be planned or counted: the usual 50 minutes until the real one is known.
    ...(next.lectures.some(noLength) ? { lectures: next.lectures.map((l) => (noLength(l) ? { ...l, durationMin: 50 } : l)) } : {}),
    sessions: Array.isArray(next.sessions) ? next.sessions : [],
    // Only fill what is missing; a saved weekly pattern or plan setting is never replaced.
    availability: { ...avail, weekly: avail.weekly ?? DEFAULT_WEEKLY(), overrides: avail.overrides ?? {} },
    settings: { ...DEFAULT_SETTINGS(), ...(next.settings ?? {}) },
    prefs: withDefaultPrefs(next.prefs),
    bookmarks: next.bookmarks ?? [],
    notes: next.notes ?? [],
    confusions: next.confusions ?? [],
    resourceEdits: next.resourceEdits ?? {},
    inbox: next.inbox ?? { seen: {}, dismissed: {} },
  };
  // Lectures open full screen by default (asked for Dec 2026): switch it on once for existing data;
  // Settings > Desktop can turn it off again and that choice is kept.
  if (next.prefs && !next.prefs.fullscreenDefaultApplied) {
    next = { ...next, prefs: { ...next.prefs, desktop: { ...next.prefs.desktop, studyFullscreen: true }, fullscreenDefaultApplied: true } };
  }
  // The last minutes of a lecture are not an outro unless the student says so, and nothing moves on to the next
  // lecture by itself (asked for Dec 2026: lecturers who teach to the end were ticked off and left early). Switched
  // off once for existing data; Settings > Tracking can turn either on again and that choice is kept.
  if (next.prefs && !next.prefs.outroOffApplied) {
    next = { ...next, prefs: { ...next.prefs, tracking: { ...next.prefs.tracking, finalWindowMin: 0, autoAdvance: false }, outroOffApplied: true } };
  }
  return next;
}

/** Preferences of a state, with defaults filled. Use this instead of reading state.prefs directly. */
export function prefsOf(s: Pick<AppState, 'prefs'>): Preferences {
  return withDefaultPrefs(s.prefs);
}

/* ------------------------------------------------------------------ */
/* v2 -> v3: remove the demo sample from real data                     */
/* ------------------------------------------------------------------ */

const REAL_TIME_FROM = Date.parse('2001-01-01T00:00:00Z');
const LECTURE_N = /^\s*lecture\s+\d+\s*$/i;

/**
 * True when the state shows it grew out of the built-in sample (before schema 3 sample entities had
 * no flag): it is still marked as the sample, holds the sample's fake history sessions (seed-<n>,
 * always created with it and never removable on their own), or a module m<k> still carries the
 * sample's name for that slot. Only then are the sample's old id patterns treated as sample data.
 */
function grewFromSample(s: AppState): boolean {
  if (s.isSample === true) return true;
  if (s.sessions.some((x) => !!x && (x.sample === true || LEGACY_SAMPLE_IDS.session.test(String(x.id))))) return true;
  return s.modules.some((m) => {
    if (m.origin) return false;
    const k = /^m(\d+)$/.exec(m.id);
    return !!k && SAMPLE_MODULE_NAMES[Number(k[1]) - 1] === m.name;
  });
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** A sample lecture kept because it is real now: genuine numbers only (mergeWatch re-adds coverage, position and active time from lc:watch). */
function resetSampleLecture(l: Lecture, loggedMin: number | undefined): Lecture {
  const { sample: _s, positionSec: _p, watchActiveMin: _w, actualMin: _a, durationVerified, ...rest } = l;
  const out: Lecture = { ...rest, watchedFraction: 0 };
  if (l.echoLessonId) {
    out.source = 'echo360';
    // A measured duration is real; the sample's (or a placeholder's) is not.
    if (durationVerified === true && finite(l.durationMin) && l.durationMin > 0) out.durationVerified = true;
    else out.durationMin = 50;
  }
  // Time the user logged on it (focus timer, manual, workspace) is genuine.
  if (loggedMin && loggedMin > 0) out.actualMin = loggedMin;
  if (l.done) return isGenuineCompletion(l) ? out : withoutCompletion(out);
  // Not done: a completionChangedAt here is a deliberate untick (so an older tracker event cannot re-tick it).
  const { doneAt: _d, completion: _c, ...notDone } = out;
  return notDone;
}

/**
 * Schema 3 cleanup, run once on older data. Conservative: it only removes demo data and the fake
 * progress the demo lent to real recordings, never anything the user recorded or confirmed.
 *
 * - Sample entities: `sample: true`, or (only when the state grewFromSample) the old ids
 *   m<k> / m<k>-l<i> / m<k>-s<j> / seed-<n>.
 * - Sample history sessions are deleted.
 * - A sample lecture linked to a real recording (echoLessonId) stays, with the same id (notes,
 *   bookmarks and ext: sessions keep pointing at it): coverage 0, position / active time cleared,
 *   duration 50 unless measured, actualMin = minutes the user logged on it, completion only if genuine.
 * - Any other sample lecture is deleted unless the user touched it (genuine completion, a part ticked,
 *   a session, bookmark, note or confusion on it); then it stays as a manual lecture, reset the same way.
 * - A sample sheet is deleted unless touched (questions, a session, note or confusion on it, a manual
 *   PDF link, ticked done, progress set by hand). Moodle-imported sheets are real and stay.
 * - A sample module stays (origin 'manual', name and speed kept) if it is linked to Echo360/Moodle or
 *   still owns anything; otherwise it is deleted.
 * - On EVERY lecture: a completion that is not genuine (see isGenuineCompletion: the epoch-dated
 *   completions the v1 -> v2 step gave sample lectures) is cleared, and a generic Echo360 title
 *   ("MA270 - 2026-11-02") becomes "Lecture {index}".
 * - On every sheet: an epoch-dated doneAt is not genuine; the sheet is marked not done.
 */
export function purgeLegacySample(s: AppState): AppState {
  const gate = grewFromSample(s);
  const sampleModule = (m: AppState['modules'][number]) => m.origin === 'sample' || (gate && !m.origin && LEGACY_SAMPLE_IDS.module.test(m.id));
  const sampleLecture = (l: Lecture) => l.sample === true || (gate && LEGACY_SAMPLE_IDS.lecture.test(l.id));
  const sampleSheet = (x: ProblemSheet) =>
    x.sample === true || (gate && LEGACY_SAMPLE_IDS.sheet.test(x.id) && x.source !== 'moodle');
  const sampleSession = (x: StudySession) => !!x && (x.sample === true || (gate && LEGACY_SAMPLE_IDS.session.test(String(x.id))));

  const sessions = s.sessions.filter((x) => !sampleSession(x));
  let purged = sessions.length !== s.sessions.length;

  // What the user's own records point at.
  const lectureRefs = new Set<string>();
  const sheetRefs = new Set<string>();
  const loggedMin = new Map<string, number>();
  for (const x of sessions) {
    if (!x || typeof x.refId !== 'string') continue;
    (x.kind === 'sheet' ? sheetRefs : lectureRefs).add(x.refId);
    if (x.kind === 'lecture' && x.source !== 'extension' && finite(x.minutes) && x.minutes > 0) {
      loggedMin.set(x.refId, (loggedMin.get(x.refId) ?? 0) + x.minutes);
    }
  }
  for (const b of s.bookmarks ?? []) if (b && typeof b.lectureId === 'string') lectureRefs.add(b.lectureId);
  for (const n of [...(s.notes ?? []), ...(s.confusions ?? [])]) {
    const t = n?.target;
    if (t?.kind === 'lecture') lectureRefs.add(t.id);
    else if (t?.kind === 'sheet') sheetRefs.add(t.id);
  }

  const modById = new Map(s.modules.map((m) => [m.id, m]));
  const lectures: Lecture[] = [];
  for (const l0 of s.lectures) {
    let l = l0;
    if (sampleLecture(l)) {
      const touched = isGenuineCompletion(l) || (finite(l.manualFraction) && l.manualFraction > 0) || lectureRefs.has(l.id);
      if (!l.echoLessonId && !touched) {
        purged = true;
        continue;
      }
      l = resetSampleLecture(l, loggedMin.get(l.id));
    } else if (l.done && !isGenuineCompletion(l)) {
      l = withoutCompletion(l);
    }
    const m = modById.get(l.moduleId);
    if (typeof l.title !== 'string' || (!LECTURE_N.test(l.title) && isGenericLectureTitle(l.title, [m?.name, m?.code]))) {
      l = { ...l, title: `Lecture ${l.index}` };
    }
    lectures.push(l);
  }

  const sheets: ProblemSheet[] = [];
  for (const x0 of s.sheets) {
    let x = x0;
    if (sampleSheet(x)) {
      const touched =
        (Array.isArray(x.questions) && x.questions.length > 0) ||
        sheetRefs.has(x.id) ||
        x.resourceLink === 'manual' ||
        !!x.doneAt ||
        x.progressOverride === true;
      if (!touched) {
        purged = true;
        continue;
      }
      const { sample: _s, ...rest } = x;
      x = rest;
    }
    const doneAt = typeof x.doneAt === 'string' ? Date.parse(x.doneAt) : NaN;
    if (x.done && Number.isFinite(doneAt) && doneAt < REAL_TIME_FROM) {
      const { doneAt: _d, ...rest } = x;
      x = { ...rest, done: false, progress: x.progress >= 1 ? 0 : x.progress };
    }
    sheets.push(x);
  }

  const owned = new Set<string>([...lectures.map((l) => l.moduleId), ...sheets.map((x) => x.moduleId), ...sessions.map((x) => x.moduleId)]);
  const modules: AppState['modules'] = [];
  for (const m of s.modules) {
    if (!sampleModule(m)) {
      modules.push(m);
      continue;
    }
    if (m.echoSectionId || m.moodleCourseId !== undefined || owned.has(m.id)) modules.push({ ...m, origin: 'manual' });
    else purged = true;
  }

  const next: AppState = { ...s, modules, lectures, sheets, sessions };
  if (s.isSample) next.isSample = false;
  if (purged) {
    // Built from sample tasks; today's plan is rebuilt from the real data.
    delete next.queue;
    delete next.mvd;
    delete next.kept;
    delete next.doneParts;
  }
  return next;
}
