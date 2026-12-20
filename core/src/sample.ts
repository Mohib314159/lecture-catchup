import { SCHEMA_VERSION, type AppState, type ExtensionData, type Lecture, type Module, type ProblemSheet } from './types';
import { addDays, today as todayFn } from './dates';

/** Module colours tuned for a dark UI. Muted, distinct hues; no neon. */
export const MODULE_COLORS = ['#8B9CF7', '#5FC4B4', '#E5B25D', '#E98A9B', '#B79AF2', '#7DB8E8', '#C7D36F'];

/** Notes overhead a new module starts with (the Add module form's default, 35%). */
export const DEFAULT_MODULE_OVERHEAD = 0.35;

/** Prefix of every id the demo sample creates (modules, lectures, sheets, sessions). */
export const SAMPLE_ID_PREFIX = 'sample-';

interface SampleSpec {
  name: string;
  total: number;
  done: number;
  durationMin: number;
  sheetEvery: number;
  sheetMin: number;
  speed: number;
  overhead: number;
  priority: 1 | 2 | 3;
}

const SPECS: SampleSpec[] = [
  { name: 'Analysis 3', total: 30, done: 13, durationMin: 50, sheetEvery: 3, sheetMin: 180, speed: 1.75, overhead: 0.5, priority: 3 },
  { name: 'Algebra 3', total: 30, done: 18, durationMin: 50, sheetEvery: 3, sheetMin: 150, speed: 2, overhead: 0.4, priority: 2 },
  { name: 'Modelling 3', total: 20, done: 10, durationMin: 50, sheetEvery: 2, sheetMin: 150, speed: 2, overhead: 0.3, priority: 2 },
  { name: 'Combinatorics', total: 20, done: 10, durationMin: 50, sheetEvery: 2, sheetMin: 120, speed: 2, overhead: 0.35, priority: 2 },
  { name: 'Geometry', total: 20, done: 12, durationMin: 50, sheetEvery: 2, sheetMin: 120, speed: 2.25, overhead: 0.3, priority: 1 },
];

/**
 * Ids the sample used before schema 3 (no `sample` flag back then): modules m1..m5, lectures
 * m<k>-l<i>, sheets m<k>-s<j>, history sessions seed-<n>. Ids the app creates for real data never
 * look like this (m-<random>, <module>-l-<random>, <module>-echo-<hash>, <module>-moodle-<hash>, ss-<random>).
 */
export const LEGACY_SAMPLE_IDS = {
  module: /^m\d+$/,
  lecture: /^m\d+-l\d+$/,
  sheet: /^m\d+-s\d+$/,
  session: /^seed-\d+$/,
} as const;

/** Names the sample has always used, by module position (m1..m5 before schema 3). Used to recognise old sample data. */
export const SAMPLE_MODULE_NAMES: readonly string[] = SPECS.map((s) => s.name);

/**
 * Illustrative backlog, ONLY for an explicit "Try with sample data". Never used on a normal install.
 * Every entity is flagged (`sample: true`, modules `origin: 'sample'`) and its id starts with `sample-`,
 * so it can never be mistaken for, or merged into, real progress.
 */
export function sampleState(today = todayFn()): AppState {
  const modules: Module[] = [];
  const lectures: Lecture[] = [];
  const sheets: ProblemSheet[] = [];

  SPECS.forEach((s, mi) => {
    const id = `${SAMPLE_ID_PREFIX}m${mi + 1}`;
    modules.push({
      id,
      name: s.name,
      color: MODULE_COLORS[mi % MODULE_COLORS.length],
      priority: s.priority,
      playbackSpeed: s.speed,
      overhead: s.overhead,
      origin: 'sample',
    });
    for (let i = 1; i <= s.total; i++) {
      const done = i <= s.done;
      lectures.push({
        sample: true,
        id: `${id}-l${i}`,
        moduleId: id,
        index: i,
        title: `Lecture ${i}`,
        durationMin: s.durationMin,
        watchedFraction: done ? 1 : 0,
        done,
        source: 'manual',
      });
    }
    const nSheets = Math.floor(s.total / s.sheetEvery);
    for (let k = 1; k <= nSheets; k++) {
      const after = k * s.sheetEvery;
      const done = after <= s.done - s.sheetEvery; // sheets lag behind lectures
      sheets.push({
        sample: true,
        id: `${id}-s${k}`,
        moduleId: id,
        title: `Sheet ${k}`,
        estMin: s.sheetMin,
        afterLecture: after,
        progress: done ? 1 : 0,
        done,
        source: 'manual',
      });
    }
  });

  return {
    version: SCHEMA_VERSION,
    modules,
    lectures,
    sheets,
    availability: {
      // Sun..Sat minutes
      weekly: [360, 540, 540, 540, 540, 540, 420],
      overrides: {},
    },
    settings: {
      startDate: today,
      targetWeeks: 3,
      lectureBand: [240, 300],
      sheetBand: [180, 240],
      minChunkMin: 30,
      bufferDays: 1,
    },
    sessions: [],
    isSample: true,
  };
}

