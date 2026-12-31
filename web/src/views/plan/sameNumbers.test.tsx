import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { addDays, buildPlan, today, type AppState } from '@core';
import { extraADay } from '../../lib/moreTime';
import { computeProgress, planStatus } from '../../lib/progress';
import { actions, getState, mutate, useModuleLeft, usePlan } from '../../state/store';
import { tickBlock } from '../today/complete';
import { needAttention } from '../today/RiskBanner';
import { Overview as StatTiles } from '../today/StatTiles';
import { todayStats } from '../today/stats';
import { ForecastSummary, PlanHeadline } from './Forecast';
import PlanView from './PlanView';
import { finishWords } from '../today/looks/words';
import { computeFixes, finishText } from './simulate';

const T = today();
// jsdom has no matchMedia.
window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ');

describe('one number, the same on every page', () => {
  beforeEach(() => {
    localStorage.clear();
    actions.resetToSample();
  });
  afterEach(cleanup);

  it('module hours add up to the whole, for the plan, Backlog and How much is left', () => {
    // A learned pace (sessions) and odd lengths, so that every figure needs rounding.
    mutate((s) => ({ ...s, lectures: s.lectures.map((l, i) => ({ ...l, durationMin: 47 + (i % 7) * 1.37 })), sheets: s.sheets.map((x, i) => ({ ...x, estMin: 101 + i * 0.7 })) }));
    const plan = buildPlan(getState(), T);
    const { result } = renderHook(() => useModuleLeft());
    for (const m of plan.modules) expect(result.current.get(m.moduleId)).toBe(m.remainingLectureMin + m.remainingSheetMin);
    expect(plan.totals.remainingLectureMin + plan.totals.remainingSheetMin).toBe(plan.totals.remainingMin);
    expect(computeProgress(getState(), plan).planLeftMin).toBe(plan.totals.remainingMin);
  });

  it('an archived module is counted nowhere', () => {
    const id = getState().sheets.find((x) => !x.done)!.moduleId;
    actions.updateModule(id, { archived: true });
    const plan = buildPlan(getState(), T);
    const left = getState().sheets.filter((x) => !x.done && x.moduleId !== id).length;
    const { container } = render(<ForecastSummary plan={plan} preview={false} />);
    expect(text(container)).toContain(`${left} sheets left`);
    expect(todayStats(getState(), plan, T, null).sheetsLeft).toBe(left);
  });

  it('ticking work off as planned does not look like more slack', () => {
    const { result } = renderHook(() => usePlan());
    const slack = () => result.current.totals.capacityToTargetMin - result.current.totals.remainingMin;
    const before = slack();
    act(() => void tickBlock(result.current.days[0].tasks[0], T));
    expect(Math.abs(slack() - before)).toBeLessThanOrEqual(1);
  });

  it('how much more a day it takes is the same everywhere, and that much really does it', () => {
    let checked = 0;
    for (const h of [30, 60, 90, 120, 150, 180, 210, 240]) {
      actions.setWeekly([h, h, h, h, h, h, h]);
      const { result } = renderHook(() => usePlan());
      const plan = result.current;
      const { moreTime } = computeFixes(getState(), T, plan);
      if (plan.feasible || !moreTime) continue;
      checked++;
      const min = moreTime.extraMin;
      const said = `${min >= 60 ? `${Math.floor(min / 60)}h` : ''}${min >= 60 && min % 60 ? ' ' : ''}${min % 60 ? `${min % 60}m` : ''}`;
      expect(extraADay(plan)).toBe(min);
      expect(planStatus(plan, computeProgress(getState(), plan)).label).toBe(`Behind · +${said}/day needed`);
      expect(todayStats(getState(), plan, T, null).extraMinPerDay).toBe(min);
      if (min <= 150) expect(finishWords(plan, computeProgress(getState(), plan)).spare).toContain(`${said} more a day fixes it`);
      const { weekly, lectureBand, sheetBand } = moreTime;
      const s = getState();
      const after = { ...s, availability: { ...s.availability, weekly }, settings: { ...s.settings, lectureBand: lectureBand ?? s.settings.lectureBand, sheetBand: sheetBand ?? s.settings.sheetBand } };
      expect(buildPlan(after, T).feasible).toBe(true);
    }
    expect(checked).toBeGreaterThan(2);
  });

  it('with no hours to study, work left is not called done', () => {
    actions.setWeekly([0, 0, 0, 0, 0, 0, 0]);
    mutate((s) => ({ ...s, availability: { ...s.availability, overrides: {} } }));
    const plan = buildPlan(getState(), T);
    expect(plan.finishDate).toBeNull();
    expect(finishText(plan)).toBe('Finish not in reach');
    const a = render(<PlanHeadline plan={plan} preview={false} dayLabel="Day 1" />);
    expect(text(a.container)).not.toMatch(/Nothing left|\d{4}%/);
    const b = render(<ForecastSummary plan={plan} preview={false} />);
    expect(text(b.container)).toContain('Not in reach');
    expect(text(b.container)).not.toMatch(/Done|\d{4}%/);
  });

  it('with everything finished, every page says done', () => {
    mutate((s): AppState => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, done: true })), sheets: s.sheets.map((x) => ({ ...x, done: true, progress: 1 })) }));
    const plan = buildPlan(getState(), T);
    const { container } = render(<StatTiles s={todayStats(getState(), plan, T, null)} loggedTodayMin={0} />);
    expect(text(container)).toMatch(/Finish\s*Done/);
    expect(text(container)).not.toContain('Not in reach');
    expect(finishText(plan)).toBe('Nothing left to plan');
  });

  it('only deadlines that need attention are counted', () => {
    const r = (level: string) => ({ level }) as never;
    expect(needAttention([r('ok'), r('at-risk'), r('overdue'), r('impossible'), r('tight')])).toHaveLength(2);
  });
});

describe('a day off that already has finished work', () => {
  beforeEach(() => {
    localStorage.clear();
    actions.resetToSample();
  });
  afterEach(cleanup);

  it('still shows it on Plan', () => {
    const { result } = renderHook(() => usePlan());
    const t = result.current.days[0].tasks.find((x) => !x.isPartial)!;
    act(() => {
      tickBlock(t, T);
      actions.setOverride(T, 0);
    });
    const { container } = render(<PlanView />);
    const day = container.querySelector(`[data-day="${T}"]`);
    expect(text(day)).toContain('Day off');
    expect(text(day)).toContain(t.title);
    const next = container.querySelector(`[data-day="${addDays(T, 1)}"]`);
    expect(text(next)).not.toContain('Day off');
  });
});
