import { describe, it, expect } from 'vitest';
import {
  addDays,
  buildPlan,
  capacityFor,
  diffDays,
  sampleState,
  sumCapacity,
  type AppState,
  type Lecture,
  type Module,
  type Plan,
  type PlanTask,
  type ProblemSheet,
} from '../src';

const TODAY = '2026-12-18'; // a Friday
const TOMORROW = '2026-12-19';
const FLAT = (n: number) => [n, n, n, n, n, n, n] as AppState['availability']['weekly'];

interface MkOpts {
  modules?: number;
  lectures?: number; // per module
  durationMin?: number;
  speed?: number;
  overhead?: number;
  sheetEvery?: number; // sheet after every k lectures (0 = none)
  sheetMin?: number;
  weekly?: AppState['availability']['weekly'];
  targetWeeks?: number;
  bufferDays?: number;
}

/** Hand-made state. Each lecture costs durationMin / speed * (1 + overhead) minutes (default 60/2*1.5 = 45). */
function mk(o: MkOpts = {}): AppState {
  const n = o.modules ?? 1;
  const modules: Module[] = [];
  const lectures: Lecture[] = [];
  const sheets: ProblemSheet[] = [];
  for (let m = 1; m <= n; m++) {
    const id = `m${m}`;
    modules.push({ id, name: `Mod ${m}`, color: '#8B9CF7', priority: 2, playbackSpeed: o.speed ?? 2, overhead: o.overhead ?? 0.5 });
    for (let i = 1; i <= (o.lectures ?? 10); i++) {
      lectures.push({ id: `${id}-l${i}`, moduleId: id, index: i, title: `L${i}`, durationMin: o.durationMin ?? 60, watchedFraction: 0, done: false, source: 'manual' });
    }
    const every = o.sheetEvery ?? 0;
    if (every > 0) {
      for (let k = 1; k <= Math.floor((o.lectures ?? 10) / every); k++) {
        sheets.push({ id: `${id}-s${k}`, moduleId: id, title: `S${k}`, estMin: o.sheetMin ?? 120, afterLecture: k * every, progress: 0, done: false, source: 'manual' });
      }
    }
  }
  return {
    version: 1,
    modules,
    lectures,
    sheets,
    availability: { weekly: o.weekly ?? FLAT(540), overrides: {} },
    settings: {
      startDate: TODAY,
      targetWeeks: o.targetWeeks ?? 4,
      lectureBand: [240, 300],
      sheetBand: [180, 240],
      minChunkMin: 30,
      bufferDays: o.bufferDays ?? 1,
    },
    sessions: [],
  };
}

const allTasks = (p: Plan): PlanTask[] => p.days.flatMap((d) => d.tasks);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const planned = (p: Plan) => sum(allTasks(p).map((t) => t.minutes));
const dayIdx = (p: Plan, date: string) => p.days.findIndex((d) => d.date === date);
const localAt = (date: string, h: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, h, 0, 0).toISOString();
};
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** Position (day index, task index) of the last task of a lecture, or null if none. */
function lastLecturePos(p: Plan, id: string): [number, number] | null {
  let pos: [number, number] | null = null;
  p.days.forEach((d, di) => d.tasks.forEach((t, ti) => { if (t.kind === 'lecture' && t.refId === id) pos = [di, ti]; }));
  return pos;
}

describe('capacity helpers', () => {
  const weekly = [0, 100, 200, 300, 400, 500, 600] as AppState['availability']['weekly'];
  it('capacityFor uses weekday pattern and overrides; clamps negatives', () => {
    expect(capacityFor('2026-12-18', weekly, {})).toBe(500); // Friday
    expect(capacityFor('2026-12-20', weekly, {})).toBe(0); // Sunday
    expect(capacityFor('2026-12-18', weekly, { '2026-12-18': 0 })).toBe(0);
    expect(capacityFor('2026-12-18', weekly, { '2026-12-18': 90 })).toBe(90);
    expect(capacityFor('2026-12-18', weekly, { '2026-12-18': -5 })).toBe(0);
  });
  it('sumCapacity is inclusive of both ends', () => {
    expect(sumCapacity('2026-12-18', '2026-12-20', weekly, {})).toBe(500 + 600 + 0);
    expect(sumCapacity('2026-12-18', '2026-12-18', weekly, {})).toBe(500);
    expect(sumCapacity('2026-12-19', '2026-12-18', weekly, {})).toBe(0);
    expect(sumCapacity('2026-12-18', '2026-12-20', weekly, { '2026-12-19': 10 })).toBe(510);
  });
});

