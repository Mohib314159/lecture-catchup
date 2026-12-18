import { describe, expect, it } from 'vitest';
import { mergeExtensionData } from '../src/sync';
import { sampleState } from '../src/sample';
import type {
  AppState,
  EchoLessonSnapshot,
  EchoSectionSnapshot,
  EchoWatchRecord,
  ExtensionData,
  MoodleSnapshot,
} from '../src/types';

const TODAY = '2026-12-18';

function lesson(n: number, over: Partial<EchoLessonSnapshot> = {}): EchoLessonSnapshot {
  const d = String(n).padStart(2, '0');
  return {
    lessonId: `L${n}`,
    sectionId: 'S1',
    title: `Echo title ${n}`,
    startISO: `2026-10-${d}T10:00:00.000`,
    endISO: `2026-10-${d}T11:00:00.000`,
    scheduledMin: 60,
    future: false,
    url: `https://echo360.org.uk/lesson/L${n}/classroom`,
    ...over,
  };
}

function section(name: string, lessons: EchoLessonSnapshot[], sectionId = 'S1'): EchoSectionSnapshot {
  return { sectionId, host: 'echo360.org.uk', name, url: 'https://x', lessons, scrapedAt: '2026-12-18T00:00:00Z' };
}

function ext(sections: EchoSectionSnapshot[] = [], watch: EchoWatchRecord[] = [], moodle?: MoodleSnapshot): ExtensionData {
  return {
    echoSections: Object.fromEntries(sections.map((s) => [s.sectionId, s])),
    watch: Object.fromEntries(watch.map((w) => [w.lessonId, w])),
    moodle,
  };
}

function rec(lessonId: string, over: Partial<EchoWatchRecord> = {}): EchoWatchRecord {
  return {
    lessonId,
    url: 'u',
    coveredSec: 0,
    maxPositionSec: 0,
    activeSec: 0,
    intervals: [],
    lastSpeed: 1,
    completed: false,
    activeByDate: {},
    firstSeenAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z',
    ...over,
  };
}

function base(): AppState {
  const s = sampleState(TODAY);
  s.modules[0].code = 'MA270'; // Analysis 3
  return s;
}

const lecs = (s: AppState, id: string) => s.lectures.filter((l) => l.moduleId === id).sort((a, b) => a.index - b.index);

describe('echo linking', () => {
  it('auto-links by code and by normalized name (roman numerals, years)', () => {
    let s = mergeExtensionData(base(), ext([section('MA270 Something 2026/27', [])]));
    expect(s.modules[0].echoSectionId).toBe('S1');
    s = mergeExtensionData(base(), ext([section('Algebra III (2026/27)', [])]));
    expect(s.modules[1].echoSectionId).toBe('S1');
    expect(s.modules[0].echoSectionId).toBeUndefined();
    s = mergeExtensionData(base(), ext([section('MA270 Analysis 3 2026/27', [])]));
    expect(s.modules[0].echoSectionId).toBe('S1');
  });
  it('does not link ambiguous or unknown sections', () => {
    const s0 = base();
    s0.modules[1].name = 'Analysis 3';
    const s = mergeExtensionData(s0, ext([section('Analysis III', [])]));
    expect(s.modules.every((m) => !m.echoSectionId)).toBe(true);
    const s2 = mergeExtensionData(base(), ext([section('Quantum Hats', [lesson(1)])]));
    expect(s2.lectures.length).toBe(base().lectures.length);
  });
  it('respects an existing explicit link', () => {
    const s0 = base();
    s0.modules[4].echoSectionId = 'S1';
    const s = mergeExtensionData(s0, ext([section('Analysis 3', [lesson(1)])]));
    expect(s.modules[4].echoSectionId).toBe('S1');
    expect(s.modules[0].echoSectionId).toBeUndefined();
    expect(s.lectures.some((l) => l.echoLessonId === 'L1' && l.moduleId === 'm5')).toBe(true);
  });
});

