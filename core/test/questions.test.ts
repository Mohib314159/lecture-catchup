import { describe, expect, it } from 'vitest';
import {
  canAutoDetect,
  firstFreshId,
  insertSubparts,
  isFresh,
  isTouched,
  lapUnits,
  mergeDetected,
  nextFreshId,
  OUTCOME_STATUS,
  openLapSec,
  runSummary,
  STATUS_LABEL,
  isSheetComplete,
  makeQuestions,
  moveQuestion,
  needsRevision,
  neighbourId,
  nextUnresolvedId,
  questionProgressPatch,
  sheetProgressFromQuestions,
  subpartSuffixes,
  summarize,
  unresolved,
} from '../src/questions';
import type { QuestionStatus, SheetQuestion } from '../src/types';

let n = 0;
const id = () => `id${++n}`;
const qs = (...statuses: QuestionStatus[]): SheetQuestion[] =>
  statuses.map((status, i) => ({ id: `q${i + 1}`, label: String(i + 1), status, activeSec: 0 }));

describe('progress policy', () => {
  it('empty list is 0 and not complete', () => {
    expect(sheetProgressFromQuestions([])).toBe(0);
    expect(sheetProgressFromQuestions(undefined)).toBe(0);
    expect(isSheetComplete([])).toBe(false);
    expect(unresolved([])).toEqual([]);
  });

  it('counts solved, solved-with-help and needs-revision as finished', () => {
    expect(sheetProgressFromQuestions(qs('solved', 'solved-with-help', 'needs-revision', 'not-started'))).toBe(0.75);
  });

  it('stuck, attempting and not-started are unresolved and add nothing', () => {
    const q = qs('stuck', 'attempting', 'not-started', 'solved');
    expect(sheetProgressFromQuestions(q)).toBe(0.25);
    expect(isSheetComplete(q)).toBe(false);
    expect(unresolved(q).map((x) => x.status)).toEqual(['stuck', 'attempting', 'not-started']);
  });

  it('skipped questions leave the denominator instead of inflating the numerator', () => {
    const q = qs('solved', 'skipped', 'skipped', 'skipped');
    expect(sheetProgressFromQuestions(q)).toBe(1);
    expect(isSheetComplete(q)).toBe(true);
    expect(summarize(q).skipped).toBe(3);
    // skipping does not mask remaining work
    expect(sheetProgressFromQuestions(qs('solved', 'skipped', 'stuck'))).toBe(0.5);
  });

  it('a sheet where everything is skipped is not complete and has 0 progress', () => {
    const q = qs('skipped', 'skipped');
    expect(sheetProgressFromQuestions(q)).toBe(0);
    expect(isSheetComplete(q)).toBe(false);
  });

  it('complete needs no unresolved question', () => {
    expect(isSheetComplete(qs('solved', 'solved-with-help', 'skipped', 'needs-revision'))).toBe(true);
    expect(isSheetComplete(qs('solved', 'stuck'))).toBe(false);
    expect(isSheetComplete(qs('solved', 'attempting'))).toBe(false);
  });

  it('needs-revision is reported separately but counts as finished', () => {
    const q = qs('needs-revision', 'solved');
    expect(needsRevision(q).map((x) => x.id)).toEqual(['q1']);
    expect(isSheetComplete(q)).toBe(true);
  });

  it('summarize sums active seconds and counts', () => {
    const q = qs('solved', 'stuck');
    q[0].activeSec = 100;
    q[1].activeSec = 50;
    const s = summarize(q);
    expect(s.activeSec).toBe(150);
    expect(s.counts.stuck).toBe(1);
    expect(s.total).toBe(2);
  });
});

describe('questionProgressPatch', () => {
  it('returns null with no questions or a manual override', () => {
    expect(questionProgressPatch({ done: false })).toBeNull();
    expect(questionProgressPatch({ done: false, questions: [] })).toBeNull();
    expect(questionProgressPatch({ done: false, questions: qs('solved'), progressOverride: true })).toBeNull();
  });
  it('sets done and progress 1 when complete, keeping an earlier doneAt', () => {
    const p = questionProgressPatch({ done: false, questions: qs('solved', 'skipped') }, '2026-12-19T10:00:00.000Z');
    expect(p).toEqual({ progress: 1, done: true, doneAt: '2026-12-19T10:00:00.000Z' });
    const again = questionProgressPatch(
      { done: true, doneAt: '2026-12-01T00:00:00.000Z', questions: qs('solved') },
      '2026-12-19T10:00:00.000Z',
    );
    expect(again?.doneAt).toBe('2026-12-01T00:00:00.000Z');
  });
  it('reopens a sheet when a question becomes unresolved and never reports 1 while incomplete', () => {
    const p = questionProgressPatch({ done: true, doneAt: 'x', questions: qs('solved', 'stuck') });
    expect(p).toEqual({ progress: 0.5, done: false, doneAt: undefined });
  });
});

