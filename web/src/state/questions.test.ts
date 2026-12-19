import { beforeEach, describe, expect, it } from 'vitest';
import {
  commitSegment,
  HIDDEN_LIMIT_MS,
  IDLE_LIMIT_MS,
  QuestionTimer,
  questionTimer,
  questionActions,
  type Segment,
} from './questions';
import { actions, getState } from './store';

function mem() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

function setup(t0 = 1_000_000, storage = mem()) {
  let t = t0;
  const segs: Segment[] = [];
  const mk = (s = storage) => new QuestionTimer({ now: () => t, storage: s, onCommit: (x) => segs.push(x) });
  const eng = mk();
  /** Advance with a tick every second, like the real interval. */
  const run = (ms: number, activeEvery = 0) => {
    for (let i = 0; i < ms / 1000; i++) {
      t += 1000;
      if (activeEvery && i % activeEvery === 0) eng.activity();
      eng.tick();
    }
  };
  return { eng, segs, storage, mk, run, jump: (ms: number) => (t += ms), now: () => t };
}

describe('QuestionTimer engine', () => {
  it('counts active time and commits on pause', () => {
    const { eng, segs, run } = setup();
    eng.start('s', 'q1');
    run(90_000, 5);
    expect(eng.snapshot().pendingSec).toBe(90);
    expect(eng.pause()).toBe(90);
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ sheetId: 's', questionId: 'q1', sec: 90 });
    expect(eng.snapshot().running).toBe(false);
  });

  it('only one question runs: starting another commits the first', () => {
    const { eng, segs, run } = setup();
    eng.start('s', 'q1');
    run(30_000, 5);
    eng.start('s', 'q2');
    run(10_000, 5);
    eng.pause();
    expect(segs.map((x) => [x.questionId, x.sec])).toEqual([['q1', 30], ['q2', 10]]);
  });

  it('starting the question that is already running changes nothing', () => {
    const { eng, segs, run } = setup();
    eng.start('s', 'q1');
    run(5000, 1);
    eng.start('s', 'q1');
    expect(segs).toHaveLength(0);
    expect(eng.snapshot().pendingSec).toBe(5);
  });

  it('auto-pauses after 5 minutes without input and counts only up to the last input', () => {
    const { eng, segs, run } = setup();
    eng.start('s', 'q1');
    run(60_000, 1); // active for a minute
    run(IDLE_LIMIT_MS + 5000); // no input
    const snap = eng.snapshot();
    expect(snap.running).toBe(false);
    expect(segs).toHaveLength(1);
    expect(segs[0].sec).toBe(60);
    expect(snap.notice?.kind).toBe('idle');
    expect(snap.notice?.keepable).toBe(true);
    expect(snap.notice!.sec).toBeGreaterThanOrEqual(300);
  });

  it('keeping idle time commits it as an extra segment; discarding leaves it out', () => {
    const a = setup();
    a.eng.start('s', 'q1');
    a.run(60_000, 1);
    a.run(IDLE_LIMIT_MS + 1000);
    const excluded = a.eng.snapshot().notice!.sec;
    a.eng.keepNotice();
    expect(a.segs).toHaveLength(2);
    expect(a.segs[1].sec).toBe(excluded);
    expect(a.eng.snapshot().notice).toBeNull();

    const b = setup();
    b.eng.start('s', 'q1');
    b.run(60_000, 1);
    b.run(IDLE_LIMIT_MS + 1000);
    b.eng.dismissNotice();
    expect(b.segs).toHaveLength(1);
  });

  it('auto-pauses when the tab was hidden more than 2 minutes, counting up to the moment it was hidden', () => {
    const { eng, segs, run, jump } = setup();
    eng.start('s', 'q1');
    run(20_000, 1);
    eng.setHidden(true);
    jump(HIDDEN_LIMIT_MS + 30_000); // throttled tab: no ticks at all
    eng.setHidden(false);
    expect(eng.snapshot().running).toBe(false);
    expect(segs[0].sec).toBe(20);
    expect(eng.snapshot().notice?.kind).toBe('hidden');
  });

  it('a short hide (under 2 minutes) keeps running and counts the hidden time', () => {
    const { eng, segs, run, jump } = setup();
    eng.start('s', 'q1');
    run(10_000, 1);
    eng.setHidden(true);
    jump(60_000);
    eng.setHidden(false);
    expect(eng.snapshot().running).toBe(true);
    eng.pause();
    expect(segs[0].sec).toBe(70);
  });

  it('ignores a sleep gap between ticks: nothing after the last tick is counted, and it cannot be kept', () => {
    const { eng, segs, run, jump } = setup();
    eng.start('s', 'q1');
    run(45_000, 1);
    jump(3 * 3600_000); // laptop lid closed
    eng.tick();
    const snap = eng.snapshot();
    expect(snap.running).toBe(false);
    expect(segs).toHaveLength(1);
    expect(segs[0].sec).toBe(45);
    expect(snap.notice).toMatchObject({ kind: 'sleep', keepable: false });
    eng.keepNotice(); // no-op for sleep
    expect(segs).toHaveLength(1);
  });

  it('a reload resumes the same segment with no double counting', () => {
    const s = setup();
    s.eng.start('s', 'q1');
    s.run(40_000, 1);
    // page reloads: old engine disappears without committing, a new one restores
    s.jump(3000);
    const eng2 = s.mk();
    eng2.restore();
    expect(eng2.snapshot().running).toBe(true);
    expect(s.segs).toHaveLength(0);
    expect(eng2.snapshot().pendingSec).toBe(43);
    s.jump(7000);
    expect(eng2.pause()).toBe(50);
    expect(s.segs).toHaveLength(1);
    expect(s.segs[0].sec).toBe(50);
    // nothing left behind to resume twice
    const eng3 = s.mk();
    eng3.restore();
    expect(eng3.snapshot().running).toBe(false);
  });

  it('after a long absence a restore only counts up to the last heartbeat', () => {
    const s = setup();
    s.eng.start('s', 'q1');
    s.run(25_000, 1);
    s.jump(2 * 3600_000);
    const eng2 = s.mk();
    eng2.restore();
    expect(eng2.snapshot().running).toBe(false);
    expect(s.segs).toHaveLength(1);
    expect(s.segs[0].sec).toBe(25);
    expect(eng2.snapshot().notice?.kind).toBe('gap');
  });

  it('two windows never both commit: the older one drops out when a newer one takes over', () => {
    const s = setup();
    s.eng.start('s', 'q1');
    s.run(10_000, 1);
    const eng2 = s.mk();
    eng2.restore();
    s.jump(1000);
    s.eng.tick(); // old window notices the takeover
    expect(s.eng.snapshot().running).toBe(false);
    expect(s.segs).toHaveLength(0);
    eng2.pause();
    expect(s.segs).toHaveLength(1);
  });

  it('carry-over backdates the start (global focus timer handover)', () => {
    const { eng, segs, run } = setup();
    eng.start('s', 'q1', 600);
    run(5000, 1);
    eng.pause();
    expect(segs[0].sec).toBe(605);
  });

  it('abandon discards without committing', () => {
    const { eng, segs, run, storage } = setup();
    eng.start('s', 'q1');
    run(5000, 1);
    eng.abandon();
    expect(segs).toHaveLength(0);
    expect(storage.raw.size).toBe(0);
  });
});