/** Same as sampleState, with two weeks of fake past sessions so analytics screens have something to show. */
export function sampleStateWithHistory(today = todayFn()): AppState {
  const s = sampleState(today);
  let n = 0;
  for (let d = 14; d >= 1; d--) {
    const date = addDays(today, -d);
    if (d % 6 === 0) continue; // a couple of missed days
    s.modules.forEach((m, i) => {
      if ((d + i) % 3 === 0) return;
      s.sessions.push({
        sample: true,
        id: `${SAMPLE_ID_PREFIX}seed-${n++}`,
        date,
        kind: (d + i) % 2 ? 'lecture' : 'sheet',
        refId: `${m.id}-l1`,
        moduleId: m.id,
        minutes: 35 + ((d * 17 + i * 23) % 70),
        source: 'manual',
      });
    });
  }
  return s;
}

/* ------------------------------------------------------------------ */
/* Telling sample data from real data                                  */
/* ------------------------------------------------------------------ */

/** A module created by the demo sample. */
export function isSampleModule(m: Pick<Module, 'origin'>): boolean {
  return m.origin === 'sample';
}

/** True if any module, lecture, sheet or session is demo data. */
export function hasSampleEntities(s: Pick<AppState, 'modules' | 'lectures' | 'sheets' | 'sessions'>): boolean {
  return (
    s.modules.some(isSampleModule) ||
    s.lectures.some((l) => l.sample === true) ||
    s.sheets.some((x) => x.sample === true) ||
    (s.sessions ?? []).some((x) => x.sample === true)
  );
}

/** True if the extension has collected anything real (an Echo360 section, a watch record or a Moodle course). */
export function hasRealExtensionData(ext: ExtensionData | null | undefined): boolean {
  if (!ext) return false;
  return (
    Object.keys(ext.echoSections ?? {}).length > 0 ||
    Object.keys(ext.watch ?? {}).length > 0 ||
    (ext.moodle?.courses?.length ?? 0) > 0
  );
}

/**
 * `state` without its demo data. Every sample module, lecture, sheet and session goes, with the
 * bookmarks on sample lectures and today's queue/minimum-day picks (they were made from sample tasks).
 * Everything else the user made or set (their own modules, notes, availability, settings, prefs,
 * calendars) stays. `isSample` becomes false. Returns the same reference when there is no sample.
 */
export function withoutSample(state: AppState): AppState {
  if (!state.isSample && !hasSampleEntities(state)) return state;
  const sampleModules = new Set(state.modules.filter(isSampleModule).map((m) => m.id));
  const lectures = state.lectures.filter((l) => l.sample !== true && !sampleModules.has(l.moduleId));
  const keptLectures = new Set(lectures.map((l) => l.id));
  const droppedLectures = new Set(state.lectures.filter((l) => !keptLectures.has(l.id)).map((l) => l.id));
  const next: AppState = {
    ...state,
    modules: state.modules.filter((m) => !sampleModules.has(m.id)),
    lectures,
    sheets: state.sheets.filter((x) => x.sample !== true && !sampleModules.has(x.moduleId)),
    sessions: (state.sessions ?? []).filter((x) => x.sample !== true && !sampleModules.has(x.moduleId)),
    isSample: false,
  };
  if (state.bookmarks) next.bookmarks = state.bookmarks.filter((b) => !droppedLectures.has(b.lectureId));
  delete next.queue;
  delete next.mvd;
  return next;
}

/**
 * Real data replaces the demo: when the state is the sample (flagged, or holding sample entities)
 * and the extension has collected real Echo360 or Moodle data, the sample is dropped wholesale
 * (see withoutSample) BEFORE that data is merged. Pure; returns the same reference otherwise.
 */
export function dropSampleForRealData(state: AppState, ext: ExtensionData | null | undefined): AppState {
  if (!hasRealExtensionData(ext)) return state;
  return withoutSample(state);
}
