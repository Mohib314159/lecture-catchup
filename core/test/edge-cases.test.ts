import { describe, it, expect } from 'vitest';
import { buildPlan, addDays, migrateState, computeVelocity, nextPlannedTask } from '../src';
import { SCHEMA_VERSION, type AppState } from '../src/types';
import { TODAY, mkLecture, mkModule, mkSheet, mkState, withLectures, clone, allTasks, sum, randomState, flat } from './helpers/fixtures';

const lecIds = (s: AppState) => s.lectures.map((l) => l.id);

describe('scheduler edge cases', () => {
  it('no study capacity at all: nothing scheduled, infeasible, warns, no crash', () => {
    const s = withLectures(5);
    s.availability.weekly = flat(0);
    const p = buildPlan(s, TODAY);
    expect(allTasks(p).filter((t) => !t.id.startsWith('x'))).toHaveLength(0);
    expect(p.feasible).toBe(false);
    expect(p.shortfallMin).toBeGreaterThan(0);
    expect(p.warnings.length).toBeGreaterThan(0);
    expect(p.totals.capacityToTargetMin).toBe(0);
    expect(Number.isFinite(p.loadFactor)).toBe(true);
  });

  it('nothing left to do: feasible, no tasks, null finish', () => {
    const s = withLectures(3, { done: true, watchedFraction: 1 });
    const p = buildPlan(s, TODAY);
    expect(p.feasible).toBe(true);
    expect(p.finishDate).toBeNull();
    expect(p.shortfallMin).toBe(0);
  });

  it('empty state (no modules) does not throw', () => {
    const p = buildPlan(mkState({ modules: [] }), TODAY);
    expect(p.days.length).toBeGreaterThanOrEqual(0);
    expect(p.feasible).toBe(true);
  });

  it('module with zero lectures and zero sheets is harmless and forecast is present', () => {
    const s = withLectures(4);
    s.modules.push(mkModule('empty'));
    const p = buildPlan(s, TODAY);
    const f = p.modules.find((m) => m.moduleId === 'empty')!;
    expect(f.totalLectures).toBe(0);
    expect(f.remainingLectures).toBe(0);
    expect(f.finishDate).toBeNull();
  });

  it('one missed day: yesterday-planned lectures roll forward; remaining work is not lost', () => {
    const s = withLectures(20);
    const p0 = buildPlan(s, addDays(TODAY, -1));
    const p1 = buildPlan(s, TODAY); // nothing was done yesterday
    const n0 = new Set(allTasks(p0).map((t) => t.refId));
    const n1 = new Set(allTasks(p1).map((t) => t.refId));
    expect(n1).toEqual(n0); // same set of work, just re-planned
    expect(p1.days[0].date).toBe(TODAY);
    expect(sum(allTasks(p1).map((t) => t.minutes))).toBeCloseTo(sum(allTasks(p0).map((t) => t.minutes)), 0);
  });

  it('one missed day with slack: target stays feasible when capacity allows', () => {
    const s = withLectures(8); // 8*45 = 360 min vs 4 weeks
    expect(buildPlan(s, addDays(TODAY, -1)).feasible).toBe(true);
    expect(buildPlan(s, TODAY).feasible).toBe(true);
  });

  it('out-of-order completed lectures: only unfinished ones are scheduled, in index order', () => {
    const s = withLectures(10);
    s.lectures[4].done = true; // L5 done while L1-4 not
    s.lectures[8].done = true;
    const p = buildPlan(s, TODAY);
    const ids = allTasks(p).map((t) => t.refId);
    expect(ids).not.toContain('m1-l5');
    expect(ids).not.toContain('m1-l9');
    const order = [...new Set(ids)].map((id) => Number(id.split('-l')[1]));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(8);
  });

  it('lecture index gaps (1,2,7,8) are fine', () => {
    const s = mkState({ lectures: [1, 2, 7, 8].map((i) => mkLecture('m1', i)) });
    const p = buildPlan(s, TODAY);
    expect(new Set(allTasks(p).map((t) => t.refId)).size).toBe(4);
    expect(p.feasible).toBe(true);
  });

  it('sheet whose prerequisite lecture index does not exist (> last lecture) is clamped and still scheduled after all lectures', () => {
    const s = withLectures(3);
    s.sheets = [mkSheet('m1', 1, { afterLecture: 99 })];
    const p = buildPlan(s, TODAY);
    const t = allTasks(p);
    const lastLec = Math.max(...t.map((x, i) => (x.kind === 'lecture' ? i : -1)));
    const firstSheet = t.findIndex((x) => x.kind === 'sheet');
    expect(firstSheet).toBeGreaterThan(lastLec);
  });

  it('sheet with no lectures in module at all is still planned (or explicitly warned)', () => {
    const s = mkState({ sheets: [mkSheet('m1', 1, { afterLecture: 3 })] });
    const p = buildPlan(s, TODAY);
    const scheduled = allTasks(p).filter((t) => t.kind === 'sheet').reduce((a, t) => a + t.minutes, 0);
    expect(scheduled > 0 || p.warnings.length > 0).toBe(true);
  });

  it('hard due date before prerequisites can finish: sheet flagged late + warning', () => {
    const s = withLectures(10);
    s.sheets = [mkSheet('m1', 1, { afterLecture: 10, dueDate: addDays(TODAY, 1) })];
    s.availability.weekly = flat(120);
    const p = buildPlan(s, TODAY);
    const sheetTasks = allTasks(p).filter((t) => t.kind === 'sheet');
    expect(sheetTasks.length).toBeGreaterThan(0);
    expect(sheetTasks.some((t) => t.late)).toBe(true);
    expect(p.warnings.join(' ')).toMatch(/due/i);
  });

  it('sheets are never planned before their prerequisite lecture (strictly after, same day allowed)', () => {
    const s = withLectures(6);
    s.sheets = [mkSheet('m1', 1, { afterLecture: 3 }), mkSheet('m1', 2, { afterLecture: 6 })];
    const p = buildPlan(s, TODAY);
    const t = allTasks(p);
    for (const sh of s.sheets) {
      const firstIdx = t.findIndex((x) => x.refId === sh.id);
      const lecIdx = t.map((x, i) => (x.kind === 'lecture' && x.refId === `m1-l${sh.afterLecture}` ? i : -1)).filter((i) => i >= 0);
      const lastLec = Math.max(...lecIdx);
      expect(firstIdx).toBeGreaterThan(lastLec);
    }
  });

  it('tiny final chunk: remaining sheet below minChunk is still scheduled, never dropped', () => {
    const s = mkState({ sheets: [mkSheet('m1', 1, { estMin: 20 }), mkSheet('m1', 2, { estMin: 130 })] });
    s.settings.minChunkMin = 60;
    const p = buildPlan(s, TODAY);
    const by = (id: string) => sum(allTasks(p).filter((t) => t.refId === id).map((t) => t.minutes));
    expect(by('m1-s1')).toBeCloseTo(20, 0);
    expect(by('m1-s2')).toBeCloseTo(130, 0);
  });

  it('a lecture longer than a whole day budget is split and fully covered', () => {
    const s = mkState({ lectures: [mkLecture('m1', 1, { durationMin: 1200 })] }); // 1200/2*1.5 = 900 min
    s.availability.weekly = flat(300);
    const p = buildPlan(s, TODAY);
    const total = sum(allTasks(p).filter((t) => t.refId === 'm1-l1').map((t) => t.minutes));
    expect(total).toBeCloseTo(900, 0);
    expect(allTasks(p).filter((t) => t.refId === 'm1-l1').length).toBeGreaterThan(1);
    const fr = sum(allTasks(p).map((t) => t.fraction));
    expect(fr).toBeCloseTo(1, 1);
  });

  it('target in the past: warns, everything is still scheduled from today, infeasible', () => {
    const s = withLectures(6);
    s.settings.startDate = addDays(TODAY, -60);
    s.settings.targetWeeks = 2;
    const p = buildPlan(s, TODAY);
    expect(p.warnings.join(' ')).toMatch(/passed/i);
    expect(p.feasible).toBe(false);
    expect(p.shortfallMin).toBeGreaterThan(0);
    expect(new Set(allTasks(p).map((t) => t.refId)).size).toBe(6);
    expect(p.days[0].date).toBe(TODAY);
  });

  it('target is today: only today counts as target day; leftover reported as shortfall', () => {
    const s = withLectures(30);
    s.settings.startDate = addDays(TODAY, -6);
    s.settings.targetWeeks = 1;
    expect(p0(s).targetDate).toBe(TODAY);
    expect(p0(s).feasible).toBe(false);
    expect(p0(s).shortfallMin).toBeGreaterThan(0);
  });
  const p0 = (s: AppState) => buildPlan(s, TODAY);

  it('start date in the future: plan still starts today and has a sane target', () => {
    const s = withLectures(4);
    s.settings.startDate = addDays(TODAY, 10);
    const p = buildPlan(s, TODAY);
    expect(p.targetDate).toBe(addDays(TODAY, 10 + 28 - 1));
    expect(p.days[0].date).toBe(TODAY);
    expect(p.feasible).toBe(true);
  });

  it('huge backlog is capped at 180 days, reports not-feasible and a shortfall', () => {
    const s = withLectures(6000);
    const p = buildPlan(s, TODAY);
    expect(p.days.length).toBeLessThanOrEqual(180);
    expect(p.feasible).toBe(false);
    expect(p.shortfallMin).toBeGreaterThan(0);
    expect(p.warnings.join(' ')).toMatch(/180|fit/);
    expect(p.finishDate).toBeNull();
  });

  it('maxDays option is honoured', () => {
    const p = buildPlan(withLectures(300), TODAY, { maxDays: 10 });
    expect(p.days.length).toBeLessThanOrEqual(10);
    expect(p.feasible).toBe(false);
  });

  it('priority 3 module is not scheduled later than a priority 1 twin', () => {
    const s = mkState({ modules: [mkModule('a', { priority: 1 }), mkModule('b', { priority: 3 })] });
    s.lectures = [...Array.from({ length: 12 }, (_, i) => mkLecture('a', i + 1)), ...Array.from({ length: 12 }, (_, i) => mkLecture('b', i + 1))];
    const p = buildPlan(s, TODAY);
    const fin = (id: string) => p.modules.find((m) => m.moduleId === id)!.finishDate!;
    expect(fin('b') <= fin('a')).toBe(true);
  });

  it.each([1, 1.5, 2, 3, 4])('speed %sx scales lecture minutes by 1/speed', (speed) => {
    const s = mkState({ modules: [mkModule('m1', { playbackSpeed: speed, overhead: 0 })], lectures: [mkLecture('m1', 1, { durationMin: 120 })] });
    const p = buildPlan(s, TODAY);
    expect(p.totals.remainingLectureMin).toBe(Math.round(120 / speed));
  });

  it('overhead 0 gives exactly duration/speed; speed 0 or negative falls back safely (no NaN/Infinity)', () => {
    for (const speed of [0, -2, NaN]) {
      const s = mkState({ modules: [mkModule('m1', { playbackSpeed: speed, overhead: 0 })], lectures: [mkLecture('m1', 1)] });
      const p = buildPlan(s, TODAY);
      expect(Number.isFinite(p.totals.remainingMin)).toBe(true);
      expect(Number.isFinite(p.loadFactor)).toBe(true);
    }
  });

  it('speedOverride changes plan load', () => {
    const s = withLectures(10);
    const slow = buildPlan(s, TODAY, { speedOverride: { m1: 1 } }).totals.remainingMin;
    const fast = buildPlan(s, TODAY, { speedOverride: { m1: 4 } }).totals.remainingMin;
    expect(fast).toBeLessThan(slow);
  });

  it('override of 0 makes that day empty, and work shifts elsewhere', () => {
    const s = withLectures(6);
    s.availability.overrides[TODAY] = 0;
    const p = buildPlan(s, TODAY);
    const d0 = p.days.find((d) => d.date === TODAY)!;
    expect(d0.tasks.filter((t) => !t.id.includes('done')).length).toBe(0);
    expect(d0.capacityMin).toBe(0);
    expect(new Set(allTasks(p).map((t) => t.refId)).size).toBe(6);
  });

  it('negative / NaN overrides are treated as 0 capacity, never negative', () => {
    const s = withLectures(3);
    s.availability.overrides[TODAY] = -50;
    const p = buildPlan(s, TODAY);
    expect(p.days.find((d) => d.date === TODAY)!.capacityMin).toBe(0);
  });

  it('partially watched lectures need proportionally less time', () => {
    const a = mkState({ lectures: [mkLecture('m1', 1, { watchedFraction: 0.5 })] });
    const b = mkState({ lectures: [mkLecture('m1', 1)] });
    expect(buildPlan(a, TODAY).totals.remainingMin).toBeLessThan(buildPlan(b, TODAY).totals.remainingMin);
  });

  it('out-of-range watchedFraction / progress values are clamped, not trusted', () => {
    const s = mkState({ lectures: [mkLecture('m1', 1, { watchedFraction: 7 }), mkLecture('m1', 2, { watchedFraction: -3 })], sheets: [mkSheet('m1', 1, { progress: 5 }), mkSheet('m1', 2, { progress: NaN })] });
    const p = buildPlan(s, TODAY);
    expect(Number.isFinite(p.totals.remainingMin)).toBe(true);
    expect(p.totals.remainingMin).toBeGreaterThanOrEqual(0);
  });

  it('archived modules are ignored', () => {
    const s = withLectures(5);
    s.modules[0].archived = true;
    const p = buildPlan(s, TODAY);
    expect(allTasks(p)).toHaveLength(0);
    expect(p.feasible).toBe(true);
  });

  it('lecture/sheet pointing at an unknown module is ignored without crashing', () => {
    const s = withLectures(2);
    s.lectures.push(mkLecture('ghost', 1));
    s.sheets.push(mkSheet('ghost', 1));
    expect(() => buildPlan(s, TODAY)).not.toThrow();
  });

  it('input state is not mutated', () => {
    const s = randomState(7);
    const before = JSON.stringify(s);
    buildPlan(s, TODAY);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('nextPlannedTask skips done and excluded items', () => {
    const s = withLectures(5);
    const first = nextPlannedTask(s, TODAY)!;
    const second = nextPlannedTask(s, TODAY, first.refId)!;
    expect(second.refId).not.toBe(first.refId);
  });

  it('velocity: absurd ratios are ignored, result stays within bounds', () => {
    const s = withLectures(5, { done: true, watchedFraction: 1, actualMin: 100000, doneAt: '2026-12-01T10:00:00Z' });
    const v = computeVelocity(s).m1;
    expect(v.lecture).toBeGreaterThanOrEqual(0.5);
    expect(v.lecture).toBeLessThanOrEqual(2.5);
    expect(v.samples).toBe(0);
  });
});

describe('scheduler invariants on seeded random states', () => {
  const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);
  const unfinishedLec = (s: AppState, p: ReturnType<typeof buildPlan>) => {
    const mods = new Set(s.modules.filter((m) => !m.archived).map((m) => m.id));
    return s.lectures.filter((l) => mods.has(l.moduleId) && !l.done);
  };

  it('deterministic: same input -> identical plan', () => {
    for (const seed of SEEDS.slice(0, 40)) {
      const s = randomState(seed);
      expect(JSON.stringify(buildPlan(clone(s), TODAY))).toBe(JSON.stringify(buildPlan(clone(s), TODAY)));
    }
  });

  it('unique task ids', () => {
    for (const seed of SEEDS) {
      const p = buildPlan(randomState(seed), TODAY);
      const ids = allTasks(p).map((t) => t.id);
      expect(new Set(ids).size, `seed ${seed}`).toBe(ids.length);
    }
  });

  it('no day grossly over capacity (<=30 min; strict version in failing.test.ts); day totals match task sums', () => {
    for (const seed of SEEDS) {
      const p = buildPlan(randomState(seed), TODAY);
      for (const d of p.days) {
        const total = sum(d.tasks.map((t) => t.minutes));
        expect(total, `seed ${seed} ${d.date}`).toBeLessThanOrEqual(d.capacityMin + 30);
        expect(d.lectureMin + d.sheetMin, `seed ${seed} ${d.date}`).toBe(total);
      }
    }
  });

  it('days are consecutive, start today, no negative minutes', () => {
    for (const seed of SEEDS) {
      const p = buildPlan(randomState(seed), TODAY);
      p.days.forEach((d, i) => {
        expect(d.date, `seed ${seed}`).toBe(addDays(TODAY, i));
        for (const t of d.tasks) expect(t.minutes).toBeGreaterThan(0);
      });
    }
  });

  it('never feasible while shortfallMin > 0; infeasible implies positive shortfall', () => {
    for (const seed of SEEDS) {
      const p = buildPlan(randomState(seed), TODAY);
      if (p.shortfallMin > 0) expect(p.feasible, `seed ${seed}`).toBe(false);
      if (!p.feasible) expect(p.shortfallMin + (p.warnings.length ? 1 : 0), `seed ${seed}`).toBeGreaterThan(0);
    }
  });

  it('every unfinished lecture is scheduled in full, or the plan is infeasible/warns', () => {
    for (const seed of SEEDS) {
      const s = randomState(seed);
      const p = buildPlan(s, TODAY);
      const tasks = allTasks(p);
      const missing = unfinishedLec(s, p).filter((l) => !tasks.some((t) => t.kind === 'lecture' && t.refId === l.id));
      if (missing.length) {
        expect(p.feasible || p.warnings.length === 0, `seed ${seed} silently dropped ${missing.map((m) => m.id)}`).toBe(false);
      }
    }
  });

  it('every unfinished sheet is scheduled, or explicitly reported (infeasible or warning)', () => {
    for (const seed of SEEDS) {
      const s = randomState(seed);
      const p = buildPlan(s, TODAY);
      const tasks = allTasks(p);
      const mods = new Set(s.modules.map((m) => m.id));
      const missing = s.sheets.filter((x) => mods.has(x.moduleId) && !x.done && x.estMin * (1 - x.progress) > 1 && !tasks.some((t) => t.refId === x.id));
      if (missing.length) {
        expect(!p.feasible || p.warnings.length > 0, `seed ${seed} silently dropped ${missing.map((m) => m.id)}`).toBe(true);
      }
    }
  });

  it('sheets come after their prerequisite lecture within the module', () => {
    for (const seed of SEEDS) {
      const s = randomState(seed);
      const p = buildPlan(s, TODAY);
      const flatTasks = allTasks(p);
      for (const sh of s.sheets) {
        const idx = flatTasks.findIndex((t) => t.kind === 'sheet' && t.refId === sh.id);
        if (idx < 0 || !sh.afterLecture) continue;
        // Contract: a sheet waits for ITS prerequisite lecture (afterLecture, clamped to the module's last lecture).
        const lastIdx0 = Math.max(...s.lectures.filter((l) => l.moduleId === sh.moduleId).map((l) => l.index), 0);
        const lecs = s.lectures.filter((l) => l.moduleId === sh.moduleId && l.index === Math.min(sh.afterLecture!, lastIdx0) && !l.done);
        // Known contract ambiguity (see failing.test.ts): a later lecture marked done unlocks the sheet early.
        if (s.lectures.some((l) => l.moduleId === sh.moduleId && l.done && l.index >= Math.min(sh.afterLecture!, lastIdx0))) continue;
        for (const l of lecs) {
          const lastIdx = flatTasks.map((t, i) => (t.kind === 'lecture' && t.refId === l.id ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
          if (lastIdx >= 0) expect(lastIdx, `seed ${seed} ${sh.id} before ${l.id}`).toBeLessThan(idx);
        }
      }
    }
  });

  it('lectures within a module are scheduled in index order', () => {
    for (const seed of SEEDS) {
      const s = randomState(seed);
      const p = buildPlan(s, TODAY);
      const byMod = new Map<string, number[]>();
      for (const t of allTasks(p)) {
        if (t.kind !== 'lecture') continue;
        const l = s.lectures.find((x) => x.id === t.refId)!;
        const arr = byMod.get(t.moduleId) ?? [];
        arr.push(l.index);
        byMod.set(t.moduleId, arr);
      }
      for (const [m, arr] of byMod) expect(arr, `seed ${seed} ${m}`).toEqual([...arr].sort((a, b) => a - b));
    }
  });

  it('fractions per item sum to <= 1 (+eps) and planned minutes never exceed remaining work', () => {
    for (const seed of SEEDS) {
      const p = buildPlan(randomState(seed), TODAY);
      const by = new Map<string, number>();
      for (const t of allTasks(p)) by.set(t.refId, (by.get(t.refId) ?? 0) + t.fraction);
      for (const [id, f] of by) expect(f, `seed ${seed} ${id}`).toBeLessThanOrEqual(1.02);
      expect(sum(allTasks(p).map((t) => t.minutes)), `seed ${seed}`).toBeLessThanOrEqual(p.totals.remainingMin + 2 * allTasks(p).length + 1);
    }
  });

  it('not on track when work cannot fit: feasible plans finish on or before target', () => {
    for (const seed of SEEDS) {
      const p = buildPlan(randomState(seed), TODAY);
      if (p.feasible && p.finishDate) expect(p.finishDate <= p.targetDate, `seed ${seed}`).toBe(true);
      if (p.loadFactor > 1.0001 && p.totals.remainingMin > 0) expect(p.feasible, `seed ${seed}`).toBe(false);
    }
  });

  it('adding capacity never makes a feasible plan infeasible (monotonic)', () => {
    for (const seed of SEEDS.slice(0, 60)) {
      const s = randomState(seed);
      const p = buildPlan(s, TODAY);
      const more = clone(s);
      more.availability.weekly = more.availability.weekly.map((x) => x + 60) as typeof more.availability.weekly;
      const q = buildPlan(more, TODAY);
      if (p.feasible) expect(q.feasible, `seed ${seed}`).toBe(true);
    }
  });
});

describe('migration', () => {
  const v1 = (): AppState => ({ ...mkState({ version: 1 }), lectures: [mkLecture('m1', 1, { done: true, doneAt: '2026-12-01T10:00:00Z', watchedFraction: 1, source: 'echo360' }), mkLecture('m1', 2)], sheets: [mkSheet('m1', 1)] });

  it('v1 -> v2 is lossless for existing fields and fills new ones', () => {
    const s = v1();
    (s as any).customUnknown = { keep: 'me' };
    s.availability.overrides['2026-12-25'] = 0;
    s.settings.targetWeeks = 9;
    const m = migrateState(clone(s));
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.modules).toEqual(s.modules);
    expect(m.sheets).toEqual(s.sheets);
    expect(m.lectures.map((l) => l.id)).toEqual(s.lectures.map((l) => l.id));
    expect(m.lectures[1]).toEqual(s.lectures[1]);
    expect(m.lectures[0].done).toBe(true);
    expect(m.lectures[0].doneAt).toBe('2026-12-01T10:00:00Z');
    expect((m as any).customUnknown).toEqual({ keep: 'me' });
    expect(m.availability.overrides['2026-12-25']).toBe(0);
    expect(m.settings.targetWeeks).toBe(9);
    expect(m.prefs).toBeDefined();
    expect(Array.isArray(m.bookmarks)).toBe(true);
    expect(Array.isArray(m.notes)).toBe(true);
  });

  it('is idempotent', () => {
    const once = migrateState(clone(v1()));
    const twice = migrateState(clone(once));
    expect(twice).toEqual(once);
  });

  it('does not mutate its input', () => {
    const s = v1();
    const before = JSON.stringify(s);
    migrateState(s);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('keeps a saved weekly pattern and settings', () => {
    const s = v1();
    s.availability.weekly = [1, 2, 3, 4, 5, 6, 7];
    s.settings.minChunkMin = 17;
    const m = migrateState(clone(s));
    expect(m.availability.weekly).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(m.settings.minChunkMin).toBe(17);
  });

  it('missing version is treated as v1; newer version throws; garbage throws', () => {
    const noVer: any = v1();
    delete noVer.version;
    expect(migrateState(noVer).version).toBe(SCHEMA_VERSION);
    expect(() => migrateState({ ...v1(), version: SCHEMA_VERSION + 1 })).toThrow();
    expect(() => migrateState({ ...v1(), version: 999 })).toThrow();
    for (const bad of [null, undefined, 5, 'x', [], {}, { modules: 1, lectures: [], sheets: [] }, { modules: [], lectures: [], sheets: [], version: 'two' }, { modules: [], lectures: [], sheets: [], version: 0 }, { modules: [], lectures: [], sheets: [], version: 1.5 }, { modules: [null], lectures: [], sheets: [] }, { modules: [], lectures: [{ nope: 1 }], sheets: [] }]) {
      expect(() => migrateState(bad as unknown)).toThrow();
    }
  });

  it('a migrated state plans without error and produces the same plan as the v1 state', () => {
    const s = v1();
    expect(JSON.stringify(buildPlan(migrateState(clone(s)), TODAY).days)).toBe(JSON.stringify(buildPlan(s, TODAY).days));
  });

  it('migrated lectures keep unique ids', () => {
    const m = migrateState(clone(v1()));
    expect(new Set(lecIds(m)).size).toBe(m.lectures.length);
  });
});

// Regressions found by the matrix; they failed earlier and pass after the planner fixes.
describe('regressions: scheduler', () => {
  it('Availability.busy is subtracted from capacity (documented in types.ts, ignored by buildPlan)', () => {
    const s = withLectures(20);
    s.availability.overrides[TODAY] = 300;
    s.availability.busy = { [TODAY]: 120, [addDays(TODAY, 1)]: 99999 };
    const p = buildPlan(s, TODAY);
    expect(p.days[0].capacityMin).toBe(180);
    expect(p.days[1].capacityMin).toBe(0);
  });
  it('duplicate lecture ids produce unique task ids', () => {
    const s = withLectures(3);
    s.lectures.push({ ...s.lectures[0] });
    const ids = allTasks(buildPlan(s, TODAY)).map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('no day exceeds capacity by more than the 15 min lecture slack (sheets overshoot by up to ~22 min)', () => {
    for (let seed = 1; seed <= 150; seed++) for (const d of buildPlan(randomState(seed), TODAY).days)
      expect(sum(d.tasks.map((t) => t.minutes)), `seed ${seed} ${d.date}`).toBeLessThanOrEqual(d.capacityMin + 15 + 1);
  });
  it('sheet is not planned before unfinished lectures <= afterLecture when only a LATER lecture is done (out-of-order completion)', () => {
    const s = withLectures(14);
    s.lectures[13].done = true; // L14 done, L1-13 not
    s.sheets = [mkSheet('m1', 1, { afterLecture: 14 })];
    const t = allTasks(buildPlan(s, TODAY));
    const firstSheet = t.findIndex((x) => x.kind === 'sheet');
    const lastLec = Math.max(...t.map((x, i) => (x.kind === 'lecture' ? i : -1)));
    expect(firstSheet).toBeGreaterThan(lastLec);
  });
});
