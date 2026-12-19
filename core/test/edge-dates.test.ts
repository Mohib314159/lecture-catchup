import { describe, it, expect } from 'vitest';
import { addDays, diffDays, parseISODate, targetDateOf, toISODate, weekday } from '../src/dates';
import { buildPlan, capacityFor, sumCapacity } from '../src';
import { flat, mkLecture, mkState } from './helpers/fixtures';

// Run with TZ=Europe/London and TZ=UTC: `TZ=Europe/London npx vitest run test/edge-dates.test.ts`
describe('dates: DST (last Sundays of March and October, Europe/London)', () => {
  it('addDays walks across spring-forward 2027-03-28 and autumn 2026-10-25 without skipping or repeating days', () => {
    for (const [start, n] of [['2027-03-20', 15], ['2026-10-18', 15], ['2028-03-20', 15], ['2028-10-22', 15]] as [string, number][]) {
      let d = start;
      const seen: string[] = [d];
      for (let i = 0; i < n; i++) { d = addDays(d, 1); seen.push(d); }
      expect(new Set(seen).size).toBe(n + 1);
      for (let i = 1; i < seen.length; i++) expect(diffDays(seen[i - 1], seen[i])).toBe(1);
    }
  });
  it('specific DST dates', () => {
    expect(addDays('2027-03-27', 1)).toBe('2027-03-28');
    expect(addDays('2027-03-28', 1)).toBe('2027-03-29');
    expect(addDays('2026-10-24', 1)).toBe('2026-10-25');
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
    expect(addDays('2026-10-26', -1)).toBe('2026-10-25');
    expect(addDays('2027-03-29', -1)).toBe('2027-03-28');
  });
  it('diffDays is an exact whole number across DST changes (23h / 25h days)', () => {
    expect(diffDays('2027-03-27', '2027-03-29')).toBe(2);
    expect(diffDays('2026-10-24', '2026-10-26')).toBe(2);
    expect(diffDays('2026-03-01', '2026-11-01')).toBe(245);
    expect(Number.isInteger(diffDays('2027-03-28', '2027-03-29'))).toBe(true);
  });
  it('weekday of the DST Sundays is 0', () => {
    expect(weekday('2027-03-28')).toBe(0);
    expect(weekday('2026-10-25')).toBe(0);
    expect(weekday('2028-03-26')).toBe(0);
  });
  it('toISODate(parseISODate(x)) round-trips for every day of 2026-2028', () => {
    let d = '2026-01-01';
    while (d <= '2028-12-31') {
      expect(toISODate(parseISODate(d))).toBe(d);
      d = addDays(d, 1);
    }
  });
});

describe('dates: month/year boundaries and leap day', () => {
  it('month ends', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01'); // 2026 not leap
    expect(addDays('2026-04-30', 1)).toBe('2026-05-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('year boundary', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(diffDays('2026-12-31', '2027-01-01')).toBe(1);
  });
  it('leap day 2028-02-29 exists and 2027/2100 handling is right', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(diffDays('2028-02-28', '2028-03-01')).toBe(2);
    expect(diffDays('2028-01-01', '2029-01-01')).toBe(366);
    expect(diffDays('2027-01-01', '2028-01-01')).toBe(365);
    expect(weekday('2028-02-29')).toBe(2); // Tuesday
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
  it('large offsets and negative offsets', () => {
    expect(addDays('2026-12-18', 0)).toBe('2026-12-18');
    expect(addDays('2026-12-18', 365)).toBe('2027-12-18');
    expect(addDays('2026-12-18', -365)).toBe('2025-12-18');
    expect(diffDays('2026-12-18', '2026-12-18')).toBe(0);
    expect(diffDays('2026-12-19', '2026-12-18')).toBe(-1);
  });
  it('targetDateOf is inclusive and clamps tiny/zero/negative weeks to one day', () => {
    expect(targetDateOf('2026-12-18', 1)).toBe('2026-12-24');
    expect(targetDateOf('2026-12-18', 3)).toBe('2027-01-07');
    expect(targetDateOf('2026-12-18', 0)).toBe('2026-12-18');
    expect(targetDateOf('2026-12-18', -4)).toBe('2026-12-18');
    expect(targetDateOf('2028-02-22', 1)).toBe('2028-02-28');
    expect(targetDateOf('2028-02-23', 1)).toBe('2028-02-29');
  });
  it('weekday matches known dates', () => {
    expect(weekday('2026-12-18')).toBe(5);
    expect(weekday('2027-01-01')).toBe(5);
    expect(weekday('2026-12-20')).toBe(0);
  });
});

describe('dates: scheduler across DST / year / leap boundaries', () => {
  const plan = (today: string) => {
    const s = mkState({ lectures: Array.from({ length: 60 }, (_, i) => mkLecture('m1', i + 1)) });
    s.availability.weekly = flat(300);
    s.settings.startDate = today;
    s.settings.targetWeeks = 8;
    return buildPlan(s, today);
  };
  it.each(['2027-03-22', '2026-10-19', '2026-12-28', '2028-02-24'])('plan from %s has consecutive distinct days and sane capacities', (today) => {
    const p = plan(today);
    expect(p.days[0].date).toBe(today);
    p.days.forEach((d, i) => {
      expect(d.date).toBe(addDays(today, i));
      expect(d.capacityMin).toBe(300);
    });
    expect(new Set(p.days.map((d) => d.date)).size).toBe(p.days.length);
  });
  it('weekly capacity uses the right weekday on DST days and leap day', () => {
    const weekly = [10, 20, 30, 40, 50, 60, 70] as Parameters<typeof capacityFor>[1];
    expect(capacityFor('2027-03-28', weekly, {})).toBe(10); // Sunday
    expect(capacityFor('2026-10-25', weekly, {})).toBe(10);
    expect(capacityFor('2028-02-29', weekly, {})).toBe(30); // Tuesday
    expect(sumCapacity('2027-03-22', '2027-03-28', weekly, {})).toBe(20 + 30 + 40 + 50 + 60 + 70 + 10);
    expect(sumCapacity('2028-02-28', '2028-03-01', weekly, {})).toBe(20 + 30 + 40);
  });
  it('targetDate across the end of October crosses DST consistently', () => {
    expect(targetDateOf('2026-10-19', 2)).toBe('2026-11-01');
    expect(targetDateOf('2027-03-22', 2)).toBe('2027-04-04');
  });
});