describe('1. capacity respected', () => {
  const checkCaps = (p: Plan) => {
    for (const d of p.days) {
      const total = sum(d.tasks.map((t) => t.minutes));
      expect(total, `day ${d.date}`).toBeLessThanOrEqual(d.capacityMin + 15 + d.tasks.length / 2);
      expect(d.lectureMin + d.sheetMin).toBe(total);
    }
  };

  it('sample state', () => {
    checkCaps(buildPlan(sampleState(TODAY), TODAY));
  });

  it('infeasible state still respects capacity', () => {
    checkCaps(buildPlan(mk({ modules: 3, lectures: 30, sheetEvery: 3, targetWeeks: 1 }), TODAY));
  });

  it('days with zero capacity (weekly 0 or override 0) are empty', () => {
    const s = mk({ modules: 2, lectures: 12, sheetEvery: 3, weekly: [0, 540, 540, 540, 540, 540, 300] });
    s.availability.overrides = { [addDays(TODAY, 3)]: 0, [addDays(TODAY, 4)]: 0 };
    const p = buildPlan(s, TODAY);
    checkCaps(p);
    const zero = p.days.filter((d) => d.capacityMin === 0);
    expect(zero.length).toBeGreaterThanOrEqual(3);
    for (const d of zero) expect(d.tasks, d.date).toEqual([]);
  });

  it('zero-capacity day 0 holds only completed-today items', () => {
    const s = mk({ modules: 1, lectures: 8 });
    s.availability.overrides = { [TODAY]: 0 };
    s.lectures[0].done = true;
    s.lectures[0].watchedFraction = 1;
    s.lectures[0].doneAt = localAt(TODAY, 10);
    const p = buildPlan(s, TODAY);
    expect(p.days[0].capacityMin).toBe(0);
    expect(p.days[0].tasks.map((t) => t.refId)).toEqual(['m1-l1']);
    for (const d of p.days.slice(1)) if (d.capacityMin === 0) expect(d.tasks).toEqual([]);
  });
});

describe('days shorter than the shortest block', () => {
  it('a little every day is still a plan, and it all gets done', () => {
    for (const [weekly, minChunkMin] of [[FLAT(20), 30], [FLAT(45), 60], [[0, 25, 0, 25, 0, 25, 0], 30]] as const) {
      const s = mk({ modules: 2, lectures: 4, sheetEvery: 2, sheetMin: 60, weekly: [...weekly] as AppState['availability']['weekly'], targetWeeks: 20 });
      s.settings.minChunkMin = minChunkMin;
      const p = buildPlan(s, TODAY);
      expect(p.finishDate, `${weekly}`).not.toBeNull();
      expect(p.unscheduled, `${weekly}`).toEqual([]);
      for (const d of p.days) expect(sum(d.tasks.map((t) => t.minutes)), d.date).toBeLessThanOrEqual(d.capacityMin + 1);
    }
  });

  it('with longer days in the week, a short one is left alone as before', () => {
    const p = buildPlan(mk({ lectures: 6, weekly: [20, 240, 240, 240, 240, 240, 240] }), TODAY);
    for (const d of p.days) if (d.capacityMin === 20) expect(d.tasks).toEqual([]);
  });
});