describe('echo lectures', () => {
  it('adopts manual lectures in order, preserving done flags, and ignores future lessons', () => {
    const s0 = base();
    const before = lecs(s0, 'm1');
    const lessons = [lesson(3), lesson(1), lesson(2), lesson(9, { future: true })];
    const s = mergeExtensionData(s0, ext([section('Analysis III', lessons)]));
    const after = lecs(s, 'm1');
    expect(after.length).toBe(before.length);
    expect(after.slice(0, 3).map((l) => l.echoLessonId)).toEqual(['L1', 'L2', 'L3']);
    expect(after.slice(0, 3).map((l) => l.id)).toEqual(before.slice(0, 3).map((l) => l.id));
    expect(after[0]).toMatchObject({ source: 'echo360', url: lesson(1).url, recordedAt: lesson(1).startISO, title: 'Echo title 1', done: true });
    expect(after[3].echoLessonId).toBeUndefined();
    expect(after.some((l) => l.echoLessonId === 'L9')).toBe(false);
  });
  it('keeps custom titles, replaces only generic ones', () => {
    const s0 = base();
    s0.lectures.find((l) => l.id === 'm1-l2')!.title = 'Compactness';
    const s = mergeExtensionData(s0, ext([section('Analysis 3', [lesson(1), lesson(2)])]));
    expect(s.lectures.find((l) => l.id === 'm1-l2')!.title).toBe('Compactness');
    expect(s.lectures.find((l) => l.id === 'm1-l1')!.title).toBe('Echo title 1');
  });
  it('appends extra lessons with next indices and scheduled duration', () => {
    const s0 = base();
    s0.lectures = s0.lectures.filter((l) => l.moduleId !== 'm1');
    const s = mergeExtensionData(s0, ext([section('Analysis 3', [lesson(2), lesson(1, { scheduledMin: undefined })])]));
    const l = lecs(s, 'm1');
    expect(l.map((x) => x.index)).toEqual([1, 2]);
    expect(l[0]).toMatchObject({ echoLessonId: 'L1', durationMin: 50, watchedFraction: 0, done: false, source: 'echo360' });
    expect(l[1]).toMatchObject({ echoLessonId: 'L2', durationMin: 60 });
    expect(new Set(s.lectures.map((x) => x.id)).size).toBe(s.lectures.length);
  });
  it('renumbers echo lectures chronologically when an earlier lesson appears later', () => {
    const s0 = base();
    s0.lectures = s0.lectures.filter((l) => l.moduleId !== 'm1');
    const s1 = mergeExtensionData(s0, ext([section('Analysis 3', [lesson(5), lesson(6)])]));
    const s2 = mergeExtensionData(s1, ext([section('Analysis 3', [lesson(5), lesson(6), lesson(2)])]));
    expect(lecs(s2, 'm1').map((l) => l.echoLessonId)).toEqual(['L2', 'L5', 'L6']);
    expect(lecs(s2, 'm1').map((l) => l.index)).toEqual([1, 2, 3]);
  });
});

describe('watch records', () => {
  const sec = section('Analysis 3', [lesson(1), lesson(2)]);
  it('updates duration, fraction, done, actualMin', () => {
    const s = mergeExtensionData(
      base(),
      ext([section('Analysis 3', Array.from({ length: 16 }, (_, i) => lesson(i + 1))) ], [rec('L16', { durationSec: 3330, coveredSec: 1665, activeSec: 1000, completed: false })]),
    );
    const l = s.lectures.find((x) => x.echoLessonId === 'L16')!;
    expect(l.durationMin).toBe(56);
    expect(l.watchedFraction).toBeCloseTo(0.5);
    expect(l.actualMin).toBe(16.7);
  });
  it('completed marks done, never un-dones, actualMin is max', () => {
    const s0 = base();
    s0.lectures.find((l) => l.id === 'm1-l1')!.actualMin = 99;
    let s = mergeExtensionData(s0, ext([sec], [rec('L1', { durationSec: 3000, coveredSec: 1000, activeSec: 600 })]));
    expect(s.lectures.find((x) => x.echoLessonId === 'L1')!.done).toBe(true); // user-ticked
    expect(s.lectures.find((x) => x.echoLessonId === 'L1')!.actualMin).toBe(99);
    s = mergeExtensionData(s, ext([sec], [rec('L14', {})]));
    const s2 = mergeExtensionData(base(), ext([section('Analysis 3', [lesson(1), lesson(2), lesson(14)])], [rec('L14', { durationSec: 3000, coveredSec: 2900, completed: true })]));
    expect(s2.lectures.find((x) => x.echoLessonId === 'L14')!.done).toBe(true);
  });
  it('creates one extension session per lesson/date, skips <1 min, upserts', () => {
    const w = rec('L2', { durationSec: 3000, coveredSec: 100, activeSec: 1800, activeByDate: { '2026-12-16': 1200, '2026-12-17': 20, '2026-12-18': 610 } });
    let s = mergeExtensionData(base(), ext([sec], [w]));
    const ex = s.sessions.filter((x) => x.source === 'extension');
    expect(ex.map((x) => [x.id, x.minutes])).toEqual([['ext:L2:2026-12-16', 20], ['ext:L2:2026-12-18', 10]]);
    expect(ex[0]).toMatchObject({ kind: 'lecture', moduleId: 'm1', date: '2026-12-16' });
    const w2 = { ...w, activeByDate: { ...w.activeByDate, '2026-12-18': 1200 } };
    s = mergeExtensionData(s, ext([sec], [w2]));
    const ex2 = s.sessions.filter((x) => x.source === 'extension');
    expect(ex2.length).toBe(2);
    expect(ex2[1].minutes).toBe(20);
  });
});

