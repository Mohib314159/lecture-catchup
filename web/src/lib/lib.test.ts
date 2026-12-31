import { describe, expect, it } from 'vitest';
import { sampleState, type Plan } from '@core';
import { formatDate, formatHours, formatLeft, formatMin, pct, relativeDay } from './format';
import { fuzzy } from './fuzzy';
import { computeProgress, nextTask, planStatus } from './progress';

describe('format', () => {
  it('formatMin', () => {
    expect(formatMin(0)).toBe('0m');
    expect(formatMin(45)).toBe('45m');
    expect(formatMin(240)).toBe('4h');
    expect(formatMin(260)).toBe('4h 20m');
    expect(formatMin(59.6)).toBe('1h');
    expect(formatMin(-5)).toBe('0m');
  });
  it('formatHours / formatLeft / pct', () => {
    expect(formatHours(750)).toBe('12.5h');
    expect(formatHours(600)).toBe('10h');
    expect(formatLeft(2460)).toBe('41h');
    expect(formatLeft(260)).toBe('4h 20m');
    expect(pct(0.623)).toBe('62%');
    expect(pct(1.4)).toBe('100%');
    expect(pct(0.997)).toBe('99%'); // one short sheet left of a whole term is not "100% done"
    expect(pct(1 - 1e-12)).toBe('100%');
  });
  it('a time saved after midnight in summer is on the day it was here, not the UTC one', () => {
    const { env } = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process;
    const tz = env.TZ;
    env.TZ = 'Europe/London';
    expect(formatDate('2027-06-14T23:30:00.000Z')).toBe('Tue 15 Jun');
    env.TZ = 'Asia/Dubai';
    expect(formatDate('2026-12-31T21:30:00.000Z')).toBe('Fri 1 Jan');
    if (tz === undefined) delete env.TZ;
    else env.TZ = tz;
  });
  it('formatDate styles and relativeDay', () => {
    expect(formatDate('2026-12-21', 'short')).toBe('Mon 21 Dec');
    expect(formatDate('2026-12-21', 'long')).toBe('Monday 21 December');
    expect(formatDate('2026-12-21', 'weekday')).toBe('Mon');
    expect(formatDate('2026-12-21', 'day')).toBe('21');
    expect(relativeDay('2026-12-18', '2026-12-18')).toBe('Today');
    expect(relativeDay('2026-12-19', '2026-12-18')).toBe('Tomorrow');
    expect(relativeDay('2026-12-17', '2026-12-18')).toBe('Yesterday');
    expect(relativeDay('2027-01-07', '2026-12-18')).toBe('Thu 7 Jan');
  });
});

describe('fuzzy', () => {
  it('matches in order and ranks substrings first', () => {
    expect(fuzzy('gtp', 'Go to Plan')).not.toBeNull();
    expect(fuzzy('xyz', 'Go to Plan')).toBeNull();
    const a = fuzzy('plan', 'Go to Plan')!.score;
    const b = fuzzy('plan', 'Open next lecture and play now')?.score ?? -Infinity;
    expect(a).toBeGreaterThan(b);
  });
});

describe('progress', () => {
  const state = sampleState('2026-12-18');
  const emptyPlan: Plan = {
    generatedFor: '2026-12-18', targetDate: '2027-01-07', finishDate: null, feasible: true, shortfallMin: 0,
    extraMinPerDayNeeded: 0, days: [], modules: [], warnings: [], loadFactor: 0,
    totals: { remainingMin: 0, remainingLectureMin: 0, remainingSheetMin: 0, capacityToTargetMin: 0 },
  };

  it('done + left = total and fractions are sane', () => {
    const p = computeProgress(state, emptyPlan);
    expect(p.modules.length).toBe(state.modules.length);
    expect(p.doneMin + p.leftMin).toBeCloseTo(p.totalMin, 5);
    expect(p.doneFraction).toBeGreaterThan(0);
    expect(p.doneFraction).toBeLessThan(1);
    expect(p.planLeftMin).toBeCloseTo(p.leftMin, 5); // empty plan falls back to state estimate
    expect(p.lecturesLeft).toBe(state.lectures.filter((l) => !l.done).length);
  });

  it('status pill', () => {
    const p = computeProgress(state, emptyPlan);
    expect(planStatus(emptyPlan, p)).toEqual({ tone: 'good', label: 'On track' });
    expect(planStatus({ ...emptyPlan, feasible: false, extraMinPerDayNeeded: 45 }, p).label).toBe('Behind · +45m/day needed');
    expect(planStatus({ ...emptyPlan, feasible: false, extraMinPerDayNeeded: 90 }, p).tone).toBe('bad');
    const none = computeProgress({ ...state, modules: [], lectures: [], sheets: [] }, emptyPlan);
    expect(planStatus(emptyPlan, none).tone).toBe('neutral');
  });

  it('nextTask falls back to the highest-priority module when the plan is empty', () => {
    const t = nextTask(state, emptyPlan, '2026-12-18');
    expect(t?.kind).toBe('lecture');
    const top = [...state.modules].sort((a, b) => b.priority - a.priority)[0];
    expect(t?.moduleId).toBe(top.id);
  });
});