describe('2. sheets come after their prerequisite lecture', () => {
  const check = (s: AppState) => {
    const p = buildPlan(s, TODAY);
    let sheetTasks = 0;
    p.days.forEach((d, di) => {
      for (const [ti, t] of d.tasks.entries()) {
        if (t.kind !== 'sheet') continue;
        sheetTasks++;
        const sh = s.sheets.find((x) => x.id === t.refId)!;
        if (!sh.afterLecture) continue;
        const lec = s.lectures.find((l) => l.moduleId === sh.moduleId && l.index === sh.afterLecture)!;
        if (lec.done) continue;
        const pos = lastLecturePos(p, lec.id);
        expect(pos, `${sh.id} needs ${lec.id} planned`).not.toBeNull();
        const [ld, lt] = pos!;
        expect(ld, `${sh.id} on ${d.date}`).toBeLessThanOrEqual(di);
        if (ld === di) expect(lt).toBeLessThan(ti);
      }
    });
    expect(sheetTasks).toBeGreaterThan(0);
  };
  it('hand-made state', () => check(mk({ modules: 2, lectures: 12, sheetEvery: 3 })));
  it('sample state', () => check(sampleState(TODAY)));
  it('hand-made state with a tight target (stretched days)', () => check(mk({ modules: 3, lectures: 12, sheetEvery: 2, targetWeeks: 1 })));
});

describe('3. comfort band with slack', () => {
  it('lecture minutes per full day hover near the lower band end', () => {
    const s = mk({ modules: 3, lectures: 12, targetWeeks: 8 });
    // Sheets available from the start (no prerequisite), so unused sheet budget does not spill into lectures.
    for (const m of s.modules) {
      s.sheets.push({ id: `${m.id}-free`, moduleId: m.id, title: 'Free', estMin: 400, progress: 0, done: false, source: 'manual' });
    }
    const lecMin = 45;
    const p = buildPlan(s, TODAY);
    expect(p.feasible).toBe(true);
    expect(p.finishDate).not.toBeNull();
    expect(diffDays(p.finishDate!, p.targetDate)).toBeGreaterThanOrEqual(0);
    const [L0, L1] = s.settings.lectureBand;
    const full = p.days.slice(0, -1).filter((d) => d.lectureMin > 0);
    expect(full.length).toBeGreaterThanOrEqual(3);
    for (const d of full) {
      expect(d.lectureMin, d.date).toBeLessThanOrEqual(L1 + lecMin);
      expect(d.lectureMin, d.date).toBeLessThanOrEqual(L0 + lecMin);
      expect(d.lectureMin, d.date).toBeGreaterThanOrEqual(L0 - lecMin);
    }
  });
});

describe('4. infeasible target', () => {
  const s = mk({ modules: 3, lectures: 30, sheetEvery: 3, sheetMin: 150, targetWeeks: 1 });
  const p = buildPlan(s, TODAY);
  it('is flagged infeasible with a shortfall and extra minutes needed', () => {
    expect(p.feasible).toBe(false);
    expect(p.finishDate === null || diffDays(p.targetDate, p.finishDate) > 0).toBe(true);
    expect(p.shortfallMin).toBeGreaterThan(0);
    expect(p.extraMinPerDayNeeded).toBeGreaterThan(0);
    expect(p.loadFactor).toBeGreaterThan(1);
  });
  it('days before the target stretch beyond the bands towards full capacity', () => {
    const before = p.days.filter((d) => !d.overTarget && d.capacityMin > 0);
    expect(before.length).toBeGreaterThanOrEqual(5);
    for (const d of before) {
      expect(d.lectureMin + d.sheetMin, d.date).toBeGreaterThanOrEqual(d.capacityMin * 0.9);
    }
    // stretched past the combined bands (240+180=420 at the low end)
    expect(Math.max(...before.map((d) => d.lectureMin + d.sheetMin))).toBeGreaterThan(480);
  });
  it('days after the target are flagged overTarget and used fully', () => {
    const over = p.days.filter((d) => d.overTarget);
    expect(over.length).toBeGreaterThan(0);
    for (const d of over.slice(0, -1)) expect(d.lectureMin + d.sheetMin).toBeGreaterThanOrEqual(d.capacityMin * 0.9);
  });
  it('sample state with a 1 week target is infeasible too', () => {
    const q = buildPlan(sampleState(TODAY), TODAY, { settingsOverride: { targetWeeks: 1 } });
    expect(q.feasible).toBe(false);
    expect(q.shortfallMin).toBeGreaterThan(0);
  });
});