describe('list helpers', () => {
  it('makeQuestions numbers 1..N and clamps', () => {
    expect(makeQuestions(3, id).map((q) => q.label)).toEqual(['1', '2', '3']);
    expect(makeQuestions(0, id)).toHaveLength(1);
    expect(makeQuestions(999, id)).toHaveLength(60);
  });
  it('subpart suffixes', () => {
    expect(subpartSuffixes('alpha', 4)).toEqual(['a', 'b', 'c', 'd']);
    expect(subpartSuffixes('roman', 4)).toEqual(['i', 'ii', 'iii', 'iv']);
  });
  it('untouched parent is replaced by subparts; touched parent is kept', () => {
    const base = makeQuestions(3, id);
    const a = insertSubparts(base, base[1].id, 'alpha', 3, id);
    expect(a.map((q) => q.label)).toEqual(['1', '2a', '2b', '2c', '3']);
    const touched = base.map((q, i) => (i === 1 ? { ...q, status: 'attempting' as const } : q));
    const b = insertSubparts(touched, touched[1].id, 'roman', 2, id);
    expect(b.map((q) => q.label)).toEqual(['1', '2', '2(i)', '2(ii)', '3']);
  });
  it('does not duplicate labels', () => {
    const base = insertSubparts(makeQuestions(2, id), 'x', 'alpha', 2, id);
    expect(base).toHaveLength(2);
    const once = insertSubparts(makeQuestions(1, id), makeQuestions(1, id)[0].id, 'alpha', 2, id);
    expect(once).toHaveLength(1);
  });
  it('moveQuestion clamps and returns same array when unchanged', () => {
    const q = qs('solved', 'stuck', 'skipped');
    expect(moveQuestion(q, 'q1', -1)).toBe(q);
    expect(moveQuestion(q, 'q1', 5).map((x) => x.id)).toEqual(['q2', 'q3', 'q1']);
  });
  it('nextUnresolvedId wraps and skips the current question', () => {
    const q = qs('stuck', 'solved', 'attempting');
    expect(nextUnresolvedId(q, 'q1')).toBe('q3');
    expect(nextUnresolvedId(q, 'q3')).toBe('q1');
    expect(nextUnresolvedId(qs('solved', 'skipped'), 'q1')).toBeUndefined();
    expect(nextUnresolvedId(qs('stuck'), 'q1')).toBeUndefined();
  });
  it('neighbourId steps without wrapping', () => {
    const q = qs('solved', 'solved', 'solved');
    expect(neighbourId(q, 'q1', -1)).toBe('q1');
    expect(neighbourId(q, 'q1', 1)).toBe('q2');
    expect(neighbourId(q, 'q3', 1)).toBe('q3');
    expect(neighbourId(q, undefined, 1)).toBe('q1');
  });
});

describe('lap timer helpers', () => {
  it('maps outcomes to statuses and shows stuck as attempted', () => {
    expect(OUTCOME_STATUS).toEqual({ solved: 'solved', attempted: 'stuck', skipped: 'skipped' });
    expect(STATUS_LABEL.stuck).toMatch(/^Attempted/);
    expect(isFresh('not-started') && isFresh('attempting')).toBe(true);
    expect(isFresh('stuck') || isFresh('skipped') || isFresh('solved')).toBe(false);
  });

  it('moves through fresh questions in order, wrapping, and never re-offers attempted or skipped ones', () => {
    const q = qs('solved', 'not-started', 'stuck', 'skipped', 'attempting', 'not-started');
    expect(firstFreshId(q)).toBe('q2');
    expect(nextFreshId(q, 'q2')).toBe('q5');
    expect(nextFreshId(q, 'q5')).toBe('q6');
    expect(nextFreshId(q, 'q6')).toBe('q2'); // wraps to a question left earlier
    expect(nextFreshId(q, 'missing')).toBe('q2');
    expect(nextFreshId(qs('solved', 'stuck', 'skipped'), 'q1')).toBeUndefined();
    expect(nextFreshId(qs('attempting'), 'q1')).toBeUndefined(); // only itself
  });

  it('open lap seconds are the total minus closed laps', () => {
    expect(openLapSec({ activeSec: 300 })).toBe(300);
    const laps = [{ startedAt: 'a', endedAt: 'b', sec: 200, outcome: 'attempted' as const }];
    expect(openLapSec({ activeSec: 260, laps })).toBe(60);
    expect(openLapSec({ activeSec: 100, laps })).toBe(0); // corrected below the laps: never negative
  });

  it('summarises a run and lists what to revisit', () => {
    const q = qs('solved', 'stuck', 'skipped', 'needs-revision');
    q[0].activeSec = 120;
    q[1].activeSec = 300;
    const s = runSummary(q);
    expect(s).toMatchObject({ solved: 2, attempted: 1, skipped: 1, fresh: 0, totalSec: 420, allAttempted: false });
    expect(s.revisit.map((x) => x.id)).toEqual(['q2', 'q3']);
    expect(runSummary(qs('solved', 'stuck')).allAttempted).toBe(true);
    expect(runSummary(qs('solved', 'not-started')).allAttempted).toBe(false);
    expect(runSummary([]).allAttempted).toBe(false);
  });
});