describe('committing to the store', () => {
  beforeEach(() => {
    localStorage.clear();
    actions.resetToSample();
  });

  function sheetWithQuestions(n = 3) {
    const sheetId = getState().sheets[0].id;
    questionActions.quickSetup(sheetId, n);
    const sheet = () => getState().sheets.find((x) => x.id === sheetId)!;
    return { sheetId, sheet, q: (i: number) => sheet().questions![i] };
  }

  const seg = (sheetId: string, questionId: string, startMs: number, sec: number): Segment => ({
    sheetId,
    questionId,
    startedAt: startMs,
    endedAt: startMs + sec * 1000,
    sec,
  });

  it('adds activeSec, whole minutes to actualMin and one workspace session', () => {
    const { sheetId, sheet, q } = sheetWithQuestions();
    const before = sheet().actualMin ?? 0;
    const sessions0 = getState().sessions.length;
    commitSegment(seg(sheetId, q(0).id, Date.now() - 200_000, 150));
    expect(q(0).activeSec).toBe(150);
    expect(sheet().actualMin).toBe(before + 2);
    const added = getState().sessions.slice(sessions0);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ kind: 'sheet', source: 'workspace', questionId: q(0).id, minutes: 2, refId: sheetId });
  });

  it('does not create sub-minute sessions; remainders accumulate until a whole minute', () => {
    const { sheetId, sheet, q } = sheetWithQuestions();
    const sessions0 = getState().sessions.length;
    const base = Date.now() - 600_000;
    commitSegment(seg(sheetId, q(0).id, base, 20));
    commitSegment(seg(sheetId, q(0).id, base + 30_000, 20));
    expect(getState().sessions.length).toBe(sessions0);
    expect(sheet().actualMin ?? 0).toBe(0);
    commitSegment(seg(sheetId, q(0).id, base + 60_000, 25)); // 65s total -> 1 minute
    expect(q(0).activeSec).toBe(65);
    expect(sheet().actualMin).toBe(1);
    expect(getState().sessions.length).toBe(sessions0 + 1);
  });

  it('merges close consecutive segments of one question into a single session', () => {
    const { sheetId, q } = sheetWithQuestions();
    const sessions0 = getState().sessions.length;
    const base = Date.now() - 3600_000;
    commitSegment(seg(sheetId, q(0).id, base, 120));
    commitSegment(seg(sheetId, q(0).id, base + 150_000, 120)); // 30s after the first ended
    const added = getState().sessions.slice(sessions0);
    expect(added).toHaveLength(1);
    expect(added[0].minutes).toBe(4);
    // a different question stays separate
    commitSegment(seg(sheetId, q(1).id, base + 300_000, 120));
    expect(getState().sessions.length).toBe(sessions0 + 2);
  });

  it('segments far apart stay separate sessions', () => {
    const { sheetId, q } = sheetWithQuestions();
    const sessions0 = getState().sessions.length;
    const base = Date.now() - 7200_000;
    commitSegment(seg(sheetId, q(0).id, base, 120));
    commitSegment(seg(sheetId, q(0).id, base + 3600_000, 120));
    expect(getState().sessions.length).toBe(sessions0 + 2);
  });

  it('ignores segments for questions that no longer exist', () => {
    const { sheetId } = sheetWithQuestions();
    const n = getState().sessions.length;
    commitSegment(seg(sheetId, 'gone', Date.now(), 300));
    expect(getState().sessions.length).toBe(n);
  });

  it('fixTime sets activeSec and moves actualMin by the same whole-minute delta', () => {
    const { sheetId, sheet, q } = sheetWithQuestions();
    commitSegment(seg(sheetId, q(0).id, Date.now() - 900_000, 600)); // 10 min
    expect(sheet().actualMin).toBe(10);
    questionActions.fixTime(sheetId, q(0).id, 25 * 60);
    expect(q(0).activeSec).toBe(1500);
    expect(sheet().actualMin).toBe(25);
    questionActions.fixTime(sheetId, q(0).id, 5 * 60); // forgot-to-pause correction downwards
    expect(q(0).activeSec).toBe(300);
    expect(sheet().actualMin).toBe(5);
    questionActions.fixTime(sheetId, q(0).id, 0);
    expect(sheet().actualMin).toBe(0);
  });
});