describe('5. missed days roll forward', () => {
  it('planning from tomorrow with no work done loses nothing', () => {
    const s = mk({ modules: 3, lectures: 10, sheetEvery: 5, targetWeeks: 6 });
    const a = buildPlan(s, TODAY);
    const b = buildPlan(s, TOMORROW);
    expect(b.totals.remainingMin).toBe(a.totals.remainingMin);
    const na = allTasks(a).length;
    const nb = allTasks(b).length;
    expect(Math.abs(planned(a) - planned(b))).toBeLessThanOrEqual(Math.max(na, nb));
    expect(Math.abs(planned(a) - a.totals.remainingMin)).toBeLessThanOrEqual(na);
    expect(b.days[0].date).toBe(TOMORROW);
    expect(b.generatedFor).toBe(TOMORROW);
  });
  it('works for the sample state', () => {
    const s = sampleState(TODAY);
    const a = buildPlan(s, TODAY);
    const b = buildPlan(s, TOMORROW);
    expect(Math.abs(planned(a) - planned(b))).toBeLessThanOrEqual(allTasks(a).length + allTasks(b).length);
  });
  it('a plan built after the target date warns and still plans everything', () => {
    const s = mk({ lectures: 6, targetWeeks: 1 });
    const p = buildPlan(s, addDays(TODAY, 20));
    expect(p.warnings.some((w) => /target date has passed/i.test(w))).toBe(true);
    expect(Math.abs(planned(p) - p.totals.remainingMin)).toBeLessThanOrEqual(allTasks(p).length);
  });
});

describe('6. completed today stays on today', () => {
  it('ticking a lecture keeps it on day 0 without growing the day', () => {
    const s = mk({ modules: 2, lectures: 10, sheetEvery: 5, targetWeeks: 4 });
    const before = buildPlan(s, TODAY);
    const first = before.days[0].tasks.find((t) => t.kind === 'lecture')!;
    const l = s.lectures.find((x) => x.id === first.refId)!;
    l.done = true;
    l.watchedFraction = 1;
    l.doneAt = localAt(TODAY, 10);
    const after = buildPlan(s, TODAY);
    const t = after.days[0].tasks.find((x) => x.refId === l.id);
    expect(t).toBeDefined();
    expect(t!.id).toBe(`lecture:${l.id}:${TODAY}`);
    const m0 = sum(before.days[0].tasks.map((x) => x.minutes));
    const m1 = sum(after.days[0].tasks.map((x) => x.minutes));
    expect(m1).toBeLessThanOrEqual(m0 + 5);
    // not planned again on later days
    expect(allTasks(after).filter((x) => x.refId === l.id)).toHaveLength(1);
    expect(after.totals.remainingLectureMin).toBeLessThan(before.totals.remainingLectureMin);
  });
  it('a sheet done today also stays on day 0', () => {
    const s = mk({ modules: 1, lectures: 6, sheetEvery: 3 });
    s.lectures.slice(0, 3).forEach((l) => { l.done = true; l.watchedFraction = 1; l.doneAt = '2026-12-01T10:00:00'; });
    s.sheets[0].done = true;
    s.sheets[0].progress = 1;
    s.sheets[0].doneAt = localAt(TODAY, 10);
    const p = buildPlan(s, TODAY);
    expect(p.days[0].tasks.some((t) => t.kind === 'sheet' && t.refId === s.sheets[0].id)).toBe(true);
    expect(allTasks(p).filter((t) => t.refId === s.sheets[0].id)).toHaveLength(1);
  });
  it('work done on an earlier day is not shown', () => {
    const s = mk({ lectures: 4 });
    s.lectures[0].done = true;
    s.lectures[0].watchedFraction = 1;
    s.lectures[0].doneAt = localAt(addDays(TODAY, -1), 10);
    const p = buildPlan(s, TODAY);
    expect(allTasks(p).some((t) => t.refId === s.lectures[0].id)).toBe(false);
  });
});

