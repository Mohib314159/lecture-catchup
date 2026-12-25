import { beforeEach, describe, expect, it } from 'vitest';
import { buildPlan, type AppState, type Lecture, type Module, type ProblemSheet } from '@core';
import { buildTodayModel } from '../today/model';
import type { LedgerEntry } from '../today/ledger';
import { partNumbers, withDoneToday } from './simulate';

const TODAY = '2026-12-24';
const at = `${TODAY}T10:00:00.000Z`;
const module_: Module = { id: 'm1', name: 'Psychology', color: '#8B9CF7', priority: 2, playbackSpeed: 2, overhead: 0.5 };
const lec = (i: number, x: Partial<Lecture> = {}): Lecture => ({ id: `l${i}`, moduleId: 'm1', index: i, title: `Memory ${i}`, durationMin: 50, watchedFraction: 0, done: false, source: 'manual', ...x });
const sheet = (x: Partial<ProblemSheet> = {}) => ({ id: 's1', moduleId: 'm1', index: 1, title: 'Worksheet 1', estMin: 300, progress: 0, done: false, ...x }) as ProblemSheet;

const state = (lectures: Lecture[], sheets: ProblemSheet[] = []): AppState => ({
  version: 2,
  modules: [module_],
  lectures,
  sheets,
  availability: { weekly: [180, 180, 180, 180, 180, 180, 180], overrides: {} },
  settings: { startDate: TODAY, targetWeeks: 4, lectureBand: [100, 120], sheetBand: [60, 80], minChunkMin: 30, bufferDays: 1 },
  sessions: [],
});
const entry = (x: Partial<LedgerEntry>): LedgerEntry => ({ kind: 'lecture', refId: 'l1', moduleId: 'm1', title: 'Memory 1', minutes: 20, fraction: 1, isPartial: false, completedItem: true, prev: 0, at: 1, ...x });
const board = (s: AppState, entries: LedgerEntry[]) => {
  const plan = buildPlan(s, TODAY);
  const model = buildTodayModel(s, plan, entries, null);
  const { plan: shown, done } = withDoneToday(plan, model.rows, TODAY);
  return { plan, shown, model, done };
};

describe('finished work on the Plan board', () => {
  beforeEach(() => localStorage.clear());

  it('shows a lecture ticked on Today as done, with the time it really had left', () => {
    const b = board(state([lec(1, { done: true, doneAt: at }), lec(2), lec(3)]), [entry({ minutes: 20 })]);
    const day = b.shown.days[0];
    const t = day.tasks.filter((x) => x.refId === 'l1');
    expect(t).toHaveLength(1);
    expect(t[0].minutes).toBe(20);
    expect(b.done.has(t[0].id)).toBe(true);
    expect(day.tasks.filter((x) => b.done.has(x.id))).toHaveLength(1);
  });

  it('adds up to the same day as Today', () => {
    const b = board(state([lec(1, { done: true, doneAt: at }), lec(2), lec(3)], [sheet()]), [entry({ minutes: 20 })]);
    const day = b.shown.days[0];
    expect(day.lectureMin).toBeCloseTo(b.model.totals.lectureMin);
    expect(day.sheetMin).toBeCloseTo(b.model.totals.sheetMin);
    expect(day.tasks).toHaveLength(b.model.rows.length);
  });

  it('shows work finished elsewhere (Backlog, the lecture itself) as done too', () => {
    const b = board(state([lec(1, { done: true, doneAt: at }), lec(2)]), []);
    const [t] = b.shown.days[0].tasks.filter((x) => x.refId === 'l1');
    expect(b.done.has(t.id)).toBe(true);
  });

  it('keeps a finished part of a sheet on today and numbers the parts from it', () => {
    const b = board(state([], [sheet({ progress: 0.3 })]), [entry({ kind: 'sheet', refId: 's1', title: 'Worksheet 1', minutes: 90, fraction: 0.3, isPartial: true, completedItem: false })]);
    const [first] = b.shown.days[0].tasks;
    expect(b.done.has(first.id)).toBe(true);
    expect(partNumbers(b.shown).get(first.id)?.part).toBe(1);
    expect(b.shown.days[0].tasks.slice(1).every((t) => !b.done.has(t.id))).toBe(true);
  });

  it('leaves other days and an untouched plan alone', () => {
    const b = board(state([lec(1), lec(2), lec(3)]), []);
    expect(b.done.size).toBe(0);
    expect(b.shown).toBe(b.plan);
    const c = board(state([lec(1, { done: true, doneAt: at }), ...Array.from({ length: 20 }, (_, i) => lec(i + 2))]), [entry({})]);
    const raw = buildPlan(state([lec(1, { done: true, doneAt: at }), ...Array.from({ length: 20 }, (_, i) => lec(i + 2))]), TODAY);
    expect(c.shown.days.slice(1)).toEqual(raw.days.slice(1));
  });

  it('a lecture ticked here and then unticked in Backlog is open once, not done and open', () => {
    const b = board(state([lec(1), lec(2)]), [entry({ minutes: 20 })]);
    const rows = b.model.rows.filter((r) => r.refId === 'l1');
    expect(rows).toHaveLength(1);
    expect(rows[0].done).toBe(false);
    expect(b.done.size).toBe(0);
  });
});
