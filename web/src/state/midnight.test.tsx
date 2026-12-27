import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { addDays, buildPlan } from '@core';
import { tickBlock } from '../views/today/complete';
import { actions, getState, mutate, usePlan, useToday } from './store';

describe('a page left open past midnight', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 24, 23, 59, 30));
    localStorage.clear();
    actions.resetToSample();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('moves on to the new day by itself, and carries over what was not done', () => {
    const { result } = renderHook(() => usePlan());
    expect(result.current.generatedFor).toBe('2026-12-24');
    const [first, second] = result.current.days[0].tasks.filter((t) => !t.isPartial);
    act(() => void tickBlock(first, '2026-12-24'));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(result.current.generatedFor).toBe('2026-12-25');
    const refs = result.current.days.flatMap((d) => d.tasks.map((t) => t.refId));
    expect(refs).not.toContain(first.refId);
    expect(refs).toContain(second.refId);
    // The new day's plan is the one kept from here on.
    expect(getState().kept!.items.every(([, date]) => date >= '2026-12-25')).toBe(true);
    expect(buildPlan(getState(), '2026-12-25').days[0].tasks.map((t) => t.id)).toEqual(result.current.days[0].tasks.map((t) => t.id));
  });

  it('notices on waking, without waiting', () => {
    const { result } = renderHook(() => useToday());
    vi.setSystemTime(new Date(2026, 11, 27, 8, 0));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(result.current).toBe('2026-12-27');
  });

  it('stops looking when nothing on screen needs it', () => {
    const { unmount } = renderHook(() => useToday());
    const running = vi.getTimerCount();
    unmount();
    expect(vi.getTimerCount()).toBe(running - 1);
  });

  it('a part ticked off yesterday takes nothing off today', () => {
    mutate((s) => ({ ...s, doneParts: { date: '2026-12-24', lecture: 200, sheet: 100 } }));
    const with1 = buildPlan(getState(), '2026-12-25', { fresh: true });
    const { doneParts: _, ...rest } = getState();
    expect(with1).toEqual(buildPlan(rest, '2026-12-25', { fresh: true }));
  });

  it('the day after the last task there is nothing to do and nothing late', () => {
    const plan = buildPlan(getState(), '2026-12-24');
    const after = addDays(plan.finishDate!, 1);
    mutate((s) => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, done: true, doneAt: `${plan.finishDate}T10:00:00.000Z` })), sheets: s.sheets.map((x) => ({ ...x, done: true, progress: 1, doneAt: `${plan.finishDate}T10:00:00.000Z` })) }));
    const p = buildPlan(getState(), after);
    expect(p).toMatchObject({ finishDate: null, feasible: true, shortfallMin: 0, loadFactor: 0, warnings: [], unscheduled: [] });
    expect(p.days.flatMap((d) => d.tasks)).toEqual([]);
  });
});
