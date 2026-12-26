import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { addDays, today, type Plan, type PlanTask } from '@core';
import { completeThrough, setLectureComplete } from '../../state/completion';
import { actions, getState, usePlan } from '../../state/store';
import { tickBlock, toggleRow } from './complete';
import { ledger } from './ledger';
import { buildTodayModel } from './model';

/** Every way there is to tick something on one page and take it back. */
const T = today();
const rows = (p: Plan) => buildTodayModel(getState(), p, ledger.entries(T), null).rows;
const lookOf = (p: Plan) => rows(p).map((r) => [r.refId, r.minutes, r.done]);

describe('ticking and taking it back leaves the plan exactly as it was', () => {
  beforeEach(() => {
    localStorage.clear();
    actions.resetToSample();
  });
  afterEach(cleanup);

  function check(go: (p: Plan) => () => void, pick?: (p: Plan) => boolean) {
    const { result } = renderHook(() => usePlan());
    const before = result.current;
    const look = lookOf(before);
    const items = { lectures: getState().lectures.map((l) => [l.done, l.manualFraction ?? 0]), sheets: getState().sheets.map((x) => [x.done, x.progress]) };
    if (pick) expect(pick(before)).toBe(true);
    let back = () => {};
    act(() => void (back = go(before)));
    expect(result.current).not.toEqual(before);
    act(() => back());
    expect(result.current).toEqual(before);
    expect(lookOf(result.current)).toEqual(look);
    expect({ lectures: getState().lectures.map((l) => [l.done, l.manualFraction ?? 0]), sheets: getState().sheets.map((x) => [x.done, x.progress]) }).toEqual(items);
  }
  const openToday = (p: Plan, ok: (t: PlanTask) => boolean = () => true) => p.days[0].tasks.filter(ok);

  it("today's list: each row in turn, ticked and un-ticked", () => {
    const { result } = renderHook(() => usePlan());
    const n = rows(result.current).length;
    expect(n).toBeGreaterThan(4);
    cleanup();
    for (let i = 0; i < n; i++) {
      check((p) => {
        const row = rows(p)[i];
        toggleRow(row, T);
        // Un-ticking goes through the row as it is drawn once done.
        return () => toggleRow(rows(p).find((r) => r.refId === row.refId && r.done)!, T);
      });
      cleanup();
    }
  });

  it("the message's Undo, from Today, Plan and the keyboard: they all tick a block the same way", () => {
    check((p) => tickBlock(openToday(p)[0], T).undo);
  });

  it('a part of something, and finishing all of it early', () => {
    const part = (p: Plan) => p.days.flatMap((d) => d.tasks).find((t) => t.isPartial)!;
    check((p) => tickBlock(part(p), T).undo, (p) => !!part(p));
    cleanup();
    check((p) => tickBlock({ ...part(p), isPartial: false, fraction: 1 }, T).undo);
  });

  it('a sheet that was part done gets its share back', () => {
    const x = getState().sheets.find((s) => !s.done)!;
    actions.updateSheet(x.id, { progress: 0.4 });
    check(() => {
      actions.setSheetDone(x.id, true);
      return () => actions.setSheetDone(x.id, false);
    });
  });

  it('Backlog: one lecture, and done through a lecture', () => {
    check((p) => {
      const id = openToday(p, (t) => t.kind === 'lecture')[0].refId;
      setLectureComplete(id, true);
      return () => setLectureComplete(id, false);
    });
    cleanup();
    const l = getState().lectures.filter((x) => !x.done)[3];
    check(() => completeThrough(l.moduleId, l.index));
  });

  it('a day off and a short day', () => {
    for (const [date, min] of [[T, 0], [addDays(T, 2), 0], [addDays(T, 1), 45]] as const) {
      check(() => {
        actions.setOverride(date, min);
        return () => actions.setOverride(date, null);
      });
      cleanup();
    }
  });

  it('a part ticked off uses up its time: today is not filled again', () => {
    const { result } = renderHook(() => usePlan());
    const t = result.current.days[0].tasks.find((x) => x.isPartial) ?? { ...result.current.days[0].tasks[0], isPartial: true, fraction: 0.5, minutes: Math.round(result.current.days[0].tasks[0].minutes / 2) };
    const left = result.current.days[0].tasks.reduce((n, x) => n + x.minutes, 0);
    act(() => void tickBlock(t, T));
    act(() => actions.setKeptPlan(undefined));
    const now = result.current.days[0];
    expect(now.tasks.reduce((n, x) => n + x.minutes, 0) + t.minutes).toBeLessThanOrEqual(Math.max(left, now.capacityMin) + 1);
  });
});
