import { describe, it, expect } from 'vitest';
import { buildPlan, keptPlanKey, REVISIT_DISMISSED, revisitMinutes, unfinishedQuestions, type AppState, type QuestionStatus, type SheetQuestion } from '../src';
import { demoState } from '../src/demo';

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

describe('questions due for another look, counted in the plan', () => {
  const plain = (over: Partial<AppState> = {}): AppState =>
    ({
      ...demoState(TODAY),
      ...over,
    }) as AppState;
  /** The demo with real modules (sample ones never have revisits) and one finished sheet with questions left over. */
  const withQuestions = (qs: SheetQuestion[], done = true): AppState => {
    const s = plain();
    const sheet = s.sheets.find((x) => !x.done)!;
    return {
      ...s,
      modules: s.modules.map((m) => ({ ...m, origin: 'manual' as const })),
      sheets: s.sheets.map((x) => (x.id === sheet.id ? { ...x, sample: undefined, estMin: 120, questions: qs, done, progress: done ? 1 : 0.5 } : x)),
    };
  };
  const counted = (s: AppState): AppState => ({ ...s, settings: { ...s.settings, countRevisit: 3 } });
  const due = [q('a', 'needs-revision', { laps: [lap('2026-12-10')] }), q('b', 'skipped', { laps: [lap('2026-12-10')] }), q('c', 'needs-revision', { laps: [lap('2026-12-17')] }), q('d', 'solved')];

  it('changes nothing at all until it is asked for', () => {
    const s = withQuestions(due);
    expect(buildPlan(s, TODAY).days.some((d) => d.revisitMin)).toBe(false);
    // Plans kept from before this setting existed still count as the same settings.
    expect(keptPlanKey(s)).toBe(keptPlanKey({ ...s, settings: { ...s.settings, countRevisit: undefined } }));
    expect(JSON.parse(keptPlanKey(s))).toHaveLength(8);
  });

  it('takes their share of the sheet off the day they are due', () => {
    const s = withQuestions(due);
    const before = buildPlan(s, TODAY);
    const after = buildPlan(counted(s), TODAY);
    expect(after.days[0].revisitMin).toBe(60); // two of four questions, 120 minutes
    expect(after.days[0].capacityMin).toBe(before.days[0].capacityMin - 60);
    expect(after.days.find((d) => d.date === '2026-12-20')?.revisitMin).toBe(30);
    expect(after.totals.remainingMin).toBe(before.totals.remainingMin);
    expect(after.finishDate! >= before.finishDate!).toBe(true);
  });

  it('never fills more than a third of a day; the rest waits, and a day off passes it on', () => {
    const many = Array.from({ length: 30 }, (_, i) => q(`x${i}`, 'skipped', { laps: [lap('2026-12-01')] }));
    const s = withQuestions(many);
    s.sheets = s.sheets.map((x) => (x.questions ? { ...x, estMin: 600 } : x));
    expect(revisitMinutes(s, TODAY, 3, [300, 0, 600, 900, 900]).map(Math.round)).toEqual([100, 0, 200, 300, 0]);
  });

  it('does not count a stuck question twice while its sheet is still in the plan', () => {
    const stuck = [q('a', 'stuck', { laps: [lap('2026-12-10')] }), q('b', 'solved')];
    expect(revisitMinutes(withQuestions(stuck, false), TODAY, 3, [300])).toEqual([0]);
    expect(revisitMinutes(withQuestions(stuck, true), TODAY, 3, [300])).toEqual([60]);
  });
});