describe('7. what-ifs', () => {
  it('a higher playback speed reduces remaining minutes and does not delay the finish', () => {
    const s = mk({ modules: 2, lectures: 15, sheetEvery: 5, targetWeeks: 3 });
    const base = buildPlan(s, TODAY);
    const fast = buildPlan(s, TODAY, { speedOverride: { m1: 3 } });
    expect(fast.totals.remainingLectureMin).toBeLessThan(base.totals.remainingLectureMin);
    expect(fast.totals.remainingMin).toBeLessThan(base.totals.remainingMin);
    expect(fast.finishDate! <= base.finishDate!).toBe(true);
    const m1 = (p: Plan) => p.modules.find((m) => m.moduleId === 'm1')!;
    expect(m1(fast).remainingLectureMin).toBeLessThan(m1(base).remainingLectureMin);
    expect(fast.modules.find((m) => m.moduleId === 'm2')!.remainingLectureMin).toBe(base.modules.find((m) => m.moduleId === 'm2')!.remainingLectureMin);
  });
  it('speed override on the sample state', () => {
    const s = sampleState(TODAY);
    const base = buildPlan(s, TODAY);
    const fast = buildPlan(s, TODAY, { speedOverride: { 'sample-m1': 3, 'sample-m2': 3 } });
    expect(fast.totals.remainingLectureMin).toBeLessThan(base.totals.remainingLectureMin);
    expect(fast.finishDate! <= base.finishDate!).toBe(true);
  });
  it('settingsOverride changes the returned plan but never the state', () => {
    const s = sampleState(TODAY);
    const snapshot = clone(s);
    const base = buildPlan(s, TODAY);
    const longer = buildPlan(s, TODAY, { settingsOverride: { targetWeeks: 6 }, speedOverride: { m1: 2.5 }, weeklyOverride: FLAT(300) });
    expect(s).toEqual(snapshot);
    expect(longer.targetDate).not.toBe(base.targetDate);
    expect(longer.targetDate).toBe(addDays(TODAY, 6 * 7 - 1));
    expect(base.targetDate).toBe(addDays(TODAY, 3 * 7 - 1));
    expect(s.settings.targetWeeks).toBe(3);
  });
  it('weeklyOverride changes capacity', () => {
    const s = mk({ lectures: 10 });
    const a = buildPlan(s, TODAY);
    const b = buildPlan(s, TODAY, { weeklyOverride: FLAT(100) });
    expect(b.totals.capacityToTargetMin).toBeLessThan(a.totals.capacityToTargetMin);
  });
});

describe('8. modules interleave', () => {
  const s = mk({ modules: 3, lectures: 10, targetWeeks: 4 });
  const p = buildPlan(s, TODAY);
  it('the first 3 days contain lectures from all modules', () => {
    const mids = new Set(p.days.slice(0, 3).flatMap((d) => d.tasks.filter((t) => t.kind === 'lecture').map((t) => t.moduleId)));
    expect(mids).toEqual(new Set(['m1', 'm2', 'm3']));
  });
  it('lectures within a module are planned in index order across the whole plan', () => {
    for (const m of s.modules) {
      const idx = allTasks(p)
        .filter((t) => t.kind === 'lecture' && t.moduleId === m.id)
        .map((t) => s.lectures.find((l) => l.id === t.refId)!.index);
      expect(idx.length).toBeGreaterThan(0);
      expect(idx).toEqual([...idx].sort((a, b) => a - b));
      expect(new Set(idx).size).toBe(10);
    }
  });
  it('modules finish around the same time', () => {
    const fins = p.modules.map((m) => m.finishDate!);
    const spread = diffDays(fins.slice().sort()[0], fins.slice().sort()[2]);
    expect(spread).toBeLessThanOrEqual(2);
  });
  it('higher priority modules get scheduled earlier', () => {
    const q = mk({ modules: 2, lectures: 10 });
    q.modules[1].priority = 3;
    const pp = buildPlan(q, TODAY);
    const first = pp.days[0].tasks.find((t) => t.kind === 'lecture')!;
    expect(first.moduleId).toBe('m2');
  });
  it('archived modules are ignored', () => {
    const q = mk({ modules: 2, lectures: 5 });
    q.modules[1].archived = true;
    const pp = buildPlan(q, TODAY);
    expect(allTasks(pp).every((t) => t.moduleId === 'm1')).toBe(true);
    expect(pp.modules).toHaveLength(1);
  });
});

