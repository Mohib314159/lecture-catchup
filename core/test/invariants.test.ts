/**
 * Scheduler invariants on seeded random states (property tests) plus targeted edge cases:
 * coverage (planned or reported), capacity, prerequisites, feasibility honesty, unique ids,
 * calendar busy time, DST dates, zero capacity, out-of-order completion, dependency gaps,
 * duplicates, missing estimates and minimum-viable-day pins.
 */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'Europe/London';

import { describe, it, expect } from 'vitest';
import {
  addDays,
  buildPlan,
  capacityFor,
  computeVelocity,
  keepPlan,
  sameKeptPlan,
  diffDays,
  lectureRemainingMin,
  sheetRemainingMin,
  recallPlan,
  showPlan,
  withLectureCompletion,
  withSheetDone,
  type AppState,
  type SeenPlans,
  type Lecture,
  type Module,
  type Plan,
  type PlanTask,
  type ProblemSheet,
  type WeeklyMinutes,
} from '../src';

const TODAY = '2026-12-18';
const flat = (n: number) => [n, n, n, n, n, n, n] as WeeklyMinutes;
const allTasks = (p: Plan): PlanTask[] => p.days.flatMap((d) => d.tasks);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mod(id: string, over: Partial<Module> = {}): Module {
  return { id, name: `Mod ${id}`, color: '#8B9CF7', priority: 2, playbackSpeed: 2, overhead: 0.5, ...over };
}
function lec(moduleId: string, index: number, over: Partial<Lecture> = {}): Lecture {
  return { id: `${moduleId}-l${index}`, moduleId, index, title: `L${index}`, durationMin: 60, watchedFraction: 0, done: false, source: 'manual', ...over };
}
function sheet(moduleId: string, k: number, over: Partial<ProblemSheet> = {}): ProblemSheet {
  return { id: `${moduleId}-s${k}`, moduleId, title: `S${k}`, estMin: 120, progress: 0, done: false, source: 'manual', ...over };
}
function state(over: Partial<AppState> = {}): AppState {
  return {
    version: 2,
    modules: [mod('m1')],
    lectures: [],
    sheets: [],
    availability: { weekly: flat(540), overrides: {} },
    settings: { startDate: TODAY, targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
    sessions: [],
    ...over,
  };
}

/** Random but valid state with gaps, out-of-order completion, partial progress, overrides and calendar busy time. */
function randomState(seed: number, today = TODAY): AppState {
  const r = rng(seed);
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const modules: Module[] = [];
  const lectures: Lecture[] = [];
  const sheets: ProblemSheet[] = [];
  for (let m = 1; m <= int(1, 5); m++) {
    const id = `m${m}`;
    modules.push(mod(id, { priority: int(1, 3) as 1 | 2 | 3, playbackSpeed: [1, 1.5, 1.75, 2, 3][int(0, 4)], overhead: [0, 0.3, 0.5][int(0, 2)], archived: r() < 0.05 }));
    let index = 0;
    const n = int(0, 16);
    for (let i = 0; i < n; i++) {
      index += r() < 0.1 ? 2 : 1; // occasional index gap
      const done = r() < 0.25; // out of order on purpose
      lectures.push(lec(id, index, { durationMin: int(20, 110), done, doneAt: done ? `2026-12-${String(int(1, 17)).padStart(2, '0')}T10:00:00Z` : undefined, watchedFraction: done ? 1 : r() < 0.15 ? Math.round(r() * 90) / 100 : 0 }));
    }
    for (let k = 1; k <= int(0, 6); k++) {
      sheets.push(sheet(id, k, {
        estMin: int(20, 260),
        afterLecture: r() < 0.85 ? int(0, index + 3) : undefined,
        dueDate: r() < 0.4 ? addDays(today, int(-3, 25)) : undefined,
        progress: r() < 0.2 ? 0.5 : 0,
        done: r() < 0.1,
      }));
    }
  }
  const weekly = Array.from({ length: 7 }, () => (r() < 0.2 ? 0 : int(30, 600))) as WeeklyMinutes;
  const overrides: Record<string, number> = {};
  const busy: Record<string, number> = {};
  for (let i = 0; i < int(0, 5); i++) overrides[addDays(today, int(0, 30))] = int(0, 420);
  for (let i = 0; i < int(0, 8); i++) busy[addDays(today, int(0, 40))] = int(15, 500);
  return state({
    modules,
    lectures,
    sheets,
    availability: { weekly, overrides, busy },
    settings: { startDate: addDays(today, -int(0, 10)), targetWeeks: int(1, 8), lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: [15, 30, 45, 60][int(0, 3)], bufferDays: int(0, 3) },
  });
}

/** Remaining minutes per item, computed the way the planner does. */
function remainingByItem(s: AppState): Map<string, number> {
  const v = computeVelocity(s);
  const mods = new Map(s.modules.filter((m) => !m.archived).map((m) => [m.id, m]));
  const out = new Map<string, number>();
  for (const l of s.lectures) {
    const m = mods.get(l.moduleId);
    if (!m || l.done) continue;
    out.set(`lecture:${l.id}`, lectureRemainingMin(l, m, v[m.id]?.lecture ?? 1));
  }
  for (const x of s.sheets) {
    if (!mods.has(x.moduleId) || x.done) continue;
    out.set(`sheet:${x.id}`, sheetRemainingMin(x, v[x.moduleId]?.sheet ?? 1));
  }
  return out;
}

function checkInvariants(s: AppState, p: Plan, label: string, estimateSlack = 0) {
  const tasks = allTasks(p);
  const unscheduled = p.unscheduled ?? [];

  // Unique ids in the documented format.
  expect(new Set(tasks.map((t) => t.id)).size, `${label}: duplicate task ids`).toBe(tasks.length);
  for (const t of tasks) expect(t.id, label).toBe(`${t.kind}:${t.refId}:${t.date}`);

  // Days are consecutive local dates from today (DST-safe), capacity matches the helper.
  p.days.forEach((d, i) => {
    expect(d.date, label).toBe(addDays(p.generatedFor, i));
    expect(d.capacityMin, `${label} ${d.date}`).toBe(capacityFor(d.date, s.availability.weekly, s.availability.overrides, s.availability.busy));
  });

  // No day exceeds its capacity with new work (work already done today counts against today).
  for (const d of p.days) {
    const isDone = (t: PlanTask) => (t.kind === 'lecture' ? s.lectures.find((l) => l.id === t.refId)?.done : s.sheets.find((x) => x.id === t.refId)?.done);
    const doneMin = sum(d.tasks.filter(isDone).map((t) => t.minutes));
    const newTasks = d.tasks.filter((t) => !isDone(t));
    const newMin = sum(newTasks.map((t) => t.minutes));
    expect(newMin, `${label} ${d.date} over capacity`).toBeLessThanOrEqual(Math.max(0, d.capacityMin - doneMin) + newTasks.length * 0.5 + 0.5);
    // The shown whole minutes never add up to more than the day has (no "6h 1m / 6h").
    if (doneMin === 0) expect(d.lectureMin + d.sheetMin, `${label} ${d.date} shown total over capacity`).toBeLessThanOrEqual(Math.floor(d.capacityMin + 1e-9));
    if (d.capacityMin === 0) expect(newTasks, `${label} ${d.date}`).toEqual([]);
    expect(d.lectureMin + d.sheetMin, label).toBe(sum(d.tasks.map((t) => t.minutes)));
  }

  // Every unfinished item is planned in full or reported as unscheduled (with the rest of its minutes).
  const rem = remainingByItem(s);
  const planned = new Map<string, number>();
  for (const t of tasks) planned.set(`${t.kind}:${t.refId}`, (planned.get(`${t.kind}:${t.refId}`) ?? 0) + t.minutes);
  const reported = new Map<string, number>();
  for (const u of unscheduled) reported.set(`${u.kind}:${u.refId}`, (reported.get(`${u.kind}:${u.refId}`) ?? 0) + u.remainingMin);
  const noEstimate = new Set(unscheduled.filter((u) => u.reason === 'no-estimate').map((u) => `${u.kind}:${u.refId}`));
  for (const [k, r] of rem) {
    if (noEstimate.has(k)) continue;
    if (!Number.isFinite(r) || r <= 0.5) continue;
    const got = (planned.get(k) ?? 0) + (reported.get(k) ?? 0);
    const blocks = tasks.filter((t) => `${t.kind}:${t.refId}` === k).length + 1;
    expect(Math.abs(got - r), `${label}: ${k} planned ${planned.get(k) ?? 0} + unscheduled ${reported.get(k) ?? 0} vs ${r.toFixed(1)}`).toBeLessThanOrEqual(blocks + r * estimateSlack);
  }

  // A sheet never comes before the unfinished lectures up to its prerequisite.
  const pos = new Map<string, number[]>();
  tasks.forEach((t, i) => {
    const k = `${t.kind}:${t.refId}`;
    pos.set(k, [...(pos.get(k) ?? []), i]);
  });
  for (const x of s.sheets) {
    const sp = pos.get(`sheet:${x.id}`);
    if (!sp || !x.afterLecture) continue;
    const ls = s.lectures.filter((l) => l.moduleId === x.moduleId);
    const last = Math.max(0, ...ls.map((l) => l.index));
    const after = Math.min(x.afterLecture, last);
    for (const l of ls.filter((l) => !l.done && l.index <= after)) {
      const lp = pos.get(`lecture:${l.id}`);
      if (lp) expect(Math.max(...lp), `${label}: ${x.id} before ${l.id}`).toBeLessThan(Math.min(...sp));
      // A prerequisite that is not planned at all means the sheet must not be planned either...
      else if ((rem.get(`lecture:${l.id}`) ?? 0) > 0.5 && !noEstimate.has(`lecture:${l.id}`)) {
        throw new Error(`${label}: ${x.id} planned while prerequisite ${l.id} is not`);
      }
    }
  }

  // Lectures of a module in index order.
  const byMod = new Map<string, number[]>();
  for (const t of tasks) if (t.kind === 'lecture') byMod.set(t.moduleId, [...(byMod.get(t.moduleId) ?? []), s.lectures.find((l) => l.id === t.refId)!.index]);
  for (const [m, xs] of byMod) expect(xs, `${label} ${m}`).toEqual([...xs].sort((a, b) => a - b));

  // Honest status: on track only when nothing is short and nothing is left out.
  if (p.feasible) {
    expect(p.shortfallMin, label).toBe(0);
    expect(unscheduled.filter((u) => u.reason !== 'no-estimate'), label).toEqual([]);
    if (p.finishDate) expect(diffDays(p.finishDate, p.targetDate), label).toBeGreaterThanOrEqual(0);
  } else {
    expect(p.shortfallMin, label).toBeGreaterThan(0);
  }
  if (p.shortfallMin > 0) expect(p.feasible, label).toBe(false);
  for (const f of p.modules) {
    if (f.onTrack) expect(unscheduled.some((u) => u.moduleId === f.moduleId && u.reason !== 'no-estimate'), `${label} ${f.moduleId}`).toBe(false);
  }
}

describe('scheduler invariants (seeded random states)', () => {
  const SEEDS = Array.from({ length: 250 }, (_, i) => i + 1);
  it('hold for every seed', () => {
    for (const seed of SEEDS) {
      const s = randomState(seed);
      checkInvariants(s, buildPlan(s, TODAY), `seed ${seed}`);
    }
  }, 30_000); // hundreds of plans; the default 5 s is too tight on a busy machine
  it('hold with a short horizon (work left over is reported, not dropped)', () => {
    for (const seed of SEEDS.slice(0, 80)) {
      const s = randomState(seed);
      const p = buildPlan(s, TODAY, { maxDays: 5 });
      checkInvariants(s, p, `seed ${seed} maxDays 5`);
    }
  });
  it('hold across the DST changes (late October, late March)', () => {
    for (const day of ['2026-10-22', '2027-03-25']) {
      for (const seed of SEEDS.slice(0, 40)) {
        const s = randomState(seed, day);
        checkInvariants(s, buildPlan(s, day), `seed ${seed} from ${day}`);
      }
    }
  });
  it('the input state is never mutated', () => {
    const s = randomState(42);
    const before = JSON.stringify(s);
    buildPlan(s, TODAY);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('calendar busy time', () => {
  it('is subtracted after overrides, once, never below 0', () => {
    const s = state({ lectures: Array.from({ length: 20 }, (_, i) => lec('m1', i + 1)) });
    s.availability.overrides[TODAY] = 300;
    s.availability.busy = { [TODAY]: 120, [addDays(TODAY, 1)]: 99999, [addDays(TODAY, 2)]: 60 };
    const p = buildPlan(s, TODAY);
    expect(p.days[0].capacityMin).toBe(180);
    expect(p.days[0].busyMin).toBe(120);
    expect(p.days[1].capacityMin).toBe(0);
    expect(p.days[1].busyMin).toBe(540);
    expect(p.days[2].capacityMin).toBe(480);
    expect(p.days[1].tasks).toEqual([]);
    expect(capacityFor(TODAY, flat(540), {}, { [TODAY]: 100 })).toBe(440);
    expect(capacityFor(TODAY, flat(540), { [TODAY]: 0 }, { [TODAY]: 100 })).toBe(0);
    expect(capacityFor(TODAY, flat(540), {}, { [TODAY]: NaN })).toBe(540);
  });
  it('lowers capacity to the target and can make the target infeasible', () => {
    const s = state({ lectures: Array.from({ length: 40 }, (_, i) => lec('m1', i + 1)) });
    s.settings.targetWeeks = 1;
    const free = buildPlan(s, TODAY);
    s.availability.busy = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [addDays(TODAY, i), 400]));
    const busy = buildPlan(s, TODAY);
    expect(busy.totals.capacityToTargetMin).toBe(free.totals.capacityToTargetMin - 7 * 400);
    expect(free.feasible).toBe(true);
    expect(busy.feasible).toBe(false);
    expect(busy.shortfallMin).toBeGreaterThan(0);
  });
});

describe('edge cases', () => {
  it('zero capacity: nothing planned, everything unscheduled (no-capacity), warning, not feasible', () => {
    const s = state({ lectures: [lec('m1', 1), lec('m1', 2)], sheets: [sheet('m1', 1, { afterLecture: 2 })], availability: { weekly: flat(0), overrides: {} } });
    const p = buildPlan(s, TODAY);
    expect(allTasks(p)).toEqual([]);
    expect(p.feasible).toBe(false);
    expect(p.shortfallMin).toBeGreaterThan(0);
    expect(p.warnings.some((w) => /no study time/i.test(w))).toBe(true);
    expect((p.unscheduled ?? []).map((u) => [u.refId, u.reason])).toEqual([
      ['m1-l1', 'no-capacity'],
      ['m1-l2', 'no-capacity'],
      ['m1-s1', 'no-capacity'],
    ]);
    expect(p.modules[0].onTrack).toBe(false);
  });

  it('out-of-order completion: a later lecture being done does not unlock the sheet early', () => {
    const s = state({ lectures: Array.from({ length: 14 }, (_, i) => lec('m1', i + 1)) });
    s.lectures[13].done = true;
    s.sheets = [sheet('m1', 1, { afterLecture: 14 })];
    const t = allTasks(buildPlan(s, TODAY));
    const firstSheet = t.findIndex((x) => x.kind === 'sheet');
    const lastLec = Math.max(...t.map((x, i) => (x.kind === 'lecture' ? i : -1)));
    expect(firstSheet).toBeGreaterThan(lastLec);
  });

  it('dependency gap: a missing prerequisite index waits only for the lectures before it', () => {
    const s = state({ lectures: [1, 2, 7, 8].map((i) => lec('m1', i)), sheets: [sheet('m1', 1, { afterLecture: 5, estMin: 60 })] });
    s.settings.lectureBand = [45, 45];
    s.settings.sheetBand = [60, 60];
    const p = buildPlan(s, TODAY);
    const t = allTasks(p);
    const sheetAt = t.findIndex((x) => x.refId === 'm1-s1');
    const l2 = t.findIndex((x) => x.refId === 'm1-l2');
    const l7 = t.findIndex((x) => x.refId === 'm1-l7');
    expect(sheetAt).toBeGreaterThan(l2);
    expect(t[sheetAt].date <= t[l7].date).toBe(true); // does not wait for lecture 7
  });

  it('duplicate ids: unique task ids and a warning', () => {
    const s = state({ lectures: [lec('m1', 1), lec('m1', 2), lec('m1', 3)] });
    s.lectures.push({ ...s.lectures[0] });
    s.sheets = [sheet('m1', 1), sheet('m1', 1)];
    const p = buildPlan(s, TODAY);
    const ids = allTasks(p).map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(p.warnings.some((w) => /duplicate/i.test(w))).toBe(true);
    expect(allTasks(p).filter((t) => t.refId === 'm1-l1')).toHaveLength(1);
  });

  it('a lecture split within one day stays one block (no duplicate id)', () => {
    const s = state({ lectures: [lec('m1', 1, { durationMin: 1000 })], modules: [mod('m1', { playbackSpeed: 1, overhead: 0 })] });
    s.availability.weekly = flat(200);
    s.settings.lectureBand = [100, 150];
    const p = buildPlan(s, TODAY);
    for (const d of p.days) expect(d.tasks.filter((t) => t.refId === 'm1-l1').length).toBeLessThanOrEqual(1);
    expect(sum(allTasks(p).map((t) => t.minutes))).toBeCloseTo(1000, -1);
  });

  it('missing estimates are reported (no-estimate), warned about, and do not block sheets', () => {
    const s = state({ lectures: [lec('m1', 1, { durationMin: 0 }), lec('m1', 2, { durationMin: NaN })], sheets: [sheet('m1', 1, { afterLecture: 2, estMin: 60 }), sheet('m1', 2, { estMin: 0 })] });
    const p = buildPlan(s, TODAY);
    const ne = (p.unscheduled ?? []).filter((u) => u.reason === 'no-estimate').map((u) => u.refId).sort();
    expect(ne).toEqual(['m1-l1', 'm1-l2', 'm1-s2']);
    expect(p.warnings.some((w) => /no time estimate/i.test(w))).toBe(true);
    expect(allTasks(p).some((t) => t.refId === 'm1-s1')).toBe(true);
  });

  it('beyond the horizon: leftovers are listed with reason horizon and the plan is not on track', () => {
    const s = state({ lectures: Array.from({ length: 60 }, (_, i) => lec('m1', i + 1)), availability: { weekly: flat(60), overrides: {} } });
    const p = buildPlan(s, TODAY, { maxDays: 10 });
    const u = p.unscheduled ?? [];
    expect(u.length).toBeGreaterThan(0);
    expect(u.every((x) => x.reason === 'horizon')).toBe(true);
    expect(p.feasible).toBe(false);
    expect(p.modules[0].onTrack).toBe(false);
    expect(sum(allTasks(p).map((t) => t.minutes)) + sum(u.map((x) => x.remainingMin))).toBeCloseTo(p.totals.remainingMin, -1);
  });

  it('DST: dates stay consecutive and the weekly pattern follows the right weekday', () => {
    expect(new Date(2027, 2, 27, 12).getTimezoneOffset()).toBe(0); // the test really runs in Europe/London
    expect(new Date(2027, 2, 29, 12).getTimezoneOffset()).toBe(-60);
    const weekly = [100, 200, 200, 200, 200, 200, 300] as WeeklyMinutes; // Sundays 100
    for (const start of ['2026-10-23', '2027-03-26']) {
      const s = state({ lectures: Array.from({ length: 30 }, (_, i) => lec('m1', i + 1)), availability: { weekly, overrides: {} } });
      s.settings.startDate = start;
      const p = buildPlan(s, start);
      const sunday = p.days.find((d) => d.date === addDays(start, 2))!;
      expect(sunday.capacityMin).toBe(100);
      expect(p.days.find((d) => d.date === addDays(start, 3))!.capacityMin).toBe(200);
      expect(new Set(p.days.map((d) => d.date)).size).toBe(p.days.length);
      expect(diffDays(start, addDays(start, 7))).toBe(7);
    }
  });

  it('feasible is never shown with a shortfall (target in the past, tiny target, huge backlog)', () => {
    const cases: AppState[] = [];
    const a = state({ lectures: Array.from({ length: 6 }, (_, i) => lec('m1', i + 1)) });
    a.settings.startDate = addDays(TODAY, -60);
    a.settings.targetWeeks = 2;
    cases.push(a);
    const b = state({ lectures: Array.from({ length: 30 }, (_, i) => lec('m1', i + 1)) });
    b.settings.targetWeeks = 0.2;
    cases.push(b);
    cases.push(state({ lectures: Array.from({ length: 3000 }, (_, i) => lec('m1', i + 1)) }));
    for (const s of cases) {
      const p = buildPlan(s, TODAY);
      expect(p.feasible).toBe(false);
      expect(p.shortfallMin).toBeGreaterThan(0);
      expect(p.extraMinPerDayNeeded).toBeGreaterThan(0);
    }
  });
});

describe('minimum viable day pins (state.mvd)', () => {
  const base = () => {
    const s = state({ modules: [mod('a'), mod('b')], lectures: [...[1, 2, 3, 4].map((i) => lec('a', i)), ...[1, 2, 3, 4].map((i) => lec('b', i))] });
    s.sheets = [sheet('b', 1, { afterLecture: 1, estMin: 60 })];
    return s;
  };
  it('pinned tasks go first, in order, within the override; busy time is not taken off again', () => {
    const s = base();
    s.availability.overrides[TODAY] = 90;
    s.availability.busy = { [TODAY]: 200 };
    s.mvd = { date: TODAY, minutes: 90, taskIds: [`lecture:b-l1:${TODAY}`, `sheet:b-s1:${TODAY}`, `lecture:a-l1:${TODAY}`] };
    const p = buildPlan(s, TODAY);
    expect(p.days[0].capacityMin).toBe(90);
    expect(p.days[0].busyMin).toBeUndefined();
    const ids = p.days[0].tasks.map((t) => t.refId);
    expect(ids).toContain('b-l1');
    expect(ids).toContain('b-s1');
    expect(ids).not.toContain('a-l1'); // did not fit, and nothing smaller was squeezed in instead
    expect(sum(p.days[0].tasks.map((t) => t.minutes))).toBeLessThanOrEqual(90);
  });
  it('a pin that is no longer next in line (or done) is skipped; stale pins from another day are ignored', () => {
    const s = base();
    s.availability.overrides[TODAY] = 60;
    s.mvd = { date: TODAY, minutes: 60, taskIds: [`lecture:a-l3:${TODAY}`, `lecture:a-l1:${TODAY}`] };
    const p = buildPlan(s, TODAY);
    expect(p.days[0].tasks.map((t) => t.refId)).toEqual(['a-l1']);
    const stale = { ...s, mvd: { ...s.mvd!, date: addDays(TODAY, -1) } };
    expect(buildPlan(stale, TODAY).days[0].tasks.some((t) => t.refId === 'a-l1' || t.refId === 'b-l1')).toBe(true);
  });
});

describe('a kept plan (minimum-disruption replanning)', () => {
  const TOMORROW = addDays(TODAY, 1);
  const keep = (s: AppState, day = TODAY): AppState => ({ ...s, kept: keepPlan(s, buildPlan(s, day)) });
  /** Item -> its days from `from` on. */
  const daysOf = (p: Plan, from: string) => {
    const out = new Map<string, string>();
    for (const t of allTasks(p)) if (t.date >= from) out.set(`${t.kind}:${t.refId}`, `${out.get(`${t.kind}:${t.refId}`) ?? ''} ${t.date}`);
    return out;
  };
  const moved = (a: Plan, b: Plan, from: string) => {
    const now = daysOf(b, from);
    return [...daysOf(a, a.generatedFor)].filter(([k, d]) => now.has(k) && now.get(k) !== d).length;
  };
  // A kept day may be up to 5% over, or a few minutes on a short day; the minutes shown are trimmed to fit.
  const SLACK = 0.2;

  it('keeps every planning rule after a missed day, a lost evening, a new lecture and progress', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = keep(randomState(seed));
      const first = s.lectures.find((l) => !l.done);
      const cases: Record<string, [AppState, string]> = {
        unchanged: [s, TODAY],
        'missed day': [s, TOMORROW],
        'missed week': [s, addDays(TODAY, 7)],
        'lost evening': [{ ...s, availability: { ...s.availability, busy: { ...s.availability.busy, [TOMORROW]: 400 } } }, TODAY],
        'new lecture': [{ ...s, lectures: [...s.lectures, lec(s.modules[0].id, 3.5, { id: 'new' })] }, TODAY],
        progress: [{ ...s, lectures: s.lectures.map((l) => (l === first ? { ...l, done: true, watchedFraction: 1, doneAt: `${TODAY}T12:00:00Z` } : l)) }, TODAY],
      };
      for (const [name, [next, day]] of Object.entries(cases)) checkInvariants(next, buildPlan(next, day), `seed ${seed}, ${name}`, SLACK);
    }
  }, 60_000);

  it('settles: replanning the plan it made changes nothing', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const s = keep(randomState(seed));
      const next = keepPlan(s, buildPlan(s, TOMORROW));
      const again = keepPlan(s, buildPlan({ ...s, kept: next }, TOMORROW));
      const twice = keepPlan(s, buildPlan({ ...s, kept: again }, TOMORROW));
      expect(sameKeptPlan(again, twice), `seed ${seed}`).toBe(true);
    }
  }, 30_000);

  /** Four weeks of work in five modules, most days nearly full. */
  const busyMonth = () => {
    const modules = [1, 2, 3, 4, 5].map((m) => mod(`m${m}`, { overhead: 0.35 }));
    return keep(state({
      modules,
      lectures: modules.flatMap((m) => Array.from({ length: 22 }, (_, i) => lec(m.id, i + 1))),
      sheets: modules.flatMap((m) => Array.from({ length: 7 }, (_, k) => sheet(m.id, k + 1, { afterLecture: 3 * (k + 1), dueDate: k % 3 === 2 ? addDays(TODAY, 10 + 2 * k) : undefined }))),
      availability: { weekly: flat(400), overrides: {} },
    }));
  };

  it('moves little after a missed day, where starting again moves most of the plan', () => {
    const s = busyMonth();
    const plan = buildPlan(s, TODAY);
    const missed = plan.days[0].tasks.length;
    const steady = moved(plan, buildPlan(s, TOMORROW), TOMORROW);
    const fresh = moved(plan, buildPlan(s, TOMORROW, { fresh: true }), TOMORROW);
    expect(missed).toBeGreaterThan(3);
    expect(steady).toBeLessThanOrEqual(missed * 3);
    expect(fresh).toBeGreaterThan(steady * 3);
  });

  it('a day off moves that day and little else', () => {
    const s = busyMonth();
    const day = addDays(TODAY, 4);
    const plan = buildPlan(s, TODAY);
    const off = { ...s, availability: { ...s.availability, overrides: { [day]: 0 } } };
    const after = buildPlan(off, TODAY);
    expect(after.days.find((d) => d.date === day)!.tasks).toEqual([]);
    expect(moved(plan, after, TODAY)).toBeLessThanOrEqual(plan.days[4].tasks.length * 3);
  });

  it('starts again when the settings behind the plan change, for what-ifs, and when asked', () => {
    const s = keep(randomState(7));
    const same = (a: Plan, b: Plan) => expect(allTasks(a).map((t) => t.id)).toEqual(allTasks(b).map((t) => t.id));
    const { kept: _k, ...plain } = s;
    same(buildPlan(s, TOMORROW, { fresh: true }), buildPlan(plain, TOMORROW));
    same(buildPlan(s, TOMORROW, { settingsOverride: { targetWeeks: 9 } }), buildPlan(plain, TOMORROW, { settingsOverride: { targetWeeks: 9 } }));
    const longer = { ...s.settings, targetWeeks: s.settings.targetWeeks + 2 };
    same(buildPlan({ ...s, settings: longer }, TOMORROW), buildPlan({ ...plain, settings: longer }, TOMORROW));
  });

  it('on a short day keeps what was chosen for today and finds room for the rest', () => {
    const s = busyMonth();
    const plan = buildPlan(s, TODAY);
    const pick = plan.days[0].tasks[0];
    const short = { ...s, availability: { ...s.availability, overrides: { [TODAY]: 60 } }, mvd: { date: TODAY, minutes: 60, taskIds: [pick.id] } };
    const after = buildPlan(short, TODAY);
    expect(after.days[0].tasks.map((t) => t.refId)).toEqual([pick.refId]);
    checkInvariants(short, after, 'short day', SLACK);
    expect(moved(plan, after, TODAY)).toBeLessThanOrEqual(plan.days[0].tasks.length * 3);
  });

  it('starts again when the plan was made for a later day: the clock was wrong and is put right', () => {
    const s = busyMonth();
    const { kept: _k, ...plain } = s;
    const same = (a: Plan, b: Plan) => expect(allTasks(a).map((t) => t.id)).toEqual(allTasks(b).map((t) => t.id));
    for (const ahead of [1, 3, 20]) {
      const wrong = keep(s, addDays(TODAY, ahead));
      const right = buildPlan(wrong, TODAY);
      expect(right.days[0].date, `${ahead} days ahead`).toBe(TODAY);
      same(right, buildPlan(plain, TODAY));
      expect(sameKeptPlan(wrong.kept, keepPlan(s, right))).toBe(false); // and it is saved again
    }
  });

  it('starts again after weeks away, when nothing in the plan is still ahead', () => {
    const s = busyMonth();
    const { kept: _k, ...plain } = s;
    const back = addDays(TODAY, 60);
    expect(allTasks(buildPlan(s, back)).map((t) => t.id)).toEqual(allTasks(buildPlan(plain, back)).map((t) => t.id));
  });

  it('ignores a damaged saved plan', () => {
    const s = randomState(3);
    const key = keepPlan(s, buildPlan(s, TODAY)).key;
    for (const items of [undefined, [['lecture:nope', 'not a date', 5]], [['sheet:m1-s1', TODAY, NaN]]]) {
      const bad = { ...s, kept: { key, items } as unknown as AppState['kept'] };
      checkInvariants(bad, buildPlan(bad, TODAY), 'damaged', SLACK);
    }
  });
});