describe('questions from detection', () => {
  const det = [
    { label: '1', page: 1 },
    { label: '2', page: 1 },
    { label: '2(a)', parentLabel: '2', page: 1 },
    { label: '2(b)', parentLabel: '2', page: 2 },
    { label: '3', page: 2 },
  ];

  it('times subquestions separately or only top-level questions', () => {
    expect(lapUnits(det, true).map((d) => d.label)).toEqual(['1', '2(a)', '2(b)', '3']);
    expect(lapUnits(det, false).map((d) => d.label)).toEqual(['1', '2', '3']);
  });

  it('auto-detect only replaces untouched, non-manual questions', () => {
    expect(canAutoDetect(undefined)).toBe(true);
    expect(canAutoDetect(makeQuestions(4, id))).toBe(true);
    const touched = makeQuestions(2, id);
    touched[1] = { ...touched[1], activeSec: 30 };
    expect(isTouched(touched[1])).toBe(true);
    expect(canAutoDetect(touched)).toBe(false);
    expect(canAutoDetect([{ ...makeQuestions(1, id)[0], origin: 'manual' }])).toBe(false);
    const lapped = { ...makeQuestions(1, id)[0], laps: [{ startedAt: 'a', endedAt: 'b', sec: 0, outcome: 'skipped' as const }] };
    expect(isTouched(lapped)).toBe(true);
  });

  it('builds detected questions with page, parent and origin', () => {
    const m = mergeDetected([], det, true, id);
    expect(m.questions.map((q) => [q.label, q.page, q.parentLabel, q.origin])).toEqual([
      ['1', 1, undefined, 'detected'],
      ['2(a)', 1, '2', 'detected'],
      ['2(b)', 2, '2', 'detected'],
      ['3', 2, undefined, 'detected'],
    ]);
    expect(m).toMatchObject({ added: 4, removed: 0, kept: 0 });
  });

  it('detect again keeps manual and touched questions, reuses same labels and drops untouched leftovers', () => {
    const existing: SheetQuestion[] = [
      { id: 'a', label: '1', status: 'solved', activeSec: 400, origin: 'detected', page: 1 },
      { id: 'b', label: 'Bonus', status: 'not-started', activeSec: 0, origin: 'manual' },
      { id: 'c', label: '4', status: 'not-started', activeSec: 0, origin: 'detected' },
      { id: 'd', label: '3', status: 'not-started', activeSec: 0 },
    ];
    const m = mergeDetected(existing, det, true, id);
    expect(m.questions.map((q) => q.label)).toEqual(['1', 'Bonus', '2(a)', '2(b)', '3']);
    expect(m.questions[0]).toBe(existing[0]); // untouched object: status and time kept
    expect(m.questions.find((q) => q.label === '3')!.id).toBe('d');
    expect(m.questions.find((q) => q.label === '3')!.page).toBe(2); // page filled in
    expect(m).toMatchObject({ added: 2, removed: 1, kept: 1 });
  });

  it('never double counts a kept parent or subquestion', () => {
    const parentTouched: SheetQuestion[] = [{ id: 'p', label: '2', status: 'stuck', activeSec: 90 }];
    const m = mergeDetected(parentTouched, det, true, id);
    expect(m.questions.map((q) => q.label)).toEqual(['1', '2', '3']);
    const subTouched: SheetQuestion[] = [{ id: 's', label: '2(a)', parentLabel: '2', status: 'solved', activeSec: 90 }];
    const m2 = mergeDetected(subTouched, det, false, id);
    expect(m2.questions.map((q) => q.label)).toEqual(['1', '2(a)', '3']);
  });
});
