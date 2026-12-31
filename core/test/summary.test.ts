/** Daily achievement summary: real numbers only, completion split by provenance, shown once. */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'Europe/London';

import { describe, it, expect } from 'vitest';
import type { AppState, Lecture, Module, ProblemSheet, WeeklyMinutes } from '../src';
import { dailySummary, hasActivity, summaryDue } from '../src/summary';

const DAY = '2026-12-18';
const flat = (n: number) => [n, n, n, n, n, n, n] as WeeklyMinutes;
const mod = (id: string): Module => ({ id, name: `Mod ${id}`, color: '#8B9CF7', priority: 2, playbackSpeed: 2, overhead: 0.5 });
const lec = (i: number, over: Partial<Lecture> = {}): Lecture => ({ id: `l${i}`, moduleId: 'm1', index: i, title: `L${i}`, durationMin: 60, watchedFraction: 0, done: false, source: 'manual', ...over });
const sheet = (k: number, over: Partial<ProblemSheet> = {}): ProblemSheet => ({ id: `s${k}`, moduleId: 'm1', title: `Sheet ${k}`, estMin: 120, progress: 0, done: false, source: 'manual', ...over });
const at = (h: number, date = DAY) => `${date}T${String(h).padStart(2, '0')}:00:00Z`;
const state = (over: Partial<AppState> = {}): AppState => ({
  version: 2,
  modules: [mod('m1')],
  lectures: [],
  sheets: [],
  availability: { weekly: flat(300), overrides: {} },
  settings: { startDate: '2026-12-01', targetWeeks: 6, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  sessions: [],
  ...over,
});

const busyDay = () =>
  state({
    lectures: [
      lec(1, { done: true, doneAt: at(10), watchedFraction: 1, completion: { source: 'coverage', at: at(10) } }),
      lec(2, { done: true, doneAt: at(11), watchedFraction: 0.95, completion: { source: 'final-window', at: at(11) } }),
      lec(3, { done: true, doneAt: at(12), completion: { source: 'app', at: at(12) } }),
      lec(4, { done: true, doneAt: at(9), completion: { source: 'bulk', at: at(9) } }),
      lec(5, { done: true, doneAt: at(9, '2026-12-17'), completion: { source: 'coverage', at: at(9, '2026-12-17') } }),
      lec(6),
      lec(7),
    ],
    sheets: [
      sheet(1, {
        done: true,
        doneAt: at(15),
        questions: [
          { id: 'q1', label: '1', status: 'solved', activeSec: 600, updatedAt: at(14) },
          { id: 'q2', label: '2', status: 'solved-with-help', activeSec: 900, updatedAt: at(15) },
          { id: 'q3', label: '3', status: 'stuck', activeSec: 300, updatedAt: at(15) },
          { id: 'q4', label: '4', status: 'solved', activeSec: 300, updatedAt: at(15, '2026-12-16') },
          { id: 'q5', label: '5', status: 'not-started', activeSec: 0, updatedAt: at(15) },
        ],
      }),
      sheet(2, { afterLecture: 7 }),
    ],
    sessions: [
      { id: 'a', date: DAY, kind: 'lecture', refId: 'l1', minutes: 40 },
      { id: 'b', date: DAY, kind: 'sheet', refId: 's1', minutes: 95 },
      { id: 'c', date: '2026-12-17', kind: 'lecture', refId: 'l5', minutes: 50 },
    ] as AppState['sessions'],
    notes: [{ id: 'n1', target: { kind: 'lecture', id: 'l1' }, body: 'x', createdAt: at(10), updatedAt: at(10) }] as AppState['notes'],
    bookmarks: [
      { id: 'b1', lectureId: 'l1', sec: 30, createdAt: at(10) },
      { id: 'b2', lectureId: 'l1', sec: 90, createdAt: at(10, '2026-12-17') },
    ],
  });

describe('dailySummary', () => {
  it('splits lectures by how they were completed and leaves housekeeping out', () => {
    const s = dailySummary(busyDay(), DAY);
    expect(s.lectures.watched.map((x) => x.id)).toEqual(['l1']);
    expect(s.lectures.marked.map((x) => x.id)).toEqual(['l2', 'l3']);
    expect(s.lectures.bulk).toBe(1);
    expect(s.sheetsDone.map((x) => x.id)).toEqual(['s1']);
  });

  it('counts questions, captures and study time for that day only', () => {
    const s = dailySummary(busyDay(), DAY, { plannedMin: 240.4, watch: { a: { activeByDate: { [DAY]: 1830, '2026-12-17': 600 } } as never } });
    expect(s.questions).toEqual({ solved: 1, withHelp: 1, attempted: 3 });
    expect(s.captures).toEqual({ notes: 1, bookmarks: 1, confusions: 0 });
    expect(s.studyMin).toBe(135);
    expect(s.studyByKind).toEqual({ lecture: 40, sheet: 95 });
    expect(s.videoMin).toBe(31);
    expect(s.plannedMin).toBe(240);
    // 3 lectures at 45 planned minutes + a 120-minute sheet.
    expect(s.completedEstimateMin).toBe(255);
  });

  it('gives what is left, the forecast and the next task from the following day', () => {
    const s = dailySummary(busyDay(), DAY);
    expect(s.remainingMin).toBe(45 + 45 + 120);
    expect(s.next).toMatchObject({ refId: 'l6', date: '2026-12-19' });
    expect(s.finishDate).toBe('2026-12-19');
    expect(s.feasible).toBe(true);
    expect(s.videoMin).toBeNull();
    expect(s.plannedMin).toBeNull();
  });

  it('headlines are truthful', () => {
    expect(dailySummary(busyDay(), DAY).headline).toBe('Good work: 3 lectures, 1 sheet and 1 question solved on your own.');
    const quiet = state({ sessions: [{ id: 'x', date: DAY, kind: 'lecture', refId: 'l1', minutes: 50 }] as AppState['sessions'], lectures: [lec(1)] });
    expect(dailySummary(quiet, DAY).headline).toBe('50m of study logged. Progress counts even before things are ticked off.');
    const rest = dailySummary(state({ lectures: [lec(1)] }), DAY);
    expect(rest.headline).toBe('A rest day. Nothing was logged.');
    expect(rest.empty).toBe(true);
    const bulkOnly = state({ lectures: [lec(1, { done: true, doneAt: at(9), completion: { source: 'bulk', at: at(9) } }), lec(2)] });
    expect(dailySummary(bulkOnly, DAY).headline).toBe('A rest day. Nothing was logged.');
  });
});

describe('summaryDue', () => {
  const local = (date: string, h: number) => {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d, h, 0, 0);
  };

  it("shows today's summary in the evening or when the list is done, once", () => {
    const s = { ...busyDay(), summary: { lastShownFor: '2026-12-17' } };
    expect(summaryDue(busyDay(), local(DAY, 14))).toBe('2026-12-17'); // the 17th was never shown
    expect(summaryDue(s, local(DAY, 14))).toBeNull();
    expect(summaryDue(s, local(DAY, 21))).toBe(DAY);
    expect(summaryDue(s, local(DAY, 14), { dayDone: true })).toBe(DAY);
    expect(summaryDue({ ...s, summary: { lastShownFor: DAY } }, local(DAY, 21))).toBeNull();
  });

  it("shows yesterday's summary on the first open of the next day, never twice", () => {
    const s = busyDay();
    expect(summaryDue(s, local('2026-12-19', 8))).toBe(DAY);
    expect(summaryDue({ ...s, summary: { lastShownFor: DAY } }, local('2026-12-19', 8))).toBeNull();
    // Days with nothing recorded are skipped.
    expect(summaryDue(s, local('2026-12-21', 8))).toBeNull();
  });

  it('is not held back by one shown while the clock was ahead', () => {
    expect(summaryDue({ ...busyDay(), summary: { lastShownFor: '2027-02-01' } }, local('2026-12-19', 8))).toBe(DAY);
  });

  it('hasActivity ignores bulk completion and counts real work', () => {
    const bulkOnly = state({ lectures: [lec(1, { done: true, doneAt: at(9), completion: { source: 'bulk', at: at(9) } })] });
    expect(hasActivity(bulkOnly, DAY)).toBe(false);
    expect(hasActivity(busyDay(), DAY)).toBe(true);
    expect(hasActivity(busyDay(), '2026-12-16')).toBe(true); // a question solved that day
  });
});
