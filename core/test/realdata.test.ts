/**
 * Real data only: no sample on a normal install, automatic module discovery, no fake progress
 * inherited from placeholders or the demo, and the v2 -> v3 cleanup of existing installs.
 */
import { describe, expect, it } from 'vitest';
import {
  cleanCourseName,
  courseRelevance,
  discoveredCourses,
  displayLectureTitle,
  dropSampleForRealData,
  emptyState,
  hasSampleEntities,
  isGenericLectureTitle,
  isGenuineCompletion,
  mergeExtensionData,
  migrateState,
  moduleCodeOf,
  MODULE_COLORS,
  purgeLegacySample,
  sampleState,
  sampleStateWithHistory,
  SCHEMA_VERSION,
  withCourseDiscovery,
  withModuleRemoved,
  withoutSample,
  type AppState,
  type EchoLessonSnapshot,
  type EchoSectionSnapshot,
  type EchoWatchRecord,
  type ExtensionData,
  type Lecture,
  type MoodleCourseSnapshot,
  type MoodleSnapshot,
} from '../src';

const D = '2026-12-18';
const EPOCH = new Date(0).toISOString();

function lesson(n: number, sectionId = 'S1', over: Partial<EchoLessonSnapshot> = {}): EchoLessonSnapshot {
  const d = String(n).padStart(2, '0');
  return {
    lessonId: `${sectionId}-L${n}`,
    sectionId,
    title: `MA258 - 2026-10-${d}`,
    startISO: `2026-10-${d}T10:00:00.000`,
    endISO: `2026-10-${d}T11:00:00.000`,
    scheduledMin: 60,
    future: false,
    url: `https://echo360.org.uk/lesson/${sectionId}-L${n}/classroom`,
    ...over,
  };
}
function section(sectionId: string, name: string, lessons: EchoLessonSnapshot[], scrapedAt = '2026-12-18T00:00:00Z'): EchoSectionSnapshot {
  return { sectionId, host: 'echo360.org.uk', name, url: `https://echo360.org.uk/section/${sectionId}/home`, lessons, scrapedAt };
}
function rec(lessonId: string, over: Partial<EchoWatchRecord> = {}): EchoWatchRecord {
  return { lessonId, url: 'u', coveredSec: 0, maxPositionSec: 0, activeSec: 0, intervals: [], lastSpeed: 1, completed: false, activeByDate: {}, firstSeenAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', ...over };
}
function course(id: number, fullname: string, over: Partial<MoodleCourseSnapshot> = {}): MoodleCourseSnapshot {
  return { id, fullname, shortname: fullname.split(' ')[0], url: `https://moodle.warwick.ac.uk/course/view.php?id=${id}`, echoLinks: [], items: [], ...over };
}
function moodle(courses: MoodleCourseSnapshot[], events: MoodleSnapshot['events'] = []): MoodleSnapshot {
  return { host: 'moodle.warwick.ac.uk', scrapedAt: '2026-12-18T00:00:00Z', courses, events };
}
function ext(over: Partial<ExtensionData> = {}): ExtensionData {
  return { echoSections: {}, watch: {}, ...over };
}
const sections = (...xs: EchoSectionSnapshot[]) => Object.fromEntries(xs.map((x) => [x.sectionId, x]));
const watch = (...xs: EchoWatchRecord[]) => Object.fromEntries(xs.map((x) => [x.lessonId, x]));
const lecturesOf = (s: AppState, moduleId: string) => s.lectures.filter((l) => l.moduleId === moduleId).sort((a, b) => a.index - b.index);

const ANALYSIS = course(101, 'MA258-15 Mathematical Analysis III (2026/27)', { shortname: 'MA258-15' });
const ALGEBRA = course(102, 'MA2K4: Algebra II [2026-27]', { shortname: 'MA2K4' });
const HUB = course(103, 'Maths Undergraduate Hub', { shortname: 'MathsHub' });
const ECHO_ONLY = course(104, 'Year 2 Lecture Recordings', { shortname: 'Y2REC', echoLinks: ['https://echo360.org.uk/section/S9/home'] });

/* ------------------------------------------------------------------ */

describe('no sample on a normal install', () => {
  it('a fresh state is empty, real and current', () => {
    const s = emptyState(D);
    expect(s).toMatchObject({ version: SCHEMA_VERSION, modules: [], lectures: [], sheets: [], sessions: [], isSample: false });
    expect(s.settings.startDate).toBe(D);
    expect(s.availability.weekly).toEqual([240, 240, 240, 240, 240, 240, 240]);
    expect(hasSampleEntities(s)).toBe(false);
    expect(migrateState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it('a new install starts at 4 hours a day; hours already saved, or planned with all along, stay', () => {
    const own = { ...emptyState(D), availability: { weekly: [0, 540, 540, 540, 540, 540, 60] as AppState['availability']['weekly'], overrides: {} } };
    expect(migrateState(JSON.parse(JSON.stringify(own))).availability.weekly).toEqual([0, 540, 540, 540, 540, 540, 60]);
    const { availability: _, ...old } = emptyState(D);
    expect(migrateState(JSON.parse(JSON.stringify({ ...old, version: 1 }))).availability.weekly).toEqual([360, 540, 540, 540, 540, 540, 420]);
  });

  it('the sample (explicit only) is flagged everywhere and uses sample- ids', () => {
    const s = sampleStateWithHistory(D);
    expect(s.isSample).toBe(true);
    expect(s.version).toBe(SCHEMA_VERSION);
    expect(s.modules.every((m) => m.origin === 'sample' && m.id.startsWith('sample-'))).toBe(true);
    expect(s.lectures.every((l) => l.sample === true && l.id.startsWith('sample-'))).toBe(true);
    expect(s.sheets.every((x) => x.sample === true && x.id.startsWith('sample-'))).toBe(true);
    expect(s.sessions.length).toBeGreaterThan(0);
    expect(s.sessions.every((x) => x.sample === true && x.id.startsWith('sample-seed-'))).toBe(true);
    // A current sample is not touched by the v3 cleanup (it only runs on older data).
    expect(migrateState(s)).toEqual(migrateState(migrateState(s)));
    expect(migrateState(s).lectures).toHaveLength(s.lectures.length);
  });

  it('real extension data drops the sample wholesale, keeping what the user made', () => {
    const s0 = sampleStateWithHistory(D);
    s0.modules.push({ id: 'm-own', name: 'My reading group', color: '#123456', priority: 2, playbackSpeed: 1, overhead: 0 });
    s0.notes = [{ id: 'n1', target: { kind: 'general' }, body: 'keep me', createdAt: D, updatedAt: D }];
    s0.availability.weekly = [1, 2, 3, 4, 5, 6, 7];
    // No real data yet: nothing changes.
    expect(dropSampleForRealData(s0, ext())).toBe(s0);
    expect(dropSampleForRealData(s0, null)).toBe(s0);
    const e = ext({ moodle: moodle([ANALYSIS]) });
    const s1 = dropSampleForRealData(s0, e);
    expect(s1.isSample).toBe(false);
    expect(hasSampleEntities(s1)).toBe(false);
    expect(s1.modules.map((m) => m.id)).toEqual(['m-own']);
    expect(s1.lectures).toEqual([]);
    expect(s1.sheets).toEqual([]);
    expect(s1.sessions).toEqual([]);
    expect(s1.notes).toEqual(s0.notes);
    expect(s1.availability.weekly).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // ...and the merge then discovers the real module.
    const s2 = mergeExtensionData(s1, e);
    expect(s2.modules.map((m) => m.name)).toEqual(['My reading group', 'Mathematical Analysis III']);
    // A real state is never touched.
    const real = emptyState(D);
    expect(dropSampleForRealData(real, e)).toBe(real);
    // A watch record or an Echo360 section alone also counts as real data.
    expect(dropSampleForRealData(s0, ext({ watch: watch(rec('X')) })).isSample).toBe(false);
    expect(withoutSample(real)).toBe(real);
  });
});

describe('modules from Moodle', () => {
  it('decides relevance by module code, Echo360 links and the user overrides', () => {
    expect(courseRelevance(ANALYSIS)).toEqual({ included: true, reason: 'module-code' });
    expect(courseRelevance(ALGEBRA)).toEqual({ included: true, reason: 'module-code' });
    expect(courseRelevance(course(1, 'Statistics', { shortname: 'ST202-12' }))).toEqual({ included: true, reason: 'module-code' });
    expect(courseRelevance(course(1, 'CS241 Operating Systems'))).toEqual({ included: true, reason: 'module-code' });
    expect(courseRelevance(ECHO_ONLY)).toEqual({ included: true, reason: 'echo360' });
    expect(courseRelevance(HUB)).toEqual({ included: false, reason: 'not-a-module' });
    expect(courseRelevance(course(1, 'Analysis 2026/27 notes', { shortname: 'x' }))).toEqual({ included: false, reason: 'not-a-module' });
    const prefs = { discovery: { excludedCourseIds: [101], includedCourseIds: [103] } };
    expect(courseRelevance(ANALYSIS, prefs)).toEqual({ included: false, reason: 'excluded' });
    expect(courseRelevance(HUB, prefs)).toEqual({ included: true, reason: 'included' });
  });

  it('cleans names and finds codes', () => {
    expect(cleanCourseName('MA258-15 Mathematical Analysis III (2026/27)')).toBe('Mathematical Analysis III');
    expect(cleanCourseName('MA2K4: Algebra II [2026-27]')).toBe('Algebra II');
    expect(cleanCourseName('ST202 - Stochastic Processes 2026/27')).toBe('Stochastic Processes');
    expect(cleanCourseName('Mathematical Methods (MA250)')).toBe('Mathematical Methods');
    expect(cleanCourseName('  Combinatorics   I  ')).toBe('Combinatorics I');
    expect(cleanCourseName('MA258-15', 'MA258')).toBe('MA258');
    expect(moduleCodeOf('MA258-15 Mathematical Analysis III')).toBe('MA258');
    expect(moduleCodeOf('Algebra (MA2K4)')).toBe('MA2K4');
    expect(moduleCodeOf('Maths Hub 2026')).toBeUndefined();
  });

  it('creates a module per relevant course: origin, code, clean name, colours, defaults, stable id', () => {
    const s0 = emptyState(D);
    s0.prefs!.playback.defaultSpeed = 1.75;
    const s = mergeExtensionData(s0, ext({ moodle: moodle([HUB, ALGEBRA, ANALYSIS, ECHO_ONLY]) }));
    expect(s.modules.map((m) => [m.id, m.name, m.code, m.moodleCourseId, m.origin])).toEqual([
      ['mc-101', 'Mathematical Analysis III', 'MA258', 101, 'moodle'],
      ['mc-102', 'Algebra II', 'MA2K4', 102, 'moodle'],
      ['mc-104', 'Year 2 Lecture Recordings', undefined, 104, 'moodle'],
    ]);
    expect(s.modules.map((m) => m.color)).toEqual(MODULE_COLORS.slice(0, 3));
    for (const m of s.modules) expect(m).toMatchObject({ priority: 2, playbackSpeed: 1.75, overhead: 0.35 });
    expect(s.lectures).toEqual([]);
    // Idempotent: a second merge changes nothing (same reference).
    expect(mergeExtensionData(s, ext({ moodle: moodle([HUB, ALGEBRA, ANALYSIS, ECHO_ONLY]) }))).toBe(s);
  });

  it('skips the next colour already taken and keeps ids unique', () => {
    const s0 = emptyState(D);
    s0.modules.push({ id: 'mc-101', name: 'Taken id', color: MODULE_COLORS[0], priority: 2, playbackSpeed: 2, overhead: 0.35 });
    const s = mergeExtensionData(s0, ext({ moodle: moodle([ANALYSIS]) }));
    const created = s.modules.find((m) => m.moodleCourseId === 101)!;
    expect(created.id).toBe('mc-101-2');
    expect(created.color).toBe(MODULE_COLORS[1]);
  });

  it('honours overrides: excluded courses never create (or feed) a module, included ones always do', () => {
    const s0 = emptyState(D);
    s0.prefs = withCourseDiscovery(withCourseDiscovery(s0.prefs!, 101, 'exclude'), 103, 'include');
    const s = mergeExtensionData(s0, ext({ moodle: moodle([ANALYSIS, HUB]) }));
    expect(s.modules.map((m) => m.moodleCourseId)).toEqual([103]);
    expect(s.modules[0].name).toBe('Maths Undergraduate Hub');
    expect(withCourseDiscovery(s0.prefs!, 101, 'auto').discovery).toEqual({ includedCourseIds: [103], excludedCourseIds: [] });
  });

  it('links an existing real module by code or name instead of creating one, and never a sample module', () => {
    const own = emptyState(D);
    own.modules.push({ id: 'm-mine', name: 'Analysis 3', code: 'MA258', color: '#111111', priority: 3, playbackSpeed: 2.5, overhead: 0.5 });
    const s = mergeExtensionData(own, ext({ moodle: moodle([ANALYSIS]) }));
    expect(s.modules).toHaveLength(1);
    expect(s.modules[0]).toMatchObject({ id: 'm-mine', moodleCourseId: 101, playbackSpeed: 2.5 });

    const demo = sampleState(D);
    demo.modules[0].code = 'MA258';
    const d = mergeExtensionData(demo, ext({ moodle: moodle([ANALYSIS]) }));
    expect(d.modules.filter((m) => m.origin === 'sample').every((m) => m.moodleCourseId === undefined)).toBe(true);
    expect(d.modules.find((m) => m.moodleCourseId === 101)).toMatchObject({ origin: 'moodle', id: 'mc-101' });
  });

  it('lists discovered and excluded courses for Settings', () => {
    const s0 = emptyState(D);
    s0.prefs = withCourseDiscovery(s0.prefs!, 102, 'exclude');
    const snap = moodle([HUB, ALGEBRA, ANALYSIS]);
    const s = mergeExtensionData(s0, ext({ moodle: snap }));
    const list = discoveredCourses(s, snap);
    expect(list.map((c) => [c.course.id, c.included, c.reason, c.moduleId, c.name, c.code])).toEqual([
      [101, true, 'module-code', 'mc-101', 'Mathematical Analysis III', 'MA258'],
      [102, false, 'excluded', undefined, 'Algebra II', 'MA2K4'],
      [103, false, 'not-a-module', undefined, 'Maths Undergraduate Hub', undefined],
    ]);
    expect(discoveredCourses(s, undefined)).toEqual([]);
  });

  it('removing a discovered module archives it and excludes its course, so it never comes back', () => {
    const e = ext({ moodle: moodle([ANALYSIS]) });
    const s1 = mergeExtensionData(emptyState(D), e);
    const s2 = withModuleRemoved(s1, 'mc-101');
    expect(s2.modules[0]).toMatchObject({ id: 'mc-101', archived: true });
    expect(s2.prefs?.discovery?.excludedCourseIds).toEqual([101]);
    expect(mergeExtensionData(s2, e)).toBe(s2);
    // A manual module is simply deleted.
    const own = { ...s1, modules: [...s1.modules, { id: 'm-x', name: 'X', color: '#000', priority: 2 as const, playbackSpeed: 1, overhead: 0 }] };
    expect(withModuleRemoved(own, 'm-x').modules.map((m) => m.id)).toEqual(['mc-101']);
    expect(withModuleRemoved(own, 'nope')).toBe(own);
  });
});

describe('modules from Echo360', () => {
  it('links a section to its Moodle course module via echoCourseMap (no name needed)', () => {
    const e = ext({
      moodle: moodle([ANALYSIS]),
      echoSections: sections(section('ABC-S1', 'Lecture capture 2026', [lesson(1, 'ABC-S1'), lesson(2, 'ABC-S1')])),
      echoCourseMap: { 'abc-s1': 101 },
    });
    const s = mergeExtensionData(emptyState(D), e);
    expect(s.modules).toHaveLength(1);
    expect(s.modules[0]).toMatchObject({ id: 'mc-101', echoSectionId: 'ABC-S1' });
    expect(lecturesOf(s, 'mc-101').map((l) => l.echoLessonId)).toEqual(['ABC-S1-L1', 'ABC-S1-L2']);
    expect(mergeExtensionData(s, e)).toBe(s);
  });

  it('puts a second section of the same course into the same module', () => {
    const e = ext({
      moodle: moodle([ANALYSIS]),
      echoSections: sections(section('S1', 'Lectures', [lesson(1, 'S1')]), section('S2', 'Support classes', [lesson(2, 'S2')])),
      echoCourseMap: { s1: 101, s2: 101 },
    });
    const s = mergeExtensionData(emptyState(D), e);
    expect(s.modules).toHaveLength(1);
    expect(s.modules[0].echoSectionId).toBe('S1');
    expect(lecturesOf(s, 'mc-101').map((l) => l.echoLessonId)).toEqual(['S1-L1', 'S2-L2']);
    expect(mergeExtensionData(s, e)).toBe(s);
  });

  it('otherwise links by name/code, else creates an echo360 module', () => {
    const e = ext({
      moodle: moodle([ANALYSIS]),
      echoSections: sections(section('S1', 'MA258 Mathematical Analysis III 2026/27', [lesson(1)]), section('S7', 'ST202-12 Stochastic Processes (2026/27)', [lesson(1, 'S7')])),
    });
    const s = mergeExtensionData(emptyState(D), e);
    expect(s.modules.map((m) => [m.id.startsWith('me-') ? 'me-*' : m.id, m.name, m.code, m.origin, m.echoSectionId])).toEqual([
      ['mc-101', 'Mathematical Analysis III', 'MA258', 'moodle', 'S1'],
      ['me-*', 'Stochastic Processes', 'ST202', 'echo360', 'S7'],
    ]);
    expect(mergeExtensionData(s, e)).toBe(s);
  });

  it("skips a section opened from an excluded course, and never creates a module for a past year's section", () => {
    const s0 = emptyState(D);
    s0.prefs = withCourseDiscovery(s0.prefs!, 101, 'exclude');
    const e = ext({
      moodle: moodle([ANALYSIS]),
      echoSections: sections(
        section('S1', 'MA258 Analysis', [lesson(1)]),
        section('OLD', 'MA131 Analysis I 2024/25', [lesson(1, 'OLD', { startISO: '2024-10-07T10:00:00.000' })]),
      ),
      echoCourseMap: { s1: 101 },
    });
    const s = mergeExtensionData(s0, e);
    expect(s.modules).toEqual([]);
    expect(s.lectures).toEqual([]);
  });
});

describe('a real recording never inherits fake progress', () => {
  /** A typed-in module with placeholder lectures, linked to section S1 by code. */
  function typedIn(over: (ls: Lecture[]) => void = () => {}): AppState {
    const s = emptyState(D);
    s.modules.push({ id: 'm-a', name: 'Analysis', code: 'MA258', color: '#111111', priority: 2, playbackSpeed: 2, overhead: 0.3 });
    for (let i = 1; i <= 4; i++) {
      s.lectures.push({ id: `m-a-l-${i}`, moduleId: 'm-a', index: i, title: `Lecture ${i}`, durationMin: 50, watchedFraction: 1, done: true, source: 'manual', positionSec: 2990, watchActiveMin: 0, actualMin: 40, durationVerified: true });
    }
    over(s.lectures);
    return s;
  }
  const e = (n = 4, w: EchoWatchRecord[] = []) => ext({ echoSections: sections(section('S1', 'MA258 Analysis', Array.from({ length: n }, (_, i) => lesson(i + 1)))), watch: watch(...w) });

  it('keeps only a genuine completion when a recording takes over a placeholder', () => {
    const s0 = typedIn((ls) => {
      // 1: ticked in the app (deliberate, stamped) -> kept
      Object.assign(ls[0], { doneAt: '2026-12-01T09:00:00.000Z', completion: { source: 'app', at: '2026-12-01T09:00:00.000Z' }, completionChangedAt: '2026-12-01T09:00:00.000Z' });
      // 2: done with no provenance at all -> cleared
      // 3: 0.1.0 tick migrated with a real time (no completionChangedAt) -> kept
      Object.assign(ls[2], { doneAt: '2026-11-20T09:00:00.000Z', completion: { source: 'app', at: '2026-11-20T09:00:00.000Z' } });
      // 4: imported and stamped -> kept; plus a part ticked by hand
      Object.assign(ls[3], { done: false, manualFraction: 0.5 });
    });
    const s = mergeExtensionData(s0, e());
    const ls = lecturesOf(s, 'm-a');
    expect(ls.map((l) => l.id)).toEqual(['m-a-l-1', 'm-a-l-2', 'm-a-l-3', 'm-a-l-4']);
    expect(ls.map((l) => l.done)).toEqual([true, false, true, false]);
    expect(ls[0].completion).toEqual({ source: 'app', at: '2026-12-01T09:00:00.000Z' });
    expect(ls[1].completion).toBeUndefined();
    expect(ls[1].completionChangedAt).toBeUndefined();
    expect(ls[1].doneAt).toBeUndefined();
    expect(ls[3].manualFraction).toBe(0.5);
    for (const l of ls) {
      expect(l).toMatchObject({ watchedFraction: 0, durationMin: 60, source: 'echo360', title: `Lecture ${l.index}` });
      expect(l.positionSec).toBeUndefined();
      expect(l.watchActiveMin).toBeUndefined();
      expect(l.actualMin).toBeUndefined();
      expect(l.durationVerified).toBeUndefined();
    }
    expect(mergeExtensionData(s, e())).toBe(s);
  });

  it('an epoch-dated completion is cleared on adoption only for old sample ids', () => {
    const at = { done: true, completion: { source: 'app' as const, at: EPOCH } };
    expect(isGenuineCompletion({ id: 'm1-l3', ...at })).toBe(false);
    expect(isGenuineCompletion({ id: 'x', sample: true, ...at })).toBe(false);
    // 0.1.0's "completed through lecture N" had no time: still a deliberate tick on the user's own lecture.
    expect(isGenuineCompletion({ id: 'm-a-l-3', ...at })).toBe(true);
    expect(isGenuineCompletion({ id: 'm-a-l-3', done: true })).toBe(false);
    expect(isGenuineCompletion({ id: 'm1-l3', done: true, completion: { source: 'import', at: '2026-12-01T00:00:00Z' }, completionChangedAt: '2026-12-01T00:00:00Z' })).toBe(true);
    // A legacy record stamps completionChangedAt on an already-done lecture without dating its completion: still fake.
    expect(isGenuineCompletion({ id: 'm1-l3', done: true, completion: { source: 'coverage', at: EPOCH } })).toBe(false);
    expect(isGenuineCompletion({ id: 'm1-l3', done: false, completion: { source: 'app', at: '2026-12-01T00:00:00Z' } })).toBe(false);
  });

  it('coverage, position and active time come only from the real watch record', () => {
    const s = mergeExtensionData(typedIn(), e(2, [rec('S1-L2', { durationSec: 3000, coveredSec: 120, positionSec: 3, activeSec: 0 })]));
    const [l1, l2] = lecturesOf(s, 'm-a');
    expect(l1).toMatchObject({ watchedFraction: 0, done: false, durationMin: 60 });
    // "Completed at 0:03 with zero active minutes" cannot happen: 4% watched, not done.
    expect(l2).toMatchObject({ watchedFraction: 0.04, positionSec: 3, durationMin: 50, durationVerified: true, done: false });
    expect(l2.watchActiveMin).toBeUndefined();
  });

  it('keeps time the user logged on a placeholder as actualMin', () => {
    const s0 = typedIn();
    s0.sessions.push({ id: 'ss-1', date: D, kind: 'lecture', refId: 'm-a-l-1', moduleId: 'm-a', minutes: 25, source: 'timer' });
    expect(lecturesOf(mergeExtensionData(s0, e(1)), 'm-a')[0].actualMin).toBe(25);
  });

  it('never adopts sample lectures or links sample modules', () => {
    const demo = sampleState(D);
    demo.modules[0].code = 'MA258';
    const s = mergeExtensionData(demo, e(3));
    const real = s.modules.find((m) => m.echoSectionId === 'S1')!;
    expect(real.origin).toBe('echo360');
    const ls = lecturesOf(s, real.id);
    expect(ls.map((l) => [l.done, l.watchedFraction, l.sample])).toEqual([[false, 0, undefined], [false, 0, undefined], [false, 0, undefined]]);
    expect(s.lectures.filter((l) => l.sample).every((l) => !l.echoLessonId)).toBe(true);
  });
});

describe('lecture titles', () => {
  it('recognises generic Echo360 titles', () => {
    for (const t of ['', 'Lecture', 'Lecture 5', 'MA270 - 2026-11-02', 'MA270 - 2026-11-02Nov 2', 'MA270 Mon 2 Nov 10:00', 'MA270-15 Lecture 2026-11-02T10:00:00Z', 'Monday, 2 November 2026', 'Nov 2 2026 10am', 'Analysis 3 - Wed 4 Nov']) {
      expect(isGenericLectureTitle(t, ['Analysis 3', 'MA270']), t).toBe(true);
    }
    for (const t of ['Compactness', 'Lecture 5: Compactness', 'Echo title 1', 'MA270 Uniform convergence', 'Revision session: groups']) {
      expect(isGenericLectureTitle(t, ['Analysis 3', 'MA270']), t).toBe(false);
    }
    expect(isGenericLectureTitle('Analysis 3 - 2026-11-02')).toBe(false); // without the module, "Analysis" is a word
    expect(isGenericLectureTitle(undefined)).toBe(true);
  });

  it('shows "Lecture N" for generic titles and strips glued dates and the module code', () => {
    const m = { name: 'Analysis 3', code: 'MA270' };
    expect(displayLectureTitle({ title: 'MA270 - 2026-11-02', index: 7 }, m)).toBe('Lecture 7');
    expect(displayLectureTitle({ title: 'Compactness - 2026-11-02', index: 7 }, m)).toBe('Compactness');
    expect(displayLectureTitle({ title: 'MA270: Uniform convergence Mon 2 Nov', index: 7 }, m)).toBe('Uniform convergence');
    expect(displayLectureTitle({ title: 'Lecture 12Groups', index: 12 })).toBe('Lecture 12 Groups');
  });

  it('a recording with a generic title is "Lecture {index}"; a real title is used', () => {
    const e = ext({ echoSections: sections(section('S1', 'MA258 Analysis', [lesson(1), lesson(2, 'S1', { title: 'Uniform convergence' }), lesson(3)])) });
    const s = mergeExtensionData(emptyState(D), e);
    const m = s.modules[0];
    expect(lecturesOf(s, m.id).map((l) => l.title)).toEqual(['Lecture 1', 'Uniform convergence', 'Lecture 3']);
    expect(lecturesOf(s, m.id)[0].recordedAt).toBe('2026-10-01T10:00:00.000');
    // An earlier lesson appears: generic titles follow the new order.
    const e2 = ext({ echoSections: sections(section('S1', 'MA258 Analysis', [lesson(1, 'S1', { startISO: '2026-09-30T10:00:00.000', lessonId: 'S1-L0' }), lesson(1), lesson(2, 'S1', { title: 'Uniform convergence' }), lesson(3)])) });
    expect(lecturesOf(mergeExtensionData(s, e2), m.id).map((l) => l.title)).toEqual(['Lecture 1', 'Lecture 2', 'Uniform convergence', 'Lecture 4']);
  });
});

describe('sheets and assignments', () => {
  const resource = (n: number, url = `https://moodle.warwick.ac.uk/mod/resource/view.php?id=${500 + n}`) => ({ id: `r${n}`, courseId: 101, kind: 'sheet' as const, title: `Problem Sheet ${n}`, url });
  const assign = (n: number, dueISO?: string) => ({ id: `a${n}`, courseId: 101, kind: 'assignment' as const, title: `MA258 Assignment ${n}`, url: `https://moodle.warwick.ac.uk/mod/assign/view.php?id=${600 + n}`, dueISO });

  it('a sheet resource and a same-number assignment become ONE sheet (resource link, assignment due date)', () => {
    const c = { ...ANALYSIS, items: [resource(1), assign(1, '2026-10-15T12:00:00Z'), resource(2), assign(3, '2026-11-05T12:00:00Z')] };
    const e = ext({ moodle: moodle([c], [{ id: 9, courseId: 101, name: 'MA258 Assignment 2', dueISO: '2026-10-29T12:00:00Z', url: 'https://moodle.warwick.ac.uk/mod/assign/view.php?id=602' }]) });
    const s = mergeExtensionData(emptyState(D), e);
    expect(s.sheets.map((x) => [x.title, x.url?.includes('/resource/') ? 'resource' : 'assign', x.dueDate])).toEqual([
      ['Problem Sheet 1', 'resource', '2026-10-15'],
      ['Problem Sheet 2', 'resource', undefined],
      ['MA258 Assignment 3', 'assign', '2026-11-05'],
    ]);
    expect(mergeExtensionData(s, e)).toBe(s);
  });

  it('a resource posted later takes over the sheet made from its assignment; ids and edits stay', () => {
    const e1 = ext({ moodle: moodle([{ ...ANALYSIS, items: [assign(4, '2026-11-12T12:00:00Z')] }]) });
    const s1 = mergeExtensionData(emptyState(D), e1);
    const id = s1.sheets[0].id;
    s1.sheets[0].progress = 0.5;
    s1.sheets[0].estMin = 99;
    const e2 = ext({ moodle: moodle([{ ...ANALYSIS, items: [resource(4), assign(4, '2026-11-12T12:00:00Z')] }]) });
    const s2 = mergeExtensionData(s1, e2);
    expect(s2.sheets).toHaveLength(1);
    expect(s2.sheets[0]).toMatchObject({ id, title: 'Problem Sheet 4', url: resource(4).url, dueDate: '2026-11-12', progress: 0.5, estMin: 99 });
    expect(mergeExtensionData(s2, e2)).toBe(s2);
  });

  it('an assignment never duplicates a same-number sheet, and a resource fills a typed-in placeholder', () => {
    const s0 = mergeExtensionData(emptyState(D), ext({ moodle: moodle([ANALYSIS]) }));
    s0.sheets.push({ id: 'sh-mine', moduleId: 'mc-101', title: 'Sheet 5', estMin: 200, progress: 0.25, done: false, source: 'manual' });
    s0.sheets.push({ id: 'sh-mine6', moduleId: 'mc-101', title: 'Sheet 6', estMin: 200, progress: 0, done: false, source: 'manual' });
    const e = ext({ moodle: moodle([{ ...ANALYSIS, items: [resource(5), assign(6, '2026-12-01T12:00:00Z')] }]) });
    const s = mergeExtensionData(s0, e);
    expect(s.sheets.map((x) => [x.id, x.title, x.url, x.dueDate, x.estMin])).toEqual([
      ['sh-mine', 'Sheet 5', resource(5).url, undefined, 200],
      ['sh-mine6', 'Sheet 6', undefined, '2026-12-01', 200],
    ]);
    expect(mergeExtensionData(s, e)).toBe(s);
  });
});

/* ------------------------------------------------------------------ */
/* v2 -> v3 migration of an existing, contaminated install              */
/* ------------------------------------------------------------------ */

/**
 * What a real 0.2.0 install looks like after the bug: booted with the OLD sample (ids m1..m5,
 * m<k>-l<i>, m<k>-s<j>, seed-<n>, no flags), edited once (isSample false), then real Echo360
 * recordings were linked to the sample's "Analysis 3" and took over its placeholder lectures,
 * inheriting their done flags, 100% coverage and durations.
 */
function contaminatedV2(): AppState {
  const s = JSON.parse(JSON.stringify(sampleStateWithHistory('2026-11-01')).replace(/"sample-/g, '"')) as AppState;
  for (const m of s.modules) delete m.origin;
  for (const l of s.lectures) delete l.sample;
  for (const x of s.sheets) delete x.sample;
  for (const x of s.sessions) delete x.sample;
  s.version = 2;
  s.isSample = false;
  s.updatedAt = '2026-12-10T09:00:00.000Z';
  const m1 = s.modules[0];
  Object.assign(m1, { code: 'MA270', echoSectionId: 'SEC-A', moodleCourseId: 77, playbackSpeed: 2.5 });
  const lec = (id: string) => s.lectures.find((l) => l.id === id)!;
  // Recordings that took over sample placeholders (done:true, watchedFraction 1 inherited).
  for (const i of [1, 2, 3, 4]) {
    Object.assign(lec(`m1-l${i}`), { echoLessonId: `LES-${i}`, source: 'echo360', url: `https://echo360.org.uk/lesson/LES-${i}/classroom`, recordedAt: `2026-10-0${i}T10:00:00.000`, title: `MA270 - 2026-10-0${i}` });
  }
  // l1: the bug in the screenshot: "complete" at 0:03 with zero active minutes, stamped by a legacy record.
  Object.assign(lec('m1-l1'), { positionSec: 3, completionChangedAt: '2026-12-05T10:00:00.000Z' });
  // l2: v1 -> v2 gave the sample's done an epoch-dated completion.
  Object.assign(lec('m1-l2'), { completion: { source: 'app', at: EPOCH }, durationVerified: true, durationMin: 47, watchActiveMin: 12, actualMin: 12 });
  // l3: the user really ticked it in the app afterwards.
  Object.assign(lec('m1-l3'), { done: true, doneAt: '2026-12-06T18:00:00.000Z', completion: { source: 'app', at: '2026-12-06T18:00:00.000Z' }, completionChangedAt: '2026-12-06T18:00:00.000Z' });
  // l4: the user unticked the false completion.
  Object.assign(lec('m1-l4'), { done: false, watchedFraction: 1, completionChangedAt: '2026-12-07T08:00:00.000Z' });
  // l14 (no recording): the user logged focus time on it; l15 has a note; l16 a bookmark.
  s.sessions.push({ id: 'ss-real', date: '2026-12-08', kind: 'lecture', refId: 'm1-l14', moduleId: 'm1', minutes: 30, source: 'timer' });
  s.sessions.push({ id: 'ext:LES-1:2026-12-09', date: '2026-12-09', kind: 'lecture', refId: 'm1-l1', moduleId: 'm1', minutes: 1, source: 'extension' });
  s.notes = [{ id: 'n1', target: { kind: 'lecture', id: 'm1-l15' }, body: 'Heine–Borel', createdAt: D, updatedAt: D }];
  s.bookmarks = [{ id: 'b1', lectureId: 'm1-l16', sec: 120, createdAt: D }];
  // A real recording that got its own lecture, with a generic Echo360 title.
  s.lectures.push({ id: 'm1-echo-abc', moduleId: 'm1', index: 31, title: 'MA270 - 2026-11-02', durationMin: 55, watchedFraction: 0.3, done: false, source: 'echo360', echoLessonId: 'LES-31' });
  // A 0.1.0 "completed through" tick on a lecture the user added themselves (no time).
  s.lectures.push({ id: 'm1-l-own1', moduleId: 'm1', index: 32, title: 'Extra', durationMin: 50, watchedFraction: 1, done: true, source: 'manual', completion: { source: 'app', at: EPOCH } });
  // Sheets: a sample sheet the user worked on (questions), an imported Moodle sheet, a sheet with an epoch doneAt.
  s.sheets.find((x) => x.id === 'm1-s2')!.questions = [{ id: 'q1', label: '1', status: 'solved', activeSec: 600 }];
  s.sheets.push({ id: 'm1-moodle-xyz', moduleId: 'm1', title: 'Problem Sheet 1', estMin: 150, progress: 0, done: false, source: 'moodle', url: 'https://m/1' });
  s.sheets.push({ id: 'sh-old', moduleId: 'm1', title: 'Old', estMin: 60, progress: 1, done: true, doneAt: EPOCH, source: 'manual' });
  s.queue = { date: '2026-12-10', order: ['lecture:m2-l20'], skipped: [] };
  return s;
}

describe('v2 -> v3 migration of a contaminated install', () => {
  it('keeps only genuine progress', () => {
    const before = contaminatedV2();
    const out = migrateState(JSON.parse(JSON.stringify(before)));
    expect(out.version).toBe(SCHEMA_VERSION);
    expect(out.isSample).toBe(false);
    expect(out.updatedAt).toBe(before.updatedAt);

    // Modules: only Analysis 3 stays (linked); its name and tuned speed are kept. m2..m5 owned nothing real.
    expect(out.modules.map((m) => [m.id, m.name, m.origin, m.playbackSpeed])).toEqual([['m1', 'Analysis 3', 'manual', 2.5]]);

    const l = (id: string) => out.lectures.find((x) => x.id === id);
    // Recordings keep their ids, lose every inherited number.
    for (const i of [1, 2, 3, 4]) {
      expect(l(`m1-l${i}`)).toMatchObject({ echoLessonId: `LES-${i}`, source: 'echo360', watchedFraction: 0, title: `Lecture ${i}` });
      expect(l(`m1-l${i}`)!.positionSec).toBeUndefined();
      expect(l(`m1-l${i}`)!.sample).toBeUndefined();
    }
    expect(l('m1-l1')).toMatchObject({ done: false, durationMin: 50 });
    expect(l('m1-l1')!.completionChangedAt).toBeUndefined();
    expect(l('m1-l2')).toMatchObject({ done: false, durationMin: 47, durationVerified: true });
    expect(l('m1-l2')!.completion).toBeUndefined();
    expect(l('m1-l2')!.watchActiveMin).toBeUndefined();
    expect(l('m1-l2')!.actualMin).toBeUndefined();
    expect(l('m1-l3')).toMatchObject({ done: true, completion: { source: 'app', at: '2026-12-06T18:00:00.000Z' }, completionChangedAt: '2026-12-06T18:00:00.000Z' });
    expect(l('m1-l4')).toMatchObject({ done: false, completionChangedAt: '2026-12-07T08:00:00.000Z' }); // the deliberate untick stays
    // Placeholders: only the ones the user touched stay, as plain manual lectures.
    expect(l('m1-l14')).toMatchObject({ source: 'manual', done: false, watchedFraction: 0, actualMin: 30 });
    expect(l('m1-l15')).toMatchObject({ done: false });
    expect(l('m1-l16')).toBeDefined();
    expect(l('m1-l5')).toBeUndefined();
    expect(out.lectures.some((x) => x.moduleId === 'm2')).toBe(false);
    // Real lectures: generic title fixed, coverage kept; a 0.1.0 tick on the user's own lecture kept.
    expect(l('m1-echo-abc')).toMatchObject({ title: 'Lecture 31', watchedFraction: 0.3 });
    expect(l('m1-l-own1')).toMatchObject({ done: true, completion: { source: 'app', at: EPOCH } });
    expect(out.lectures.every((x) => !x.done || isGenuineCompletion(x))).toBe(true);

    // Sheets: the worked-on sample sheet, the Moodle sheet and the user's own sheet stay.
    expect(out.sheets.map((x) => x.id).sort()).toEqual(['m1-moodle-xyz', 'm1-s2', 'sh-old']);
    expect(out.sheets.find((x) => x.id === 'sh-old')).toMatchObject({ done: false, progress: 0 });
    expect(out.sheets.find((x) => x.id === 'sh-old')!.doneAt).toBeUndefined();

    // Sessions: the fake history is gone; real focus time and tracker time stay.
    expect(out.sessions.map((x) => x.id).sort()).toEqual(['ext:LES-1:2026-12-09', 'ss-real']);
    expect(out.notes).toEqual(before.notes);
    expect(out.bookmarks).toEqual(before.bookmarks);
    expect(out.queue).toBeUndefined();
  });

  it('running it twice changes nothing', () => {
    const once = migrateState(contaminatedV2());
    expect(migrateState(JSON.parse(JSON.stringify(once)))).toEqual(once);
    expect(purgeLegacySample(once)).toEqual(once);
    expect(migrateState(contaminatedV2())).toEqual(once);
  });

  it('the next merge re-adds genuine coverage, position and completion from the watch records', () => {
    const out = migrateState(contaminatedV2());
    const e = ext({
      watch: watch(
        rec('LES-1', { durationSec: 3000, coveredSec: 120, positionSec: 3, activeSec: 50 }),
        rec('LES-2', { durationSec: 2820, coveredSec: 2700, positionSec: 2800, activeSec: 1500, events: [{ id: 'e1', type: 'complete', source: 'coverage', at: '2026-12-09T10:00:00.000Z' }] }),
      ),
    });
    const s = mergeExtensionData(out, e);
    const l = (id: string) => s.lectures.find((x) => x.id === id)!;
    expect(l('m1-l1')).toMatchObject({ done: false, watchedFraction: 0.04, positionSec: 3, durationMin: 50 });
    expect(l('m1-l2')).toMatchObject({ done: true, completion: { source: 'coverage' }, positionSec: 2800, durationMin: 47 });
    expect(l('m1-l2').watchedFraction).toBeCloseTo(0.957, 2);
  });

  it('applies the epoch rule to old sample ids even when nothing else looks like the sample', () => {
    const s = {
      ...emptyState(D),
      version: 2,
      modules: [{ id: 'm1', name: 'Renamed', color: '#000', priority: 2 as const, playbackSpeed: 2, overhead: 0 }],
      lectures: [
        { id: 'm1-l1', moduleId: 'm1', index: 1, title: 'Lecture 1', durationMin: 50, watchedFraction: 1, done: true, source: 'manual' as const, completion: { source: 'app' as const, at: EPOCH } },
        { id: 'm1-l2', moduleId: 'm1', index: 2, title: 'Lecture 2', durationMin: 50, watchedFraction: 0, done: true, source: 'manual' as const },
        { id: 'm1-l3', moduleId: 'm1', index: 3, title: 'Lecture 3', durationMin: 50, watchedFraction: 0, done: true, source: 'manual' as const, doneAt: '2026-11-01T10:00:00Z', completion: { source: 'app' as const, at: '2026-11-01T10:00:00Z' } },
      ],
    } as AppState;
    const out = migrateState(s);
    // Not treated as sample data (no sample history, flag or name): every lecture and the module stay...
    expect(out.lectures.map((l) => l.id)).toEqual(['m1-l1', 'm1-l2', 'm1-l3']);
    expect(out.modules.map((m) => m.id)).toEqual(['m1']);
    // ...but completions with no real time and no provenance are not genuine.
    expect(out.lectures.map((l) => l.done)).toEqual([false, false, true]);
  });

  it('a v1 state that grew from the sample is cleaned in the same pass as v1 -> v2', () => {
    const v1 = contaminatedV2() as unknown as Record<string, unknown>;
    v1.version = 1;
    const out = migrateState(v1);
    expect(out.modules.map((m) => m.id)).toEqual(['m1']);
    expect(out.lectures.find((x) => x.id === 'm1-l1')!.done).toBe(false);
    expect(out.sessions.some((x) => x.id.startsWith('seed-'))).toBe(false);
  });

  it('a pristine old sample install becomes an empty real state', () => {
    const s = JSON.parse(JSON.stringify(sampleStateWithHistory('2026-11-01')).replace(/"sample-/g, '"')) as AppState;
    for (const m of s.modules) delete m.origin;
    for (const l of s.lectures) delete l.sample;
    for (const x of s.sheets) delete x.sample;
    for (const x of s.sessions) delete x.sample;
    s.version = 2;
    const out = migrateState(s);
    expect(out).toMatchObject({ modules: [], lectures: [], sheets: [], sessions: [], isSample: false });
  });
});
