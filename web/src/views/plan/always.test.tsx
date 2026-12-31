// @vitest-environment jsdom
/**
 * What must always hold, whatever a student does: made-up states (seeded, so a failure comes back) are lived through for
 * a week across New Year. Work is ticked and unticked, lectures arrive, days are taken off or missed. After every step
 * nothing is planned twice or dropped without a word, no day goes over its hours, and every page has the same numbers.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { addDays, buildPlan, capacityFor, computeVelocity, emptyState, partsDoneMin, type AppState, type Lecture, type Plan, type PlanTask, type ProblemSheet, type WeeklyMinutes } from '@core';
import { computeProgress } from '../../lib/progress';
import { actions, getState, mutate, useModuleLeft, usePlan } from '../../state/store';
import { cookedOf, withChange } from '../cooked/ways';
import { damageOf } from '../damage/damage';
import { remainingNow } from '../insights/data';
import { tickBlock } from '../today/complete';
import { ledger } from '../today/ledger';
import { finishWords, overWords, totalsWords } from '../today/looks/words';
import { buildTodayModel } from '../today/model';
import { todayStats } from '../today/stats';
import { withDoneToday } from './simulate';

const START = '2026-12-29';
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function dice(seed: number) {
  let a = seed;
  const r = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  return { r, int, pick: <T,>(xs: readonly T[]) => xs[int(0, xs.length - 1)] };
}
type Dice = ReturnType<typeof dice>;

function madeUp({ r, int, pick }: Dice): AppState {
  const s = emptyState();
  const lengths = pick([[50, 55, 110], [50, 55, 110], [2, 47.3, 360], [0, 50]]);
  for (let m = 1; m <= int(1, 4); m++) {
    s.modules.push({ id: `m${m}`, name: `Module ${m}`, color: '#8B9CF7', priority: int(1, 3) as 1 | 2 | 3, playbackSpeed: pick([1, 1.5, 2]), overhead: pick([0, 0.35]) });
    const n = int(1, 14);
    for (let i = 1; i <= n; i++) s.lectures.push({ id: `m${m}-l${i}`, moduleId: `m${m}`, index: i, title: `Lecture ${i}`, durationMin: pick(lengths), watchedFraction: r() < 0.1 ? 0.4 : 0, done: false, source: 'manual' });
    for (let k = 1; k <= int(0, 4); k++)
      s.sheets.push({ id: `m${m}-s${k}`, moduleId: `m${m}`, title: `Sheet ${k}`, estMin: pick([1, 60, 120, 360]), progress: r() < 0.2 ? 0.4 : 0, done: false, source: 'manual', afterLecture: int(0, n), ...(r() < 0.5 && { dueDate: addDays(START, int(-4, 25)) }) });
  }
  // Most have a mixed week; some have no hours at all, or a few minutes a day.
  const hours = pick([[0, 20, 60, 180, 300, 420, 600], [0, 60, 180, 300, 600], [180, 240, 300], [0], [20]]);
  s.availability = { weekly: Array.from({ length: 7 }, () => pick(hours)) as WeeklyMinutes, overrides: {} };
  s.settings = { ...s.settings, startDate: addDays(START, -int(0, 20)), targetWeeks: int(1, 10) };
  return s;
}

const layout = (p: Plan) => p.days.flatMap((d) => d.tasks.map((t) => `${t.id}=${t.minutes}`)).join(' ');
const itemOf = (s: AppState, t: { kind: string; refId: string }): Lecture | ProblemSheet => (t.kind === 'lecture' ? s.lectures : s.sheets).find((x) => x.id === t.refId)!;

function checkPlan(s: AppState, p: Plan, today: string, at: string) {
  const done = (t: PlanTask) => itemOf(s, t).done;
  const tasks = p.days.flatMap((d) => d.tasks);
  expect(new Set(tasks.map((t) => t.id)).size, `${at}: twice on a day`).toBe(tasks.length);
  expect(tasks.filter((t) => !(Number.isInteger(t.minutes) && t.minutes > 0)), `${at}: minutes`).toEqual([]);
  const parts = partsDoneMin(s, today);
  p.days.forEach((d, i) => {
    expect(d.date, at).toBe(addDays(today, i));
    expect(d.capacityMin, `${at}: hours of ${d.date}`).toBe(capacityFor(d.date, s.availability.weekly, s.availability.overrides));
    expect(d.lectureMin + d.sheetMin, `${at}: total of ${d.date}`).toBe(sum(d.tasks.map((t) => t.minutes)));
    const open = d.tasks.filter((t) => !done(t));
    const used = sum(d.tasks.filter(done).map((t) => t.minutes)) + (i === 0 ? parts.lecture + parts.sheet : 0);
    // Half a minute of rounding a block, and nothing more.
    if (open.length) expect(sum(open.map((t) => t.minutes)), `${at}: ${d.date} over its hours`).toBeLessThanOrEqual(Math.max(0, d.capacityMin - used) + (open.length + 1) / 2);
  });
  const said = new Set([...tasks, ...(p.unscheduled ?? [])].map((t) => `${t.kind}:${t.refId}`));
  const work = [...s.lectures.map((l) => ({ kind: 'lecture', refId: l.id, done: l.done })), ...s.sheets.map((x) => ({ kind: 'sheet', refId: x.id, done: x.done }))];
  expect(work.filter((x) => !x.done && !said.has(`${x.kind}:${x.refId}`)), `${at}: left out without saying so`).toEqual([]);
  const open = sum(tasks.filter((t) => !done(t)).map((t) => t.minutes)) + sum((p.unscheduled ?? []).filter((u) => u.reason !== 'no-estimate').map((u) => u.remainingMin));
  // A day kept from before may be trimmed by up to 5 minutes or 5%, see core/replan.ts.
  expect(Math.abs(open - p.totals.remainingMin), `${at}: blocks ${open}, left ${p.totals.remainingMin}`).toBeLessThanOrEqual(tasks.length + 5 + p.totals.remainingMin * 0.05);
  expect(p.feasible, `${at}: fits`).toBe(p.shortfallMin === 0);
  if (p.feasible && p.finishDate) expect(p.finishDate <= p.targetDate, at).toBe(true);
}

function checkPages(s: AppState, p: Plan, today: string, at: string, modules: Map<string, number>) {
  const left = p.totals.remainingMin;
  const progress = computeProgress(s, p);
  const words = finishWords(p, progress);
  const damage = damageOf(s, p);
  const stats = todayStats(s, p, today, null);
  const model = buildTodayModel(s, p, ledger.entries(today), null);
  expect([progress.planLeftMin, damage.studyMin, stats.leftMin, Math.round(remainingNow(p, s, computeVelocity(s)))], `${at}: hours left`).toEqual([left, left, left, left]);
  // Each module is rounded to a minute on its own.
  expect(Math.abs(sum([...modules.values()]) - left), `${at}: hours left in the modules`).toBeLessThanOrEqual(modules.size);
  expect([stats.lecturesLeft, stats.sheetsLeft], at).toEqual([damage.lectures, damage.sheets]);
  expect([damage.finishDate, stats.finishDate], `${at}: finish`).toEqual([p.finishDate, p.finishDate]);
  const board = withDoneToday(p, model.rows, today).plan.days[0];
  if (board) expect(board.lectureMin + board.sheetMin, `${at}: today on Plan and on Today`).toBe(model.totals.plannedMin);
  if (damage.lectures + damage.sheets > 0) expect(`${words.done}, ${words.left}`, at).not.toMatch(/100%|\b0m/);
  expect([words.spare, totalsWords(model), overWords(model)].join(' | '), at).not.toMatch(/\b0m\b|\b60m\b|NaN|undefined|\b1 (?:days|lectures|sheets)\b/);
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each(Array.from({ length: 14 }, (_, i) => i + 1))('a week of it, state %i', (seed) => {
  const d = dice(seed);
  let today = START;
  const goTo = (day: string, hour: number) => {
    today = day;
    vi.setSystemTime(new Date(`${day}T${String(hour).padStart(2, '0')}:10:00`));
    act(() => void vi.advanceTimersByTime(21_000));
  };
  vi.setSystemTime(new Date(`${START}T09:10:00`));
  localStorage.clear();
  act(() => mutate(() => madeUp(d)));
  const { result } = renderHook(() => ({ plan: usePlan(), modules: useModuleLeft() }));
  const look = (what: string) => {
    const at = `state ${seed}, ${today}, ${what}`;
    const { plan, modules } = result.current;
    expect(plan.generatedFor, at).toBe(today);
    checkPlan(getState(), plan, today, at);
    checkPages(getState(), plan, today, at, modules);
    expect(layout(buildPlan(getState(), today)), `${at}: settled`).toBe(layout(plan));
  };
  look('start');
  const { plan: first } = result.current;
  const cooked = cookedOf(getState(), today, first);
  expect([cooked.now.finish, cooked.now.fits]).toEqual([first.finishDate, first.feasible]);
  for (const w of cooked.ways) {
    const p = buildPlan(withChange(getState(), w.change), today);
    expect([w.id, w.finish, w.fits], `state ${seed}`).toEqual([w.id, p.finishDate, p.feasible]);
  }
  for (let k = 0; k < 7; k++) {
    const { plan } = result.current;
    const open = plan.days[0]?.tasks.filter((t) => !itemOf(getState(), t).done) ?? [];
    if (open.length) {
      const before = layout(plan);
      let tick!: ReturnType<typeof tickBlock>;
      act(() => void (tick = tickBlock(d.pick(open), today)));
      look('ticked');
      if (d.r() < 0.5) {
        act(() => tick!.undo());
        look('unticked');
        expect(layout(result.current.plan), `state ${seed}, ${today}: ticked and unticked`).toBe(before);
      }
    }
    if (d.r() < 0.5) {
      const m = d.pick(getState().modules).id;
      act(() => mutate((s) => ({ ...s, lectures: [...s.lectures, { id: `new${k}`, moduleId: m, index: 100 + k, title: 'New lecture', durationMin: 50, watchedFraction: 0, done: false, source: 'echo360' }] })));
      look('a new lecture');
    }
    if (d.r() < 0.4) {
      const before = layout(result.current.plan);
      const day = addDays(today, d.int(0, 4));
      const had = getState().availability.overrides[day] ?? null;
      act(() => actions.setOverride(day, d.pick([0, 60, 600])));
      look(`other hours on ${day}`);
      if (d.r() < 0.5) {
        act(() => actions.setOverride(day, had));
        look('and back');
        expect(layout(result.current.plan), `state ${seed}, ${today}: hours changed and put back`).toBe(before);
      }
    }
    goTo(addDays(today, d.r() < 0.15 ? 3 : 1), 8);
    look('the next morning');
  }
  act(() => mutate((s) => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, done: true })), sheets: s.sheets.map((x) => ({ ...x, done: true })) })));
  look('all done');
  expect(result.current.plan).toMatchObject({ finishDate: null, totals: { remainingMin: 0 } });
});