const MOODLE: MoodleSnapshot = {
  host: 'moodle.warwick.ac.uk',
  scrapedAt: '2026-12-18T00:00:00Z',
  courses: [
    {
      id: 77,
      fullname: 'MA270 Analysis III 2026/27',
      shortname: 'MA270-26',
      url: 'https://m/c/77',
      echoLinks: [],
      items: [
        { id: '1', courseId: 77, kind: 'sheet', title: 'Problem Sheet 1', url: 'https://m/1' },
        { id: '2', courseId: 77, kind: 'sheet', title: 'Problem Sheet 5', url: 'https://m/5', dueISO: '2027-01-10T12:00:00' },
        { id: '3', courseId: 77, kind: 'assignment', title: 'Assignment 2', url: 'https://m/a2' },
        { id: '4', courseId: 77, kind: 'quiz', title: 'Quiz 1', url: 'https://m/q1' },
        { id: '5', courseId: 77, kind: 'resource', title: 'Notes', url: 'https://m/n' },
      ],
    },
    { id: 78, fullname: 'Underwater Basketry', shortname: 'UB1', url: 'x', echoLinks: [], items: [{ id: '9', courseId: 78, kind: 'sheet', title: 'Sheet 1', url: 'https://m/u1' }] },
  ],
  events: [{ id: 1, courseId: 77, name: 'Problem Sheet 1', dueISO: '2026-12-30T09:00:00', url: 'https://m/1' }],
};

describe('moodle', () => {
  it('links by code/name and imports sheets with afterLecture and due dates', () => {
    const s0 = base();
    const s = mergeExtensionData(s0, ext([], [], MOODLE));
    expect(s.modules[0].moodleCourseId).toBe(77);
    const added = s.sheets.filter((x) => x.source === 'moodle');
    expect(added.map((x) => x.title).sort()).toEqual(['Assignment 2', 'Problem Sheet 1', 'Problem Sheet 5']);
    const total = 30;
    const byTitle = Object.fromEntries(added.map((x) => [x.title, x]));
    expect(byTitle['Problem Sheet 5'].afterLecture).toBe(total);
    expect(byTitle['Problem Sheet 1'].afterLecture).toBe(Math.round(total / 5));
    expect(byTitle['Assignment 2'].afterLecture).toBe(Math.round((2 * total) / 5));
    expect(byTitle['Problem Sheet 1'].dueDate).toBe('2026-12-30');
    expect(byTitle['Problem Sheet 5'].dueDate).toBe('2027-01-10');
    expect(byTitle['Problem Sheet 1']).toMatchObject({ estMin: 150, progress: 0, done: false, url: 'https://m/1', moduleId: 'm1' });
    expect(s.sheets.some((x) => x.url === 'https://m/u1')).toBe(false);
  });
  it('uses explicit moodleCourseId and skips existing urls, preserving estMin', () => {
    const s0 = base();
    s0.modules[2].moodleCourseId = 77;
    s0.sheets.push({ id: 'mine', moduleId: 'm3', title: 'Sheet', estMin: 42, progress: 0.5, done: false, source: 'manual', url: 'https://m/1' });
    const s = mergeExtensionData(s0, ext([], [], MOODLE));
    expect(s.sheets.filter((x) => x.url === 'https://m/1').length).toBe(1);
    expect(s.sheets.find((x) => x.id === 'mine')!.estMin).toBe(42);
    expect(s.sheets.filter((x) => x.source === 'moodle').every((x) => x.moduleId === 'm3')).toBe(true);
  });
});

describe('purity and idempotence', () => {
  const full = () =>
    ext(
      [section('MA270 Analysis III', [lesson(1), lesson(2), lesson(3)])],
      [rec('L2', { durationSec: 3300, coveredSec: 3200, activeSec: 1500, completed: true, activeByDate: { '2026-12-17': 900 } })],
      MOODLE,
    );
  it('is idempotent and returns same reference when unchanged', () => {
    const s1 = mergeExtensionData(base(), full());
    const s2 = mergeExtensionData(s1, full());
    expect(s2).toBe(s1);
    expect(s2).toEqual(s1);
  });
  it('does not mutate input and returns input when nothing to merge', () => {
    const s0 = base();
    const snap = JSON.stringify(s0);
    const out = mergeExtensionData(s0, full());
    expect(JSON.stringify(s0)).toBe(snap);
    expect(out).not.toBe(s0);
    expect(mergeExtensionData(s0, ext())).toBe(s0);
  });
  it('never deletes user data', () => {
    const s0 = base();
    const out = mergeExtensionData(s0, full());
    for (const l of s0.lectures) expect(out.lectures.some((x) => x.id === l.id)).toBe(true);
    for (const x of s0.sheets) expect(out.sheets.some((y) => y.id === x.id)).toBe(true);
  });
});