describe('9. due dates', () => {
  // Two modules; m1 has a sheet needing lecture 8.
  const base = () => {
    const s = mk({ modules: 2, lectures: 10, targetWeeks: 4 });
    s.sheets.push({ id: 'dated', moduleId: 'm1', title: 'Dated', estMin: 90, afterLecture: 8, progress: 0, done: false, source: 'manual' });
    return s;
  };
  it('a sheet due in 3 days pulls its prerequisite lectures forward', () => {
    const undated = base();
    const dated = base();
    for (const x of [undated, dated]) {
      x.settings.lectureBand = [90, 120];
      x.settings.sheetBand = [45, 60];
    }
    dated.sheets[0].dueDate = addDays(TODAY, 3);
    const pu = buildPlan(undated, TODAY);
    const pd = buildPlan(dated, TODAY);
    const doneDay = (p: Plan) => lastLecturePos(p, 'm1-l8')![0];
    expect(doneDay(pd)).toBeLessThan(doneDay(pu));
    const sheetDay = (p: Plan) => p.days.findIndex((d) => d.tasks.some((t) => t.refId === 'dated'));
    expect(sheetDay(pd)).toBeLessThanOrEqual(sheetDay(pu));
  });
  it('sheets planned after their due date are flagged late with a warning', () => {
    const s = mk({ modules: 1, lectures: 30 });
    s.sheets.push({ id: 'tight', moduleId: 'm1', title: 'Tight', estMin: 90, afterLecture: 30, dueDate: addDays(TODAY, 1), progress: 0, done: false, source: 'manual' });
    const p = buildPlan(s, TODAY);
    const ts = allTasks(p).filter((t) => t.refId === 'tight');
    expect(ts.length).toBeGreaterThan(0);
    const late = ts.filter((t) => diffDays(s.sheets[0].dueDate!, t.date) > 0);
    expect(late.length).toBeGreaterThan(0);
    for (const t of late) expect(t.late).toBe(true);
    for (const t of ts.filter((x) => diffDays(s.sheets[0].dueDate!, x.date) <= 0)) expect(t.late).toBeFalsy();
    expect(p.warnings.some((w) => /due date/i.test(w) && /Tight/.test(w))).toBe(true);
  });
  it('a comfortably dated sheet produces no late flag or warning', () => {
    const s = mk({ modules: 1, lectures: 4 });
    s.sheets.push({ id: 'ok', moduleId: 'm1', title: 'Fine', estMin: 60, afterLecture: 2, dueDate: addDays(TODAY, 20), progress: 0, done: false, source: 'manual' });
    const p = buildPlan(s, TODAY);
    expect(allTasks(p).some((t) => t.late)).toBe(false);
    expect(p.warnings.some((w) => /due date/i.test(w))).toBe(false);
  });
});

