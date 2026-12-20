import { describe, expect, it } from 'vitest';
import { applyRecordCompletion, effectiveCompletion, mergeExtensionData, sortedWatchEvents, withLectureCompletion } from '../src/sync';
import { manualBacklog } from './helpers/sync-fixtures';
import type {
  AppState,
  EchoLessonSnapshot,
  EchoSectionSnapshot,
  EchoWatchRecord,
  ExtensionData,
  MoodleSnapshot,
  WatchEvent,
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
  const s = manualBacklog(TODAY);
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
  it('does not link ambiguous or unknown sections to an existing module (it creates its own)', () => {
    const s0 = base();
    s0.modules[1].name = 'Analysis 3';
    const s = mergeExtensionData(s0, ext([section('Analysis III', [])]));
    expect(s.modules.slice(0, 5).every((m) => !m.echoSectionId)).toBe(true);
    expect(s.modules[5]).toMatchObject({ name: 'Analysis III', origin: 'echo360', echoSectionId: 'S1' });
    const s2 = mergeExtensionData(base(), ext([section('Quantum Hats', [lesson(1)])]));
    expect(s2.lectures.filter((l) => base().lectures.some((b) => b.id === l.id)).length).toBe(base().lectures.length);
    const qh = s2.modules.find((m) => m.echoSectionId === 'S1')!;
    expect(qh).toMatchObject({ name: 'Quantum Hats', origin: 'echo360' });
    expect(s2.lectures.filter((l) => l.moduleId === qh.id).map((l) => l.echoLessonId)).toEqual(['L1']);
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
  it('adopts manual lectures in order, ignores future lessons, and never inherits placeholder progress', () => {
    const s0 = base();
    const before = lecs(s0, 'm1');
    const lessons = [lesson(3), lesson(1), lesson(2), lesson(9, { future: true })];
    const s = mergeExtensionData(s0, ext([section('Analysis III', lessons)]));
    const after = lecs(s, 'm1');
    expect(after.length).toBe(before.length);
    expect(after.slice(0, 3).map((l) => l.echoLessonId)).toEqual(['L1', 'L2', 'L3']);
    expect(after.slice(0, 3).map((l) => l.id)).toEqual(before.slice(0, 3).map((l) => l.id));
    // The placeholder was ticked done with no provenance and 100% "watched": none of that is the recording's.
    expect(before[0]).toMatchObject({ done: true, watchedFraction: 1 });
    expect(after[0]).toMatchObject({ source: 'echo360', url: lesson(1).url, recordedAt: lesson(1).startISO, title: 'Echo title 1', done: false, watchedFraction: 0, durationMin: 60 });
    expect(after[0].completion).toBeUndefined();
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
    const l1 = s0.lectures.findIndex((l) => l.id === 'm1-l1');
    s0.lectures[l1] = withLectureCompletion(s0.lectures[l1], true, 'app', '2026-12-01T10:00:00.000Z'); // user-ticked
    let s = mergeExtensionData(s0, ext([sec]));
    s = { ...s, lectures: s.lectures.map((l) => (l.id === 'm1-l1' ? { ...l, actualMin: 99 } : l)) };
    s = mergeExtensionData(s, ext([sec], [rec('L1', { durationSec: 3000, coveredSec: 1000, activeSec: 600 })]));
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
    s0.sheets = s0.sheets.filter((x) => x.moduleId !== 'm1'); // no typed-in placeholder sheets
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

describe('completion events (tracker -> app)', () => {
  const sec = section('Analysis 3', [lesson(1), lesson(2), lesson(3)]);
  const T = (m: number) => new Date(Date.UTC(2026, 11, 18, 10, m)).toISOString();
  const ev = (id: string, type: 'complete' | 'uncomplete', source: WatchEvent['source'], at: string): WatchEvent => ({ id, type, source, at });
  /** Base state where m1-l3 (lesson L3) is not done and has never had a completion change. */
  const fresh = () => {
    const s0 = base();
    const l3 = s0.lectures.find((l) => l.id === 'm1-l3')!;
    Object.assign(l3, { done: false, watchedFraction: 0 });
    delete l3.doneAt;
    delete l3.completion;
    delete l3.completionChangedAt;
    return mergeExtensionData(s0, ext([sec]));
  };
  const L3 = (s: AppState) => s.lectures.find((l) => l.echoLessonId === 'L3')!;

  it('applies a coverage event: done, completion provenance, completionChangedAt', () => {
    const r = rec('L3', { durationSec: 3000, coveredSec: 2760, events: [ev('e1', 'complete', 'coverage', T(1))] });
    const l = L3(mergeExtensionData(fresh(), ext([sec], [r])));
    expect(l).toMatchObject({ done: true, doneAt: T(1), completionChangedAt: T(1), completion: { source: 'coverage', at: T(1), eventId: 'e1' } });
    expect(l.watchedFraction).toBeCloseTo(0.92);
  });

  it('a manual undo in the app is not reversed by an unchanged record', () => {
    const r = rec('L3', { durationSec: 3000, coveredSec: 2760, events: [ev('e1', 'complete', 'coverage', T(1))] });
    let s = mergeExtensionData(fresh(), ext([sec], [r]));
    // User unticks in the dashboard at T(5).
    s = { ...s, lectures: s.lectures.map((l) => (l.id === L3(s).id ? withLectureCompletion(l, false, 'app', T(5)) : l)) };
    const after = mergeExtensionData(s, ext([sec], [r]));
    expect(after).toBe(s); // nothing to apply: same reference
    expect(L3(after).done).toBe(false);
    expect(L3(after).completion).toBeUndefined();
    expect(L3(after).watchedFraction).toBeCloseTo(0.92); // coverage kept
  });

  it('a new event after the undo completes it again', () => {
    const r1 = rec('L3', { durationSec: 3000, coveredSec: 600, events: [ev('e1', 'complete', 'overlay', T(1))] });
    let s = mergeExtensionData(fresh(), ext([sec], [r1]));
    s = { ...s, lectures: s.lectures.map((l) => (l.id === L3(s).id ? withLectureCompletion(l, false, 'app', T(5)) : l)) };
    const r2 = { ...r1, events: [...r1.events!, ev('e2', 'complete', 'final-window', T(9))] };
    const l = L3(mergeExtensionData(s, ext([sec], [r2])));
    expect(l).toMatchObject({ done: true, completionChangedAt: T(9), completion: { source: 'final-window', eventId: 'e2' } });
  });

  it('overlay undo (uncomplete event) clears done, doneAt and completion', () => {
    const r = rec('L3', { events: [ev('b', 'uncomplete', 'overlay', T(3)), ev('a', 'complete', 'final-window', T(2))] });
    const l = L3(mergeExtensionData(fresh(), ext([sec], [r])));
    expect(l.done).toBe(false);
    expect(l.doneAt).toBeUndefined();
    expect(l.completion).toBeUndefined();
    expect(l.completionChangedAt).toBe(T(3));
  });

  it('events apply in time order, and an event at exactly completionChangedAt is ignored', () => {
    const s0 = fresh();
    const s1 = { ...s0, lectures: s0.lectures.map((l) => (l.id === L3(s0).id ? withLectureCompletion(l, false, 'app', T(4)) : l)) };
    const r = rec('L3', { events: [ev('x', 'complete', 'overlay', T(4))] });
    expect(L3(mergeExtensionData(s1, ext([sec], [r]))).done).toBe(false);
  });

  it('skip-to-end with auto-tick completes without inflating coverage', () => {
    // Jumped to the final window after watching 30 s of a 50 min recording.
    const r = rec('L3', { durationSec: 3000, coveredSec: 30, maxPositionSec: 2990, positionSec: 2950, events: [ev('ft', 'complete', 'final-window', T(2))] });
    const l = L3(mergeExtensionData(fresh(), ext([sec], [r])));
    expect(l.done).toBe(true);
    expect(l.completion?.source).toBe('final-window');
    expect(l.watchedFraction).toBeCloseTo(0.01);
    expect(l.positionSec).toBe(2950);
  });

  it('legacy completed:true applies only when completionChangedAt is unset, and stamps it', () => {
    const r = rec('L3', { completed: true, updatedAt: T(7) });
    const s1 = mergeExtensionData(fresh(), ext([sec], [r]));
    expect(L3(s1)).toMatchObject({ done: true, completionChangedAt: T(7), completion: { source: 'coverage', at: T(7) } });
    expect(L3(s1).watchedFraction).toBe(0); // no duration: completion never fakes coverage
    // After a deliberate untick, the legacy flag stays ignored.
    const s2 = { ...s1, lectures: s1.lectures.map((l) => (l.id === L3(s1).id ? withLectureCompletion(l, false, 'app', T(8)) : l)) };
    expect(mergeExtensionData(s2, ext([sec], [r]))).toBe(s2);
    // A record with events ignores its legacy flag entirely.
    const r2 = rec('L3', { completed: true, events: [ev('u', 'uncomplete', 'overlay', T(9))] });
    expect(L3(mergeExtensionData(fresh(), ext([sec], [r2]))).done).toBe(false);
  });

  it('legacy flag on an already-done lecture only stamps completionChangedAt', () => {
    // Linked and done from a 0.1.0 tick (real time, no completionChangedAt).
    const s0 = mergeExtensionData(base(), ext([sec]));
    const i = s0.lectures.findIndex((x) => x.echoLessonId === 'L1');
    s0.lectures[i] = { ...s0.lectures[i], done: true, doneAt: '2026-12-01T10:00:00.000Z', completion: { source: 'app', at: '2026-12-01T10:00:00.000Z' } };
    const r = rec('L1', { completed: true, updatedAt: T(3) });
    const l = mergeExtensionData(s0, ext([sec], [r])).lectures.find((x) => x.echoLessonId === 'L1')!;
    const before = s0.lectures.find((x) => x.id === l.id)!;
    expect(l.done).toBe(true);
    expect(l.doneAt).toBe(before.doneAt);
    expect(l.completionChangedAt).toBe(T(3));
  });

  it('duration, verification, resume position and active time; ids stay stable', () => {
    const s0 = fresh();
    const id = L3(s0).id;
    const r = rec('L3', { durationSec: 2712, coveredSec: 1356, positionSec: 1390.4, activeSec: 1234 });
    const l = L3(mergeExtensionData(s0, ext([sec], [r])));
    expect(l).toMatchObject({ id, durationMin: 45, durationVerified: true, positionSec: 1390, watchActiveMin: 20.6, actualMin: 20.6, done: false });
    expect(l.watchedFraction).toBeCloseTo(0.5);
  });

  it('coverage never lowers watchedFraction and the resume point follows the record', () => {
    const s0 = fresh();
    const s1 = mergeExtensionData(s0, ext([sec], [rec('L3', { durationSec: 3000, coveredSec: 1500, positionSec: 2000 })]));
    const s2 = mergeExtensionData(s1, ext([sec], [rec('L3', { durationSec: 3000, coveredSec: 300, positionSec: 100 })]));
    expect(L3(s2).watchedFraction).toBeCloseTo(0.5);
    expect(L3(s2).positionSec).toBe(100);
  });

  it('is idempotent with events (same reference on the second merge)', () => {
    const r = rec('L3', {
      durationSec: 3000,
      coveredSec: 2800,
      positionSec: 2999,
      activeSec: 1600,
      activeByDate: { '2026-12-18': 1600 },
      events: [ev('a', 'complete', 'final-window', T(1)), ev('b', 'uncomplete', 'overlay', T(2)), ev('c', 'complete', 'coverage', T(3))],
    });
    const s1 = mergeExtensionData(fresh(), ext([sec], [r]));
    expect(L3(s1).completion).toMatchObject({ source: 'coverage', eventId: 'c' });
    expect(mergeExtensionData(s1, ext([sec], [r]))).toBe(s1);
  });

  it('ignores malformed events', () => {
    const bad = [null, { id: 'x' }, { id: 'y', type: 'complete', source: 'nope', at: T(1) }, { id: 'z', type: 'complete', source: 'overlay', at: 'garbage' }];
    const r = rec('L3', { events: bad as unknown as WatchEvent[] });
    const s0 = fresh();
    expect(mergeExtensionData(s0, ext([sec], [r]))).toBe(s0);
    expect(sortedWatchEvents(bad)).toEqual([]);
  });

  it('effectiveCompletion combines the app lecture with unmerged events', () => {
    const s0 = fresh();
    const l = L3(s0);
    expect(effectiveCompletion(l, undefined).done).toBe(false);
    expect(effectiveCompletion(l, rec('L3', { events: [ev('a', 'complete', 'overlay', T(1))] }))).toMatchObject({ done: true, completion: { source: 'overlay' } });
    const unticked = withLectureCompletion(l, false, 'app', T(5));
    expect(effectiveCompletion(unticked, rec('L3', { events: [ev('a', 'complete', 'overlay', T(1))] })).done).toBe(false);
    expect(effectiveCompletion(undefined, rec('L3', { completed: true })).done).toBe(true);
  });

  it('withLectureCompletion keeps doneAt on a re-tick and never touches watchedFraction', () => {
    const l = { ...L3(fresh()), watchedFraction: 0.3 };
    const a = withLectureCompletion(l, true, 'app', T(1));
    const b = withLectureCompletion(a, true, 'overlay', T(2));
    expect(b).toMatchObject({ done: true, doneAt: T(1), completionChangedAt: T(2), watchedFraction: 0.3, completion: { source: 'overlay', at: T(2) } });
    const c = withLectureCompletion(b, false, 'app', T(3));
    expect(c).toMatchObject({ done: false, completionChangedAt: T(3), watchedFraction: 0.3 });
    expect('doneAt' in c || 'completion' in c).toBe(false);
  });
});
