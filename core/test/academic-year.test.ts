import { describe, expect, it } from 'vitest';
import { academicYearLabel, academicYearOf, courseAcademicYear, courseYearScope, yearTagsIn } from '../src/academic-year';

const NOW = '2026-12-20T12:00:00Z';
const s = (iso: string) => Math.floor(Date.parse(iso) / 1000);

describe('academic years', () => {
  it('runs August to July', () => {
    expect(academicYearOf('2026-12-20T00:00:00Z')).toBe(2026);
    expect(academicYearOf('2027-07-31T23:00:00Z')).toBe(2026);
    expect(academicYearOf('2026-08-01T00:00:00Z')).toBe(2026);
    expect(academicYearOf('2026-07-31T00:00:00Z')).toBe(2025);
    expect(academicYearLabel(2026)).toBe('2026/27');
    expect(academicYearLabel(2099)).toBe('2099/00');
  });

  it('reads year tags in common forms, and ignores look-alikes', () => {
    expect(yearTagsIn('MA270-15 Analysis 3 (2026/27)')).toEqual([2026]);
    expect(yearTagsIn('MA141 Analysis 1 2025-26')).toEqual([2025]);
    expect(yearTagsIn('Geometry 2026/2027')).toEqual([2026]);
    expect(yearTagsIn('Combinatorics (25/26)')).toEqual([2025]);
    expect(yearTagsIn('MA2K4_2026_27')).toEqual([2026]);
    expect(yearTagsIn('Analysis 3')).toEqual([]);
    expect(yearTagsIn('Lecture 12/13 notes')).toEqual([]); // not a consecutive bracketed two-digit pair
    expect(yearTagsIn('2026/28 pilot')).toEqual([]);
    expect(yearTagsIn('MA270-15')).toEqual([]);
  });

  it('prefers tags, then the start date, then the end date', () => {
    expect(courseAcademicYear({ fullname: 'Analysis 3 (2026/27)', startdate: s('2019-09-01T00:00:00Z') })).toEqual({ year: 2026, source: 'tag' });
    expect(courseAcademicYear({ fullname: 'Analysis 3', startdate: s('2026-09-28T00:00:00Z') })).toEqual({ year: 2026, source: 'startdate' });
    // Opened in mid July for the coming year
    expect(courseAcademicYear({ fullname: 'Analysis 3', startdate: s('2026-07-15T00:00:00Z') })).toEqual({ year: 2026, source: 'startdate' });
    expect(courseAcademicYear({ fullname: 'Analysis 2', startdate: s('2025-09-29T00:00:00Z') })).toEqual({ year: 2025, source: 'startdate' });
    expect(courseAcademicYear({ fullname: 'Old', enddate: s('2026-06-30T00:00:00Z') })).toEqual({ year: 2025, source: 'enddate' });
    expect(courseAcademicYear({ fullname: 'Hub' })).toEqual({ source: 'unknown' });
  });

  it('scopes courses against now', () => {
    expect(courseYearScope({ fullname: 'MA270 Analysis 3 (2026/27)' }, NOW).scope).toBe('current');
    expect(courseYearScope({ fullname: 'MA141 Analysis 1 (2025/26)' }, NOW).scope).toBe('past');
    expect(courseYearScope({ fullname: 'MA3XX (2027/28)' }, NOW).scope).toBe('future');
    expect(courseYearScope({ fullname: 'Maths hub' }, NOW).scope).toBe('unknown');
    expect(courseYearScope({ fullname: 'Analysis 2', startdate: s('2025-09-29T00:00:00Z') }, NOW)).toEqual({ scope: 'past', year: 2025, source: 'startdate' });
    // Last year's course still "in progress" because its end date is blank, Moodle's default (+1 year) or far away: past.
    expect(courseYearScope({ fullname: 'Analysis 2', startdate: s('2025-09-29T00:00:00Z'), enddate: 0 }, NOW).scope).toBe('past');
    expect(courseYearScope({ fullname: 'Analysis 2', startdate: s('2025-09-29T00:00:00Z'), enddate: s('2026-09-29T00:00:00Z') }, NOW).scope).toBe('past');
    expect(courseYearScope({ fullname: 'Analysis 2', startdate: s('2025-09-29T00:00:00Z'), enddate: s('2027-06-30T00:00:00Z') }, NOW).scope).toBe('past');
    expect(courseYearScope({ fullname: 'Analysis 2', startdate: s('2025-09-29T00:00:00Z'), enddate: s('2035-01-01T00:00:00Z') }, NOW).scope).toBe('past');
    // Opened early in the summer before this year and running into it: current. Opened in July: current by the start date alone.
    expect(courseYearScope({ fullname: 'Year-long', startdate: s('2026-05-18T00:00:00Z'), enddate: s('2027-06-30T00:00:00Z') }, NOW).scope).toBe('current');
    expect(courseYearScope({ fullname: 'Early', startdate: s('2026-07-06T00:00:00Z') }, NOW)).toEqual({ scope: 'current', year: 2026, source: 'startdate' });
    expect(courseYearScope({ fullname: 'Spring', startdate: s('2026-03-02T00:00:00Z'), enddate: s('2027-06-30T00:00:00Z') }, NOW).scope).toBe('past');
  });
});

import { echoSectionYear, isPastEchoSection } from '../src/academic-year';

