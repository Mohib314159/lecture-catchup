import { describe, it, expect } from 'vitest';
import { REVISIT_DISMISSED, unfinishedQuestions, type AppState, type QuestionStatus, type SheetQuestion } from '../src';

const TODAY = '2026-12-18';
const q = (id: string, status: QuestionStatus, over: Partial<SheetQuestion> = {}): SheetQuestion => ({
  id,
  label: id,
  status,
  activeSec: 60,
  ...over,
});
const lap = (day: string) => ({ startedAt: `${day}T11:00:00`, endedAt: `${day}T12:00:00`, sec: 3600, outcome: 'attempted' as const });
const state = (questions: SheetQuestion[], extra: Record<string, unknown> = {}) =>
  ({
    modules: [{ id: 'm1' }],
    sheets: [{ id: 's1', moduleId: 'm1', title: 'Sheet 1', done: true, questions, ...extra }],
  }) as unknown as AppState;
const run = (qs: SheetQuestion[], afterDays?: number) => unfinishedQuestions(state(qs), TODAY, { afterDays });

describe('unfinishedQuestions', () => {
  it('lists stuck, skipped and needs-revision, never solved, dismissed or sample', () => {
    const out = run([
      q('a', 'stuck'),
      q('b', 'skipped'),
      q('c', 'needs-revision'),
      q('d', 'solved', { revisitAt: '2026-12-01' }),
      q('e', 'solved-with-help'),
      q('f', 'attempting'),
      q('g', 'stuck', { revisitAt: REVISIT_DISMISSED }),
    ]);
    expect(out.map((x) => x.label).sort()).toEqual(['a', 'b', 'c']);
    expect(unfinishedQuestions(state([q('a', 'stuck')], { sample: true }), TODAY)).toEqual([]);
  });

  it('is due afterDays after the latest lap, unless revisitAt says otherwise', () => {
    const [a] = run([q('a', 'stuck', { laps: [lap('2026-12-10'), lap('2026-12-16')] })]);
    expect(a).toMatchObject({ lastAttempt: '2026-12-16', dueDate: '2026-12-19', due: false });
    expect(run([q('a', 'stuck', { laps: [lap('2026-12-16')] })], 1)[0].due).toBe(true);
    expect(run([q('a', 'stuck', { laps: [lap('2026-12-10')], revisitAt: '2026-12-25' })])[0]).toMatchObject({ dueDate: '2026-12-25', due: false });
  });

  it('counts again when the question was attempted after the snoozed date', () => {
    const [a] = run([q('a', 'stuck', { laps: [lap('2026-12-17')], revisitAt: '2026-12-15' })]);
    expect(a.dueDate).toBe('2026-12-20');
  });

  it('sorts due first, then hardest, then oldest', () => {
    const out = run([
      q('later', 'stuck', { difficulty: 5, laps: [lap('2026-12-17')] }),
      q('easy', 'stuck', { difficulty: 1, laps: [lap('2026-12-01')] }),
      q('hardNew', 'stuck', { difficulty: 4, laps: [lap('2026-12-12')] }),
      q('hardOld', 'stuck', { difficulty: 4, laps: [lap('2026-12-02')] }),
    ]);
    expect(out.map((x) => x.label)).toEqual(['hardOld', 'hardNew', 'easy', 'later']);
  });
});
