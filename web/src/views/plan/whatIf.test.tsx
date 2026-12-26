import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { addDays, buildPlan, today, type Plan } from '@core';
import { actions, getState, mutate, usePlan } from '../../state/store';
import { tickBlock } from '../today/complete';
import { diffDraft, draftOptions, effectiveDraft, type DraftEdits } from './simulate';

const T = today();

/** What the panel's Apply does. */
function apply(edits: DraftEdits) {
  const s = getState();
  const d = effectiveDraft(s, edits);
  const diff = diffDraft(s, d);
  if (diff.weekly) actions.setWeekly(d.weekly);
  if (diff.targetWeeks || diff.lectureBand || diff.sheetBand) actions.setSettings({ targetWeeks: d.targetWeeks, lectureBand: d.lectureBand, sheetBand: d.sheetBand });
  for (const id of diff.speeds) actions.updateModule(id, { playbackSpeed: d.speeds[id] });
}

describe('What if', () => {
  beforeEach(() => {
    localStorage.clear();
    actions.resetToSample();
  });
  afterEach(cleanup);

  const m = () => getState().modules[0].id;
  const cases: [string, () => DraftEdits][] = [
    ['fewer hours', () => ({ scale: 0.6 })],
    ['a closer target', () => ({ targetWeeks: 5 })],
    ['a wider band', () => ({ lectureBand: [240, 400] })],
    ['a faster module', () => ({ speeds: { [m()]: 2.5 } })],
    ['all at once', () => ({ scale: 1.2, targetWeeks: 6, speeds: { [m()]: 1 } })],
  ];
  for (const [name, edits] of cases)
    it(`shows exactly the plan that applying it gives: ${name}`, () => {
      // A day with work done, timed sessions (so there is a learned pace), a part ticked off and a day off taken.
      mutate((s) => ({
        ...s,
        sessions: s.lectures.filter((l) => l.done).slice(0, 12).map((l, i) => ({ id: `t${i}`, date: addDays(T, -1), kind: 'lecture' as const, refId: l.id, moduleId: l.moduleId, minutes: Math.round(l.durationMin * 0.9), source: 'timer' as const })),
      }));
      const { result } = renderHook(() => usePlan());
      act(() => void tickBlock(result.current.days[0].tasks[0], T));
      act(() => actions.setOverride(addDays(T, 2), 0));
      const s = getState();
      const d = effectiveDraft(s, edits());
      const shown = buildPlan(s, T, draftOptions(d, diffDraft(s, d)));
      act(() => apply(edits()));
      const now = result.current;
      expect(now.finishDate).toBe(shown.finishDate);
      expect(now.targetDate).toBe(shown.targetDate);
      expect(now.loadFactor).toBeCloseTo(shown.loadFactor, 3);
      expect(now.modules.map((x) => x.finishDate)).toEqual(shown.modules.map((x) => x.finishDate));
      const tasks = (p: Plan) => p.days.flatMap((x) => x.tasks);
      expect(tasks(now).map((t) => t.id)).toEqual(tasks(shown).map((t) => t.id));
      // Saved in whole minutes: a split sheet may differ by one or two.
      tasks(now).forEach((t, i) => expect(Math.abs(t.minutes - tasks(shown)[i].minutes)).toBeLessThanOrEqual(2));
    });
});
