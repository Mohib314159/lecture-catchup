/** Minimum viable day: value order, dependencies, honest effects, and a stored pin list that reproduces the preview. */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'Europe/London';

import { describe, it, expect } from 'vitest';
import { buildPlan, type AppState, type Lecture, type Module, type ProblemSheet, type WeeklyMinutes } from '../src';
import { baseStateForMvd, minimumViableDay, withMvd } from '../src/mvd';

const TODAY = '2026-12-18';
const flat = (n: number) => [n, n, n, n, n, n, n] as WeeklyMinutes;
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const mod = (id: string, over: Partial<Module> = {}): Module => ({ id, name: `Mod ${id}`, color: '#8B9CF7', priority: 2, playbackSpeed: 2, overhead: 0.5, ...over });
const lec = (m: string, i: number, over: Partial<Lecture> = {}): Lecture => ({ id: `${m}-l${i}`, moduleId: m, index: i, title: `L${i}`, durationMin: 60, watchedFraction: 0, done: false, source: 'manual', ...over });
const sheet = (m: string, k: number, over: Partial<ProblemSheet> = {}): ProblemSheet => ({ id: `${m}-s${k}`, moduleId: m, title: `Sheet ${k}`, estMin: 120, progress: 0, done: false, source: 'manual', ...over });
const state = (over: Partial<AppState> = {}): AppState => ({
  version: 2,
  modules: [mod('m1')],
  lectures: [],
  sheets: [],
  availability: { weekly: flat(300), overrides: {} },
  settings: { startDate: TODAY, targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  sessions: [],
  ...over,
});
const openDay0 = (s: AppState) => {
  const p = buildPlan(s, TODAY);
  return p.days[0].tasks.filter((t) => !(t.kind === 'lecture' ? s.lectures.find((l) => l.id === t.refId)?.done : s.sheets.find((x) => x.id === t.refId)?.done));
};

const busyState = () =>
  state({
    modules: [mod('m1', { priority: 3 }), mod('m2', { priority: 1 })],
    lectures: [...range(20).map((i) => lec('m1', i)), ...range(4).map((i) => lec('m2', i))],
    sheets: [sheet('m2', 1, { afterLecture: 2, dueDate: TODAY }), sheet('m2', 2, { estMin: 30 })],
  });

describe('minimumViableDay', () => {
  it('deadline work goes first, prerequisite lectures before the sheet', () => {
    const r = minimumViableDay(busyState(), TODAY, 150);
    expect(r.picks.map((p) => p.refId).slice(0, 3)).toEqual(['m2-l1', 'm2-l2', 'm2-s1']);
    expect(r.picks[0]).toMatchObject({ reason: 'deadline', dueDate: TODAY, deadlineTitle: 'Sheet 1' });
    expect(r.pickedMin).toBeLessThanOrEqual(150);
  });

  it('never fills a short day with small easy tasks ahead of the important one', () => {
    const s = state({
      modules: [mod('m1', { priority: 3 }), mod('m2', { priority: 1 })],
      lectures: range(10).map((i) => lec('m1', i)),
      sheets: [sheet('m2', 1, { estMin: 30 })],
    });
    expect(openDay0(s).some((t) => t.refId === 'm2-s1')).toBe(true);
    const r = minimumViableDay(s, TODAY, 40);
    expect(r.picks).toHaveLength(1);
    expect(r.picks[0]).toMatchObject({ refId: 'm1-l1', minutes: 40, isPartial: true });
  });

  it('items already in progress come before the rest of the plan', () => {
    const s = state({
      modules: [mod('m1', { priority: 3 }), mod('m2', { priority: 1 })],
      lectures: [...range(10).map((i) => lec('m1', i)), lec('m2', 1, { watchedFraction: 0.5 }), lec('m2', 2)],
    });
    const r = minimumViableDay(s, TODAY, 60);
    expect(r.picks[0]).toMatchObject({ refId: 'm2-l1', reason: 'in-progress' });
  });

  it('what rolls forward is the rest of today; the override counts work already done today', () => {
    const s = state({ lectures: [lec('m1', 1, { done: true, doneAt: '2026-12-18T09:00:00Z', watchedFraction: 1 }), ...range(9).map((i) => lec('m1', i + 1))] });
    const open = openDay0(s);
    const r = minimumViableDay(s, TODAY, 60);
    expect(r.doneTodayMin).toBe(45);
    expect(r.overrideMin).toBe(105);
    const openMin = open.reduce((a, t) => a + t.minutes, 0);
    expect(r.pickedMin + r.rollForwardMin).toBeCloseTo(openMin, 0);
    expect(r.rollForward.length).toBeGreaterThan(0);
  });

  it('the stored pin list reproduces the preview, and re-running on the applied state is stable', () => {
    const s = busyState();
    const r = minimumViableDay(s, TODAY, 150);
    const applied = withMvd(s, r);
    expect(applied.availability.overrides[TODAY]).toBe(r.overrideMin);
    const day0 = buildPlan(applied, TODAY).days[0];
    expect(day0.tasks.map((t) => t.id)).toEqual(r.taskIds);
    expect(day0.lectureMin + day0.sheetMin).toBeLessThanOrEqual(150 + 0.5);
    expect(baseStateForMvd(applied, TODAY).mvd).toBeUndefined();
    expect(baseStateForMvd(applied, TODAY).availability.overrides[TODAY]).toBeUndefined();
    expect(minimumViableDay(applied, TODAY, 150).taskIds).toEqual(r.taskIds);
  });

  it('an existing override for today is replaced, not stacked', () => {
    const s = busyState();
    s.availability.overrides[TODAY] = 500;
    const r = minimumViableDay(s, TODAY, 90);
    expect(r.overrideMin).toBe(90);
  });

  it('zero minutes is a day off: everything rolls forward and the finish date does not move earlier', () => {
    const s = state({ lectures: range(40).map((i) => lec('m1', i)), settings: { ...state().settings, targetWeeks: 1 } });
    const r = minimumViableDay(s, TODAY, 0);
    expect(r.picks).toEqual([]);
    expect(r.taskIds).toEqual([]);
    expect(r.notes[0]).toMatch(/day off/);
    expect(r.rollForwardMin).toBeGreaterThan(0);
    if (r.finishShiftDays !== null) expect(r.finishShiftDays).toBeGreaterThanOrEqual(0);
    if (r.finishShiftDays) expect(r.notes.join(' ')).toMatch(/Finish moves from/);
    if (r.before.feasible && !r.after.feasible) expect(r.extraMinPerDayAfter).toBeGreaterThan(0);
  });

  it('an impossible deadline is reported honestly, never as fitting', () => {
    const s = state({ availability: { weekly: flat(60), overrides: {} }, lectures: range(4).map((i) => lec('m1', i)), sheets: [sheet('m1', 1, { afterLecture: 4, dueDate: '2026-12-19' })] });
    const r = minimumViableDay(s, TODAY, 60);
    const d = r.deadlines.find((x) => x.id === 'm1-s1')!;
    expect(d.after).toBe('impossible');
    expect(d.note).toMatch(/Still doesn't fit before Sat 19 Dec/);
    expect(r.notes.some((n) => n.startsWith('Sheet 1:'))).toBe(true);
    expect(r.picks[0].reason).toBe('deadline');
  });

  it('negative or invalid minutes are treated as zero', () => {
    const s = busyState();
    expect(minimumViableDay(s, TODAY, -30).minutes).toBe(0);
    expect(minimumViableDay(s, TODAY, Number.NaN).minutes).toBe(0);
  });
});