describe('question actions and progress', () => {
  beforeEach(() => {
    localStorage.clear();
    actions.resetToSample();
  });

  it('writes progress and done from question statuses', () => {
    const id = getState().sheets.find((x) => !x.done)!.id;
    questionActions.quickSetup(id, 2);
    const sh = () => getState().sheets.find((x) => x.id === id)!;
    const [a, b] = sh().questions!;
    questionActions.setStatus(id, a.id, 'solved');
    expect(sh().progress).toBe(0.5);
    expect(sh().done).toBe(false);
    questionActions.setStatus(id, b.id, 'skipped');
    expect(sh().progress).toBe(1);
    expect(sh().done).toBe(true);
    questionActions.setStatus(id, b.id, 'stuck');
    expect(sh().done).toBe(false);
    expect(sh().doneAt).toBeUndefined();
  });

  it('keeps an existing percentage as a manual override instead of overwriting it', () => {
    const id = getState().sheets[0].id;
    actions.updateSheet(id, { progress: 0.4, done: false });
    questionActions.quickSetup(id, 3);
    const sh = () => getState().sheets.find((x) => x.id === id)!;
    expect(sh().progressOverride).toBe(true);
    expect(sh().progress).toBe(0.4);
    questionActions.setStatus(id, sh().questions![0].id, 'solved');
    expect(sh().progress).toBe(0.4);
    questionActions.useQuestionProgress(id);
    expect(sh().progressOverride).toBe(false);
    expect(sh().progress).toBeCloseTo(1 / 3);
  });

  it('removes with undo at the same position', () => {
    const id = getState().sheets[0].id;
    questionActions.quickSetup(id, 4);
    const sh = () => getState().sheets.find((x) => x.id === id)!;
    const target = sh().questions![1];
    const removed = questionActions.remove(id, target.id)!;
    expect(sh().questions!.map((q) => q.label)).toEqual(['1', '3', '4']);
    questionActions.restore(id, removed);
    expect(sh().questions!.map((q) => q.label)).toEqual(['1', '2', '3', '4']);
    expect(sh().selectedQuestionId).toBe(target.id);
  });

  it('setting a resolving status pauses a running timer on that question', () => {
    const id = getState().sheets[0].id;
    questionActions.quickSetup(id, 2);
    const qid = getState().sheets.find((x) => x.id === id)!.questions![0].id;
    questionTimer.start(id, qid);
    expect(questionTimer.isRunningOn(id, qid)).toBe(true);
    questionActions.setStatus(id, qid, 'attempting');
    expect(questionTimer.isRunningOn(id, qid)).toBe(true);
    questionActions.setStatus(id, qid, 'stuck');
    expect(questionTimer.isRunningOn(id, qid)).toBe(false);
  });
});