describe('taking something back', () => {
  const NOW = `${TODAY}T10:00:00.000Z`;
  /** What the dashboard does with a state: the plan on screen, kept and remembered (web/src/state/store.ts). */
  function dashboard(start: AppState) {
    let s = start;
    let seen: SeenPlans | null = null;
    const show = () => {
      for (let i = 0; i < 2; i++) ({ state: s, seen } = showPlan(seen, s, buildPlan(s, TODAY)));
      return buildPlan(s, TODAY);
    };
    return {
      show,
      get state() {
        return s;
      },
      change(fn: (s: AppState) => AppState) {
        s = recallPlan(seen, s, fn(s), TODAY);
        return show();
      },
      forget: () => (seen = null),
    };
  }
  const setDone = (id: string, done: boolean) => (s: AppState): AppState => ({
    ...s,
    lectures: s.lectures.map((l) => (l.id === id ? withLectureCompletion(l, done, 'app', NOW) : l)),
    sheets: s.sheets.map((x) => (x.id === id ? withSheetDone(x, done, NOW) : x)),
  });

  it('gives back exactly the plan there was: ticks, parts, days off, short days, settings (100 random states)', { timeout: 30_000 }, () => {
    for (let seed = 1; seed <= 100; seed++) {
      const r = rng(seed + 9000);
      const pick = <T,>(xs: T[]): T | undefined => xs[Math.floor(r() * xs.length)];
      const d = dashboard(randomState(seed));
      const first = d.show();
      const open = [...allTasks(first).map((t) => t.refId), ...d.state.lectures.filter((l) => !l.done).map((l) => l.id)];
      const changes: [string, (s: AppState) => AppState, (s: AppState) => AppState][] = [];
      // From today's list, from anywhere (Backlog), or half of a sheet.
      for (const id of [first.days[0]?.tasks[0]?.refId, pick(open), pick(open)]) if (id && !changes.some(([n]) => n === id)) changes.push([id, setDone(id, true), setDone(id, false)]);
      const part = pick(d.state.sheets.filter((x) => !x.done && !changes.some(([n]) => n === x.id)));
      const share = (p?: number) => (s: AppState) => ({ ...s, sheets: s.sheets.map((x) => (x.id === part!.id ? { ...x, progress: p ?? part!.progress } : x)) });
      if (part) changes.push(['part', share(part.progress + 0.3), share()]);
      const av = d.state.availability;
      const off = addDays(TODAY, Math.floor(r() * 8));
      changes.push(['day off', (s) => ({ ...s, availability: { ...s.availability, overrides: { ...s.availability.overrides, [off]: 0 } } }), (s) => ({ ...s, availability: { ...av } })]);
      const weeks = d.state.settings.targetWeeks;
      changes.push(['target', (s) => ({ ...s, settings: { ...s.settings, targetWeeks: weeks + 1 } }), (s) => ({ ...s, settings: { ...s.settings, targetWeeks: weeks } })]);
      changes.sort(() => r() - 0.5);
      // Done one after another and taken back in the opposite order: every plan on the way back is one already seen.
      const plans = [first];
      for (const [, go] of changes) plans.push(d.change(go));
      for (const [name, , back] of [...changes].reverse()) {
        plans.pop();
        expect(d.change(back), `seed ${seed}: ${name}`).toEqual(plans[plans.length - 1]);
      }
    }
  });

  it("un-ticked in any order, even the next time the app is opened, today's work goes back where it was", { timeout: 30_000 }, () => {
    let checked = 0;
    const different: number[] = [];
    for (let seed = 1; seed <= 120; seed++) {
      const r = rng(seed + 500);
      const d = dashboard(randomState(seed));
      const first = d.show();
      const today = first.days[0]?.date === TODAY ? first.days[0].tasks.filter((t) => !t.isPartial).map((t) => t.refId) : [];
      if (today.length < 2) continue;
      checked++;
      for (const id of today) d.change(setDone(id, true));
      for (const id of [...today].sort(() => r() - 0.5)) {
        d.forget();
        d.change(setDone(id, false));
      }
      const order = (p: Plan) => p.days[0].tasks.map((t) => t.refId);
      if (order(d.show()).join() !== order(first).join()) different.push(seed);
    }
    expect(different).toEqual([]);
    expect(checked).toBeGreaterThan(60);
  });
});
