import { describe, it, expect } from 'vitest';
import {
  buildPlan,
  computeVelocity,
  lectureBaseMin,
  lectureRemainingMin,
  sheetRemainingMin,
  type AppState,
  type Lecture,
  type Module,
  type ProblemSheet,
} from '../src';

const TODAY = '2026-12-18';

const mod = (over: Partial<Module> = {}): Module => ({
  id: 'm1',
  name: 'Mod',
  color: '#8B9CF7',
  priority: 2,
  playbackSpeed: 2,
  overhead: 0.5,
  ...over,
});
// base minutes = 60 / 2 * 1.5 = 45
const lec = (i: number, over: Partial<Lecture> = {}): Lecture => ({
  id: `l${i}`,
  moduleId: 'm1',
  index: i,
  title: `L${i}`,
  durationMin: 60,
  watchedFraction: 0,
  done: false,
  source: 'manual',
  ...over,
});
const sheet = (i: number, over: Partial<ProblemSheet> = {}): ProblemSheet => ({
  id: `s${i}`,
  moduleId: 'm1',
  title: `S${i}`,
  estMin: 100,
  progress: 0,
  done: false,
  source: 'manual',
  ...over,
});
const state = (lectures: Lecture[], sheets: ProblemSheet[] = []): AppState => ({
  version: 1,
  modules: [mod()],
  lectures,
  sheets,
  availability: { weekly: [300, 300, 300, 300, 300, 300, 300], overrides: {} },
  settings: { startDate: TODAY, targetWeeks: 8, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  sessions: [],
});
const doneLec = (i: number, actual: number, day = 1): Lecture =>
  lec(i, { done: true, watchedFraction: 1, actualMin: actual, doneAt: `2026-11-${String(day).padStart(2, '0')}T10:00:00` });

describe('minute helpers', () => {
  const m = mod();
  it('lectureBaseMin = duration / speed * (1 + overhead)', () => {
    expect(lectureBaseMin(lec(1), m)).toBeCloseTo(45);
    expect(lectureBaseMin(lec(1), m, 3)).toBeCloseTo(30);
  });
  it('treats non-positive speed as 1x and negative overhead as 0', () => {
    expect(lectureBaseMin(lec(1), mod({ playbackSpeed: 0, overhead: -1 }))).toBeCloseTo(60);
  });
  it('lectureRemainingMin scales with unwatched fraction and velocity; done is 0', () => {
    expect(lectureRemainingMin(lec(1, { watchedFraction: 0.5 }), m)).toBeCloseTo(22.5);
    expect(lectureRemainingMin(lec(1), m, 2)).toBeCloseTo(90);
    expect(lectureRemainingMin(lec(1, { done: true }), m)).toBe(0);
    expect(lectureRemainingMin(lec(1, { watchedFraction: 5 }), m)).toBe(0);
  });
  it('sheetRemainingMin scales with progress and velocity; done is 0', () => {
    expect(sheetRemainingMin(sheet(1, { progress: 0.25 }))).toBeCloseTo(75);
    expect(sheetRemainingMin(sheet(1), 1.5)).toBeCloseTo(150);
    expect(sheetRemainingMin(sheet(1, { done: true }))).toBe(0);
  });
});

describe('computeVelocity', () => {
  it('no samples gives 1 for lectures and sheets', () => {
    const v = computeVelocity(state([lec(1), lec(2)], [sheet(1)])).m1;
    expect(v).toEqual({ lecture: 1, sheet: 1, samples: 0 });
  });

  it('ignores done lectures without actualMin', () => {
    const v = computeVelocity(state([lec(1, { done: true, watchedFraction: 1 })])).m1;
    expect(v.lecture).toBe(1);
    expect(v.samples).toBe(0);
  });

  it('lectures taking 2x the estimate give a velocity above 1 but shrunk below 2', () => {
    const v = computeVelocity(state([doneLec(1, 90, 1), doneLec(2, 90, 2), doneLec(3, 90, 3)])).m1;
    expect(v.samples).toBe(3);
    expect(v.lecture).toBeGreaterThan(1);
    expect(v.lecture).toBeLessThan(2);
    expect(v.lecture).toBeCloseTo((2 + 3 * 2) / 5); // prior weight 2
    expect(v.sheet).toBe(1);
  });

  it('faster-than-estimate lectures give velocity below 1', () => {
    const v = computeVelocity(state([doneLec(1, 30), doneLec(2, 30), doneLec(3, 30)])).m1;
    expect(v.lecture).toBeLessThan(1);
    expect(v.lecture).toBeGreaterThanOrEqual(0.5);
  });

  it('ignores absurd ratios (1000x, near zero)', () => {
    const v = computeVelocity(state([doneLec(1, 45_000), doneLec(2, 45_000), doneLec(3, 0.5)])).m1;
    expect(v.lecture).toBe(1);
    expect(v.samples).toBe(0);
  });

  it('absurd samples are dropped but sensible ones still count', () => {
    const v = computeVelocity(state([doneLec(1, 45_000), doneLec(2, 90, 2)])).m1;
    expect(v.samples).toBe(1);
    expect(v.lecture).toBeCloseTo((2 + 2) / 3);
  });

  it('is clamped to [0.5, 2.5]', () => {
    const slow = Array.from({ length: 10 }, (_, i) => doneLec(i + 1, 45 * 4.9, i + 1));
    const v = computeVelocity(state(slow)).m1.lecture;
    expect(v).toBeLessThanOrEqual(2.5);
    expect(v).toBeGreaterThan(2);
  });

  it('only the 10 most recent completions (by doneAt) count', () => {
    // 2 old slow lectures (ratio 4) done on the 1st-2nd, 10 recent on-estimate ones later.
    const lectures = [doneLec(1, 180, 1), doneLec(2, 180, 2)];
    for (let i = 3; i <= 12; i++) lectures.push(doneLec(i, 45, i));
    const v = computeVelocity(state(lectures)).m1;
    expect(v.samples).toBe(10);
    expect(v.lecture).toBeCloseTo(1);
  });

  it('recency is by doneAt, not by array order or index', () => {
    // Highest indexes are the OLDEST completions here.
    const lectures: Lecture[] = [];
    for (let i = 1; i <= 10; i++) lectures.push(doneLec(i, 45, 10 + i)); // recent, on estimate
    lectures.push(doneLec(11, 180, 1), doneLec(12, 180, 2)); // old, slow
    const v = computeVelocity(state(lectures)).m1;
    expect(v.lecture).toBeCloseTo(1);
  });

  it('computes sheet velocity separately', () => {
    const s = state([], [sheet(1, { done: true, progress: 1, actualMin: 200, doneAt: '2026-11-01T10:00:00' })]);
    const v = computeVelocity(s).m1;
    expect(v.sheet).toBeCloseTo((2 + 2) / 3);
    expect(v.lecture).toBe(1);
    expect(v.samples).toBe(1);
  });

  it('is computed per module', () => {
    const s = state([doneLec(1, 90)]);
    s.modules.push(mod({ id: 'm2', name: 'Other' }));
    const v = computeVelocity(s);
    expect(v.m1.lecture).toBeGreaterThan(1);
    expect(v.m2).toEqual({ lecture: 1, sheet: 1, samples: 0 });
  });
});

describe('velocity feeds the plan', () => {
  const backlog = () => {
    const ls: Lecture[] = [];
    for (let i = 1; i <= 10; i++) ls.push(lec(i));
    return ls;
  };

  it('higher velocity gives larger remaining minutes', () => {
    const s = state(backlog(), [sheet(1, { afterLecture: 2 })]);
    const slow = buildPlan(s, TODAY, { velocity: { m1: { lecture: 2, sheet: 2, samples: 5 } } });
    const base = buildPlan(s, TODAY, { velocity: { m1: { lecture: 1, sheet: 1, samples: 0 } } });
    const fast = buildPlan(s, TODAY, { velocity: { m1: { lecture: 0.5, sheet: 0.5, samples: 5 } } });
    expect(slow.totals.remainingLectureMin).toBeGreaterThan(base.totals.remainingLectureMin);
    expect(base.totals.remainingLectureMin).toBeGreaterThan(fast.totals.remainingLectureMin);
    expect(slow.totals.remainingSheetMin).toBeGreaterThan(base.totals.remainingSheetMin);
    expect(base.totals.remainingMin).toBe(450 + 100);
    expect(slow.totals.remainingMin).toBe(2 * 550);
  });

  it('learned velocity from sessions is used by default', () => {
    const lectures = [doneLec(1, 90, 1), doneLec(2, 90, 2), doneLec(3, 90, 3), ...[4, 5, 6, 7].map((i) => lec(i))];
    const learned = buildPlan(state(lectures), TODAY);
    const plain = buildPlan(state(lectures), TODAY, { velocity: { m1: { lecture: 1, sheet: 1, samples: 0 } } });
    expect(learned.totals.remainingLectureMin).toBeGreaterThan(plain.totals.remainingLectureMin);
    expect(plain.totals.remainingLectureMin).toBe(180);
    expect(learned.totals.remainingLectureMin).toBe(Math.round(180 * 1.6));
  });
});

describe('per-module sheet pace', () => {
  const state = (sheets: ProblemSheet[]) => ({ modules: [mod(), mod({ id: 'm2' })], lectures: [], sheets }) as unknown as AppState;
  const done = (i: number, actualMin: number, over: Partial<ProblemSheet> = {}) =>
    sheet(i, { done: true, estMin: 60, actualMin, doneAt: `2026-12-1${i}T10:00:00Z`, ...over });

  it('is learned per module from actualMin / estMin, shrunk towards 1', () => {
    const v = computeVelocity(state([done(1, 120), done(2, 120)]));
    expect(v.m1.sheet).toBeCloseTo(1.5);
    expect(v.m2.sheet).toBe(1);
  });

  it('ignores outlier ratios and sheets without logged time', () => {
    const v = computeVelocity(state([done(1, 600), done(2, 5), done(3, 0)]));
    expect(v.m1).toMatchObject({ sheet: 1, samples: 0 });
  });
});
