import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { addDays, buildPlan, today, type Plan } from '@core';
import { actions, getState, usePlan } from './store';

const days = (p: Plan) => new Map(p.days.flatMap((d) => d.tasks.map((t) => [t.id, d.date])));

describe('the plan that was shown is kept', () => {
  beforeEach(() => actions.resetToSample());
  afterEach(cleanup);

  it('is saved once, without counting as an edit', () => {
    const before = getState().updatedAt;
    let renders = 0;
    const { result } = renderHook(() => (renders++, usePlan()));
    expect(getState().kept!.items.length).toBeGreaterThan(5);
    expect(getState().updatedAt).toBe(before);
    expect(renders).toBeLessThanOrEqual(3);
    expect([...days(result.current)]).toEqual([...days(buildPlan(getState(), today()))]);
  });

  it('a what-if never replaces it', () => {
    renderHook(() => usePlan());
    const kept = getState().kept;
    renderHook(() => usePlan({ settingsOverride: { targetWeeks: 12 } }));
    expect(getState().kept).toBe(kept);
  });

  it('a day off leaves most of it alone, and undo brings it back exactly', () => {
    const { result } = renderHook(() => usePlan());
    const kept = getState().kept;
    const plan = result.current;
    const date = plan.days.slice(1).find((d) => d.tasks.length)!.date;
    act(() => actions.setOverride(date, 0));
    const after = days(result.current);
    const left = [...days(plan)].filter(([id, d]) => d !== date && after.has(id)).length;
    const planned = [...days(plan)].filter(([, d]) => d !== date).length;
    expect(left / planned).toBeGreaterThan(0.6);
    expect(getState().kept).not.toEqual(kept);
    act(() => {
      actions.setOverride(date, null);
      actions.setKeptPlan(kept);
    });
    expect([...days(result.current)]).toEqual([...days(plan)]);
  });

  it('a new plan can be asked for', () => {
    const { result } = renderHook(() => usePlan());
    act(() => actions.setOverride(addDays(today(), 1), 0));
    act(() => actions.setKeptPlan(undefined));
    expect([...days(result.current)]).toEqual([...days(buildPlan(getState(), today(), { fresh: true }))]);
  });
});