describe('10. partially watched lecture', () => {
  it('plans about half the minutes', () => {
    const s = mk({ lectures: 1 });
    const full = buildPlan(s, TODAY);
    s.lectures[0].watchedFraction = 0.5;
    const half = buildPlan(s, TODAY);
    expect(allTasks(full)).toHaveLength(1);
    expect(allTasks(half)).toHaveLength(1);
    expect(Math.abs(allTasks(half)[0].minutes - allTasks(full)[0].minutes / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(half.totals.remainingLectureMin - full.totals.remainingLectureMin / 2)).toBeLessThanOrEqual(1);
  });
  it('a fully watched but not done lecture plans nothing yet still unlocks its sheet', () => {
    const s = mk({ lectures: 2 });
    s.lectures[0].watchedFraction = 1;
    s.sheets.push({ id: 'sh', moduleId: 'm1', title: 'Sh', estMin: 60, afterLecture: 1, progress: 0, done: false, source: 'manual' });
    const p = buildPlan(s, TODAY);
    expect(allTasks(p).some((t) => t.refId === 'm1-l1')).toBe(false);
    expect(p.days[0].tasks.some((t) => t.refId === 'sh')).toBe(true);
  });
});

describe('11. degenerate states', () => {
  it('empty state', () => {
    const s = mk({ modules: 0 });
    const p = buildPlan(s, TODAY);
    expect(p.days).toEqual([]);
    expect(p.feasible).toBe(true);
    expect(p.finishDate).toBeNull();
    expect(p.loadFactor).toBe(0);
    expect(p.shortfallMin).toBe(0);
    expect(p.modules).toEqual([]);
  });
  it('everything done', () => {
    const s = mk({ lectures: 3 });
    s.lectures.forEach((l) => { l.done = true; l.watchedFraction = 1; l.doneAt = '2026-11-01T10:00:00'; });
    const p = buildPlan(s, TODAY);
    expect(p.feasible).toBe(true);
    expect(p.finishDate).toBeNull();
    expect(p.totals.remainingMin).toBe(0);
  });
  it('no availability at all warns, terminates and respects maxDays', () => {
    const s = mk({ modules: 2, lectures: 8, sheetEvery: 4, weekly: FLAT(0) });
    for (const maxDays of [180, 30]) {
      const p = buildPlan(s, TODAY, { maxDays });
      expect(p.warnings.some((w) => /no study time/i.test(w))).toBe(true);
      expect(p.days.length).toBeLessThanOrEqual(maxDays);
      expect(p.feasible).toBe(false);
      expect(p.finishDate).toBeNull();
      expect(p.loadFactor).toBe(99);
      expect(allTasks(p)).toEqual([]);
      expect(p.warnings.some((w) => new RegExp(`${maxDays} days`).test(w))).toBe(true);
    }
  });
  it('maxDays truncates a long plan and reports it', () => {
    const s = mk({ modules: 1, lectures: 100, weekly: FLAT(60) });
    const p = buildPlan(s, TODAY, { maxDays: 10 });
    expect(p.days.length).toBeLessThanOrEqual(10);
    expect(p.feasible).toBe(false);
    expect(p.finishDate).toBeNull();
    expect(p.warnings.some((w) => /not everything fits/i.test(w))).toBe(true);
  });
  it('a sheet whose prerequisite lecture is missing from the backlog does not hang', () => {
    const s = mk({ lectures: 2 });
    s.lectures.forEach((l) => { l.done = true; l.watchedFraction = 1; l.doneAt = '2026-11-01T10:00:00'; });
    s.sheets.push({ id: 'x', moduleId: 'm1', title: 'X', estMin: 60, afterLecture: 99, progress: 0, done: false, source: 'manual' });
    const p = buildPlan(s, TODAY);
    // afterLecture is clamped to the module's last lecture, which is done, so it is plannable
    expect(allTasks(p).some((t) => t.refId === 'x')).toBe(true);
  });
  it('a single lecture longer than the day is split across days', () => {
    const s = mk({ lectures: 1, durationMin: 1000, speed: 1, overhead: 0, weekly: FLAT(200) });
    s.settings.lectureBand = [100, 150];
    const p = buildPlan(s, TODAY);
    const ts = allTasks(p);
    expect(ts.length).toBeGreaterThan(1);
    expect(Math.abs(planned(p) - 1000)).toBeLessThanOrEqual(ts.length);
    expect(Math.abs(sum(ts.map((t) => t.fraction)) - 1)).toBeLessThan(0.01);
    expect(ts.slice(0, -1).every((t) => t.isPartial)).toBe(true);
  });
});

describe('12. task invariants', () => {
  const cases: Record<string, () => [AppState, Plan]> = {
    sample: () => { const s = sampleState(TODAY); return [s, buildPlan(s, TODAY)]; },
    infeasible: () => { const s = mk({ modules: 3, lectures: 25, sheetEvery: 3, targetWeeks: 1 }); return [s, buildPlan(s, TODAY)]; },
    slack: () => { const s = mk({ modules: 2, lectures: 8, sheetEvery: 4, targetWeeks: 8 }); return [s, buildPlan(s, TODAY)]; },
  };
  for (const [name, make] of Object.entries(cases)) {
    describe(name, () => {
      const [, p] = make();
      const tasks = allTasks(p);
      it('has tasks', () => expect(tasks.length).toBeGreaterThan(0));
      it('ids are unique and equal kind:refId:date', () => {
        expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length);
        for (const t of tasks) expect(t.id).toBe(`${t.kind}:${t.refId}:${t.date}`);
      });
      it('minutes are positive integers and fractions are in (0,1]', () => {
        for (const t of tasks) {
          expect(Number.isInteger(t.minutes), t.id).toBe(true);
          expect(t.minutes, t.id).toBeGreaterThan(0);
          expect(t.fraction, t.id).toBeGreaterThan(0);
          expect(t.fraction, t.id).toBeLessThanOrEqual(1);
        }
      });
      it('task dates match their day, days are consecutive from today', () => {
        p.days.forEach((d, i) => {
          expect(d.date).toBe(addDays(TODAY, i));
          for (const t of d.tasks) expect(t.date).toBe(d.date);
        });
      });
      it('lecture/sheet minute subtotals match tasks; lectures precede sheets in a day', () => {
        for (const d of p.days) {
          expect(d.lectureMin).toBe(sum(d.tasks.filter((t) => t.kind === 'lecture').map((t) => t.minutes)));
          expect(d.sheetMin).toBe(sum(d.tasks.filter((t) => t.kind === 'sheet').map((t) => t.minutes)));
          const firstSheet = d.tasks.findIndex((t) => t.kind === 'sheet');
          if (firstSheet >= 0) expect(d.tasks.slice(firstSheet).every((t) => t.kind === 'sheet')).toBe(true);
        }
      });
      it('overTarget flags days after the target', () => {
        for (const d of p.days) expect(d.overTarget).toBe(diffDays(p.targetDate, d.date) > 0);
      });
      it('every remaining item is fully covered by its fractions when the plan finishes', () => {
        if (p.finishDate === null) return;
        const byRef = new Map<string, number>();
        for (const t of tasks) byRef.set(t.refId, (byRef.get(t.refId) ?? 0) + t.fraction);
        for (const [ref, f] of byRef) expect(f, ref).toBeGreaterThan(0.97);
      });
    });
  }

  it('planned minutes add up to the remaining minutes when the plan finishes', () => {
    const p = buildPlan(sampleState(TODAY), TODAY);
    expect(p.finishDate).not.toBeNull();
    expect(Math.abs(planned(p) - p.totals.remainingMin)).toBeLessThanOrEqual(allTasks(p).length);
  });

  it('module forecasts are consistent with the plan', () => {
    const s = sampleState(TODAY);
    const p = buildPlan(s, TODAY);
    for (const f of p.modules) {
      const m = s.modules.find((x) => x.id === f.moduleId)!;
      const ls = s.lectures.filter((l) => l.moduleId === m.id);
      expect(f.totalLectures).toBe(ls.length);
      expect(f.doneLectures + f.remainingLectures).toBe(ls.length);
      const last = [...allTasks(p)].reverse().find((t) => t.moduleId === m.id);
      expect(f.finishDate).toBe(last?.date ?? null);
    }
    expect(p.finishDate).toBe(p.modules.map((m) => m.finishDate!).sort().at(-1));
  });

  it('is deterministic and does not mutate the state', () => {
    const s = sampleState(TODAY);
    const snap = clone(s);
    const a = buildPlan(s, TODAY);
    const b = buildPlan(s, TODAY);
    expect(a).toEqual(b);
    expect(s).toEqual(snap);
  });

  it('sample state is feasible-ish and has a sane load factor', () => {
    const p = buildPlan(sampleState(TODAY), TODAY);
    expect(p.targetDate).toBe(addDays(TODAY, 3 * 7 - 1));
    expect(p.loadFactor).toBeGreaterThan(0);
    expect(p.totals.capacityToTargetMin).toBeGreaterThan(0);
  });
});

describe('leftovers of under half a minute', () => {
  // Part-done sheets whose blocks end a few seconds short. Those seconds used to add up across sheets and
  // read as work nobody could plan: "does not fit", no finish date, and a warning about missing lectures.
  it.each([
    [71, [[146, 0.91], [104, 0.44], [105, 0.86], [100, 0.16], [125, 0.65]]],
    [110, [[131, 0.15], [145, 0.25], [118, 0.8], [129, 0.2], [58, 0.61], [106, 0.33]]],
  ])('never turn a plan that fits into "does not fit" (%i min a day)', (minutes, sheets) => {
    const st = mk({ modules: 1, lectures: 0, targetWeeks: 8, weekly: FLAT(minutes) });
    st.sheets = sheets.map(([estMin, progress], i) => ({ id: `s${i}`, moduleId: 'm1', title: `S${i}`, estMin, progress, done: false, source: 'manual' }));
    const p = buildPlan(st, TODAY);
    expect(p).toMatchObject({ unscheduled: [], warnings: [], feasible: true, shortfallMin: 0 });
    expect(p.finishDate).not.toBeNull();
  });
});