describe('Echo360 section years', () => {
  it('takes the year from the name, else the latest recording', () => {
    expect(echoSectionYear({ name: 'MA243 - MA243 (2026/27) MA243 Geometry' })).toBe(2026);
    expect(echoSectionYear({ name: 'MA141 (2025/26)', lessons: [{ startISO: '2026-10-01T10:00:00.000' }] })).toBe(2025);
    expect(echoSectionYear({ name: 'Geometry', lessons: [{ startISO: '2025-10-01T10:00:00.000' }, { startISO: '2026-01-12T10:00:00.000' }] })).toBe(2025);
    expect(echoSectionYear({ name: 'Geometry', lessons: [{ startISO: '2026-10-01T10:00:00.000' }] })).toBe(2026);
    expect(echoSectionYear({ name: 'Geometry', lessons: [] })).toBeUndefined();
    expect(echoSectionYear(undefined)).toBeUndefined();
  });
  it('calls a section past only on evidence', () => {
    expect(isPastEchoSection({ name: 'MA141 (2025/26)' }, NOW)).toBe(true);
    expect(isPastEchoSection({ name: 'MA243 (2026/27)' }, NOW)).toBe(false);
    expect(isPastEchoSection({ name: 'Geometry' }, NOW)).toBe(false);
  });
});

import { emptyState } from '../src/migrate';
import { courseRelevance, discoveredCourses, mergeExtensionData } from '../src/sync';
import type { AppState, ExtensionData, MoodleCourseSnapshot } from '../src/types';

const course = (id: number, fullname: string, extra: Partial<MoodleCourseSnapshot> = {}): MoodleCourseSnapshot => ({
  id, fullname, shortname: fullname.split(' ')[0], url: `https://moodle.warwick.ac.uk/course/view.php?id=${id}`, echoLinks: [], items: [], ...extra,
});

describe('only the current academic year becomes modules', () => {
  const ext = (courses: MoodleCourseSnapshot[]): ExtensionData => ({
    echoSections: {}, watch: {}, moodle: { host: 'moodle.warwick.ac.uk', scrapedAt: NOW, courses, events: [] },
  });

  it('classifies other-year courses, unless the user included them', () => {
    const past = course(141, 'MA141 Analysis 1 (2025/26)');
    expect(courseRelevance(past, null, NOW)).toEqual({ included: false, reason: 'other-year', year: 2025 });
    expect(courseRelevance(past, null)).toEqual({ included: true, reason: 'module-code' }); // no reference date: no year rule
    expect(courseRelevance(past, { discovery: { includedCourseIds: [141] } }, NOW).reason).toBe('included');
  });

  it('creates modules for this year only and lists the rest with their year', () => {
    const out = mergeExtensionData(emptyState(), ext([course(270, 'MA270 Analysis 3 (2026/27)'), course(141, 'MA141 Analysis 1 (2025/26)', { unfetched: 'other-year' })]));
    expect(out.modules.map((m) => m.moodleCourseId)).toEqual([270]);
    const list = discoveredCourses(out, ext([course(270, 'MA270 Analysis 3 (2026/27)'), course(141, 'MA141 Analysis 1 (2025/26)')]).moodle);
    expect(list.find((c) => c.course.id === 141)).toMatchObject({ included: false, reason: 'other-year', year: 2025 });
  });

  it('archives an old module discovery made earlier, keeping its history, and restores it if included again', () => {
    const base: AppState = {
      ...emptyState(),
      modules: [{ id: 'mc-141', name: 'Analysis 1', code: 'MA141', color: '#7C8CF8', priority: 2, playbackSpeed: 2, overhead: 0.35, moodleCourseId: 141, origin: 'moodle' }],
      lectures: [{ id: 'l1', moduleId: 'mc-141', index: 1, title: 'Lecture 1', durationMin: 50, watchedFraction: 0.4, done: true, completion: { source: 'app', at: '2026-03-01T10:00:00Z' }, completionChangedAt: '2026-03-01T10:00:00Z', source: 'echo360' }],
    } as AppState;
    const archived = mergeExtensionData(base, ext([course(141, 'MA141 Analysis 1 (2025/26)', { unfetched: 'other-year' })]));
    expect(archived.modules[0]).toMatchObject({ archived: true, autoArchived: 'other-year' });
    expect(archived.lectures).toEqual(base.lectures);
    const included = mergeExtensionData({ ...archived, prefs: { ...archived.prefs, discovery: { includedCourseIds: [141] } } as AppState['prefs'] }, ext([course(141, 'MA141 Analysis 1 (2025/26)')]));
    expect(included.modules[0].archived).toBe(false);
    expect(included.modules[0].autoArchived).toBeUndefined();
  });

  it('never archives a module you created yourself', () => {
    const base: AppState = {
      ...emptyState(),
      modules: [{ id: 'my', name: 'Analysis 1', color: '#7C8CF8', priority: 2, playbackSpeed: 2, overhead: 0.35, moodleCourseId: 141, origin: 'manual' }],
    } as AppState;
    const out = mergeExtensionData(base, ext([course(141, 'MA141 Analysis 1 (2025/26)')]));
    expect(out.modules[0].archived).toBeUndefined();
  });
});

import { migrateState as migrateFs } from '../src/migrate';
describe('lectures open full screen by default', () => {
  it('switches it on once for existing data, then keeps the user choice', () => {
    const base = emptyState();
    const old = { ...base, prefs: { ...base.prefs!, desktop: { ...base.prefs!.desktop, studyFullscreen: false } } } as AppState;
    delete (old.prefs as { fullscreenDefaultApplied?: boolean }).fullscreenDefaultApplied;
    const once = migrateFs(old);
    expect(once.prefs!.desktop.studyFullscreen).toBe(true);
    expect(once.prefs!.fullscreenDefaultApplied).toBe(true);
    const off = { ...once, prefs: { ...once.prefs!, desktop: { ...once.prefs!.desktop, studyFullscreen: false } } };
    expect(migrateFs(JSON.parse(JSON.stringify(off))).prefs!.desktop.studyFullscreen).toBe(false);
  });
});
