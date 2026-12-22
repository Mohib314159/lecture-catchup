// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const opened: { kind: string; refId: string }[] = [];
vi.mock('./workspace', () => ({ openTask: (t: { kind: string; refId: string }) => void opened.push({ kind: t.kind, refId: t.refId }) }));
const detected = { list: null as null | { label: string; parentLabel?: string; page: number }[] };
vi.mock('../integrations/pdf/detect-questions', () => ({ detectQuestionsForResource: async () => detected.list }));

import { isSheetComplete, runSummary } from '@core/questions';
import type { SheetQuestion } from '@core';
import {
  commitSegment,
  detectSheetQuestions,
  lapTimer,
  questionActions,
  LapTimer,
  RELOAD_GRACE_MS,
  SLEEP_GAP_MS,
  type Segment,
} from './questions';
import { _resetSession, session } from './session';
import { mkModule, mkSheet, mkState } from '../../../core/test/helpers/fixtures';
import { actions, getState } from './store';
import { timer } from './timer';

const T0 = new Date('2026-12-18T10:00:00').getTime();
const SEC = 1000;
const MIN = 60_000;
/** Real time passing with the 1 s interval firing, like a page left open. */
const run = (ms: number) => vi.advanceTimersByTime(ms);
/** Wall clock jumps with no ticks at all (laptop asleep, page closed). */
const jump = (ms: number) => vi.setSystemTime(Date.now() + ms);

let sheetId = '';
const sheet = () => getState().sheets.find((x) => x.id === sheetId)!;
const q = (i: number): SheetQuestion => sheet().questions![i];
const runOf = () => lapTimer.run(sheetId);
const lapSec = (i: number) => lapTimer.lapSec(sheetId, q(i));
const sheetMinutes = () => getState().sessions.filter((s) => s.refId === sheetId).reduce((a, s) => a + s.minutes, 0);

function setup(n = 4) {
  const s = getState().sheets.find((x) => !x.done)!;
  sheetId = s.id;
  actions.updateSheet(sheetId, { progress: 0, done: false, questions: undefined, progressOverride: undefined, actualMin: 0 });
  questionActions.quickSetup(sheetId, n);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  localStorage.clear();
  opened.length = 0;
  _resetSession();
  actions.resetToSample();
  lapTimer._reset();
  timer.discard();
  detected.list = null;
  setup();
});

afterEach(() => {
  session.stop();
  lapTimer._reset();
  timer.discard();
  _resetSession();
  vi.useRealTimers();
});

describe('automatic lap timer', () => {
  it('opening the workspace starts the first question at once', () => {
    lapTimer.open(sheetId);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    expect(q(0).status).toBe('attempting');
    expect(sheet().selectedQuestionId).toBe(q(0).id);
    run(42 * SEC);
    expect(lapSec(0)).toBe(42);
  });

  it('a press records the lap, sets the status, advances and starts the next timer immediately', () => {
    lapTimer.open(sheetId);
    run(95 * SEC);
    const pressAt = Date.now();
    lapTimer.press(sheetId, 'solved');
    const lap = q(0).laps![0];
    expect(lap).toMatchObject({ sec: 95, outcome: 'solved', endedAt: new Date(pressAt).toISOString(), startedAt: new Date(T0).toISOString() });
    expect(q(0).status).toBe('solved');
    expect(q(0).activeSec).toBe(95);
    expect(runOf()!.questionId).toBe(q(1).id);
    expect(runOf()!.since).toBe(pressAt);
    expect(q(1).status).toBe('attempting');
    expect(lapSec(1)).toBe(0);
    run(30 * SEC);
    expect(lapSec(1)).toBe(30);
  });

  it('attempted and skipped stay outstanding, are not offered again, and the last press ends in the summary', () => {
    lapTimer.open(sheetId);
    run(60 * SEC);
    lapTimer.press(sheetId, 'attempted');
    run(10 * SEC);
    lapTimer.press(sheetId, 'skipped');
    run(120 * SEC);
    lapTimer.press(sheetId, 'solved');
    run(30 * SEC);
    lapTimer.press(sheetId, 'solved');
    expect(sheet().questions!.map((x) => x.status)).toEqual(['stuck', 'skipped', 'solved', 'solved']);
    expect(runOf()!.questionId).toBeUndefined();
    expect(lapTimer.running()).toBeNull();
    const sum = runSummary(sheet().questions);
    expect(sum).toMatchObject({ solved: 2, attempted: 1, skipped: 1, fresh: 0, totalSec: 220 });
    expect(sum.revisit.map((x) => x.label)).toEqual(['1', '2']);
    expect(isSheetComplete(sheet().questions)).toBe(false); // attempted is not solved
    // opening again keeps the summary: nothing is timed until a question is revisited
    lapTimer.open(sheetId);
    expect(lapTimer.running()).toBeNull();
  });

  it('never pauses for inactivity: two hours with no input are all counted', () => {
    lapTimer.open(sheetId);
    run(2 * 3600 * SEC);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    expect(lapSec(0)).toBe(7200);
    lapTimer.press(sheetId, 'solved');
    expect(q(0).laps![0].sec).toBe(7200);
  });

  it('a throttled tab (ticks minutes apart, under the sleep limit) still counts everything', () => {
    lapTimer.open(sheetId);
    run(5 * MIN);
    jump(20 * MIN);
    run(SEC);
    expect(lapTimer.isRunningOn(sheetId)).toBe(true);
    expect(lapSec(0)).toBe(25 * 60 + 1);
  });

  it('computer sleep: the gap is not counted, the lap is paused with a note, and can be added back', () => {
    lapTimer.open(sheetId);
    run(10 * MIN);
    jump(2 * 3600 * SEC);
    run(SEC);
    expect(lapTimer.running()).toBeNull();
    expect(runOf()!.paused).toBe('sleep');
    expect(q(0).activeSec).toBe(600);
    expect(runOf()!.slept!.sec).toBeGreaterThanOrEqual(7200);
    // Resume carries on from the banked time
    lapTimer.resume(sheetId);
    run(5 * SEC);
    expect(lapSec(0)).toBe(605);
    lapTimer.countSleep(sheetId);
    expect(q(0).activeSec).toBeGreaterThanOrEqual(600 + 7200);
    expect(runOf()!.slept).toBeUndefined();
  });

  it('pause and resume: paused time is not counted; Pause survives reopening, leaving resumes on reopening', () => {
    lapTimer.open(sheetId);
    run(30 * SEC);
    lapTimer.pause(sheetId);
    expect(q(0).activeSec).toBe(30);
    run(10 * MIN);
    expect(lapSec(0)).toBe(30);
    lapTimer.leave(sheetId);
    lapTimer.open(sheetId); // explicit pause is restored, not undone
    expect(lapTimer.running()).toBeNull();
    lapTimer.resume(sheetId);
    run(15 * SEC);
    expect(lapSec(0)).toBe(45);
    lapTimer.leave(sheetId); // navigating away
    expect(runOf()!.paused).toBe('left');
    run(5 * MIN);
    lapTimer.open(sheetId); // coming back starts it again
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    expect(lapSec(0)).toBe(45);
  });

  it('a press while paused records the banked lap and starts the next question', () => {
    lapTimer.open(sheetId);
    run(50 * SEC);
    lapTimer.pause(sheetId);
    run(3 * MIN);
    lapTimer.press(sheetId, 'attempted');
    expect(q(0).laps![0].sec).toBe(50);
    expect(lapTimer.isRunningOn(sheetId, q(1).id)).toBe(true);
  });
});

describe('undo', () => {
  it('reverts the last press exactly; the seconds since the press return to that question', () => {
    lapTimer.open(sheetId);
    run(70 * SEC);
    lapTimer.press(sheetId, 'solved');
    lapTimer.rate(sheetId, q(0).id, 4);
    expect(q(0).difficulty).toBe(4);
    run(5 * SEC);
    expect(lapTimer.undo(sheetId)).toBe(true);
    expect(q(0)).toMatchObject({ status: 'attempting', activeSec: 75 }); // the 5 s since the press came back
    expect(q(0).laps).toEqual([]);
    expect(q(0).difficulty).toBeUndefined();
    expect(q(1)).toMatchObject({ status: 'not-started', activeSec: 0 });
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    expect(lapSec(0)).toBe(75);
    run(5 * SEC);
    lapTimer.press(sheetId, 'attempted');
    expect(q(0).laps!.map((l) => [l.sec, l.outcome])).toEqual([[80, 'attempted']]);
    expect(lapTimer.undo(sheetId)).toBe(true);
    expect(lapTimer.undo(sheetId)).toBe(false); // only the last press
  });

  it('moves time the next question banked (a pause in between) back without touching the sheet total', () => {
    lapTimer.open(sheetId);
    run(30 * SEC);
    lapTimer.press(sheetId, 'skipped');
    run(90 * SEC);
    lapTimer.pause(sheetId);
    const actual = sheet().actualMin;
    expect(q(1).activeSec).toBe(90);
    lapTimer.undo(sheetId);
    expect(q(1)).toMatchObject({ activeSec: 0, status: 'not-started' });
    expect(q(0)).toMatchObject({ activeSec: 120, status: 'attempting' });
    expect(sheet().actualMin).toBe(actual);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
  });

  it('undoes the final press back out of the summary', () => {
    setup(1);
    lapTimer.open(sheetId);
    run(20 * SEC);
    lapTimer.press(sheetId, 'solved');
    expect(sheet().done).toBe(true);
    lapTimer.undo(sheetId);
    expect(sheet().done).toBe(false);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    expect(lapSec(0)).toBe(20);
  });

  it('survives a reload', () => {
    lapTimer.open(sheetId);
    run(40 * SEC);
    lapTimer.press(sheetId, 'solved');
    run(2 * SEC);
    lapTimer._reload();
    expect(lapTimer.undo(sheetId)).toBe(true);
    expect(q(0).laps).toEqual([]);
  });
});

describe('revisiting', () => {
  it('banks the current lap without changing its status and times the clicked question', () => {
    lapTimer.open(sheetId);
    run(40 * SEC);
    lapTimer.revisit(sheetId, q(2).id);
    expect(q(0)).toMatchObject({ activeSec: 40, status: 'attempting' });
    expect(q(0).laps ?? []).toEqual([]);
    expect(lapTimer.isRunningOn(sheetId, q(2).id)).toBe(true);
    run(10 * SEC);
    lapTimer.press(sheetId, 'solved');
    // next fresh after 3 is 4, then wraps round to 1 (left earlier) and 2
    expect(runOf()!.questionId).toBe(q(3).id);
    lapTimer.press(sheetId, 'solved');
    expect(runOf()!.questionId).toBe(q(0).id);
    expect(lapSec(0)).toBe(40); // carries on with the time it had
    run(20 * SEC);
    lapTimer.press(sheetId, 'solved');
    expect(q(0).laps![0].sec).toBe(60);
  });

  it('revisiting a question from the summary times it again and returns to the summary', () => {
    setup(2);
    lapTimer.open(sheetId);
    lapTimer.press(sheetId, 'attempted');
    lapTimer.press(sheetId, 'solved');
    expect(lapTimer.running()).toBeNull();
    lapTimer.revisit(sheetId, q(0).id);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    run(90 * SEC);
    lapTimer.press(sheetId, 'solved');
    expect(q(0).laps!.map((l) => l.outcome)).toEqual(['attempted', 'solved']);
    expect(lapTimer.running()).toBeNull();
    expect(sheet().done).toBe(true);
  });
});

describe('restore', () => {
  it('a reload mid-lap keeps the exact elapsed time and counts nothing twice', () => {
    lapTimer.open(sheetId);
    run(95 * SEC);
    jump(3 * SEC); // the page reloads
    lapTimer._reload();
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    expect(q(0).activeSec).toBe(0); // nothing committed by the reload
    expect(lapSec(0)).toBe(98);
    run(2 * SEC);
    lapTimer.press(sheetId, 'solved');
    expect(q(0).activeSec).toBe(100);
    expect(q(0).laps![0].sec).toBe(100);
    expect(sheetMinutes()).toBe(1);
  });

  it('closing the page pauses at the moment it closed; reopening resumes with the same lap time', () => {
    lapTimer.open(sheetId);
    run(2 * MIN);
    lapTimer.pageHide();
    jump(10 * MIN);
    lapTimer._reload();
    expect(lapTimer.running()).toBeNull();
    expect(runOf()!.paused).toBe('closed');
    expect(q(0).activeSec).toBe(120);
    lapTimer.open(sheetId);
    expect(lapSec(0)).toBe(120);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
  });

  it('a restart after the computer slept (no page close) pauses with the sleep note', () => {
    lapTimer.open(sheetId);
    run(3 * MIN);
    jump(SLEEP_GAP_MS + 5 * MIN);
    lapTimer._reload();
    expect(runOf()!.paused).toBe('sleep');
    expect(runOf()!.slept).toBeDefined();
    expect(q(0).activeSec).toBe(180);
  });

  it('a reload just inside the grace period keeps running continuously', () => {
    lapTimer.open(sheetId);
    run(10 * SEC);
    lapTimer.pageHide();
    jump(RELOAD_GRACE_MS - SEC);
    lapTimer._reload();
    expect(lapTimer.isRunningOn(sheetId)).toBe(true);
    expect(lapSec(0)).toBe(10 + RELOAD_GRACE_MS / 1000 - 1);
  });

  it('a paused lap restores paused, with its question', () => {
    lapTimer.open(sheetId);
    lapTimer.press(sheetId, 'solved');
    run(25 * SEC);
    lapTimer.pause(sheetId);
    lapTimer._reload();
    lapTimer.open(sheetId);
    expect(lapTimer.running()).toBeNull();
    expect(runOf()).toMatchObject({ questionId: q(1).id, paused: 'user' });
    expect(lapSec(1)).toBe(25);
  });
});

describe('one timer: no double counting with the focus timer or the session', () => {
  it('a focus timer on the same sheet is absorbed into the lap and logged once', () => {
    timer.start({ kind: 'sheet', refId: 'nope', title: 'x', moduleId: 'm' }); // unrelated sheet: plain focus timer
    timer.discard();
    actions.updateSheet(sheetId, { questions: undefined });
    timer.start({ kind: 'sheet', refId: sheetId, title: 'Sheet', moduleId: sheet().moduleId }); // no questions yet: focus timer runs
    expect(localStorage.getItem('lc:timer')).not.toBeNull();
    run(5 * MIN);
    questionActions.quickSetup(sheetId, 3);
    lapTimer.open(sheetId);
    expect(localStorage.getItem('lc:timer')).toBeNull();
    expect(lapSec(0)).toBe(300);
    run(MIN);
    lapTimer.press(sheetId, 'solved');
    expect(q(0).activeSec).toBe(360);
    expect(sheetMinutes()).toBe(6);
    expect(getState().sessions.filter((s) => s.refId === sheetId && s.source === 'timer')).toHaveLength(0);
  });

  it('starting the focus timer on a sheet with questions resumes its lap instead', () => {
    timer.start({ kind: 'sheet', refId: sheetId, title: 'Sheet', moduleId: sheet().moduleId });
    expect(localStorage.getItem('lc:timer')).toBeNull();
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
  });

  it('a focus timer on another task pauses the lap, and a lap stops the focus timer', () => {
    const lecture = getState().lectures[0];
    lapTimer.open(sheetId);
    run(2 * MIN);
    timer.start({ kind: 'lecture', refId: lecture.id, title: lecture.title, moduleId: lecture.moduleId });
    expect(runOf()).toMatchObject({ paused: 'switched', switchedTo: lecture.title });
    expect(q(0).activeSec).toBe(120);
    run(3 * MIN);
    const before = getState().sessions.length;
    lapTimer.open(sheetId); // back to the sheet
    expect(localStorage.getItem('lc:timer')).toBeNull();
    const added = getState().sessions.slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ kind: 'lecture', minutes: 3 });
    expect(lapSec(0)).toBe(120);
  });

  it('session: the lap times the sheet, pause and break pause the lap, and minutes are logged once', () => {
    // a plan whose only task today is this sheet
    actions.importJSON(
      JSON.stringify(
        mkState({
          modules: [mkModule('m1')],
          sheets: [mkSheet('m1', 1)],
          settings: { startDate: '2026-12-18', targetWeeks: 2, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
        }),
      ),
    );
    setup(3);
    session.start();
    expect(opened).toContainEqual({ kind: 'sheet', refId: sheetId });
    expect(localStorage.getItem('lc:timer')).toBeNull(); // the lap took the task
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    run(4 * MIN);
    session.pause();
    expect(runOf()!.paused).toBe('user');
    run(10 * MIN);
    session.resume();
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    run(2 * MIN);
    session.startBreak();
    expect(runOf()!.paused).toBe('break');
    lapTimer.open(sheetId); // the workspace re-opening does not end the break
    expect(lapTimer.running()).toBeNull();
    session.endBreak();
    expect(lapTimer.isRunningOn(sheetId)).toBe(true);
    run(MIN);
    session.stop();
    expect(runOf()!.paused).toBe('user');
    expect(q(0).activeSec).toBe(7 * 60);
    expect(sheetMinutes()).toBe(7);
  });
});

describe('question list changes', () => {
  it('removing the running question moves the timer to the next fresh one', () => {
    lapTimer.open(sheetId);
    run(10 * SEC);
    const gone = q(0).id;
    questionActions.remove(sheetId, gone);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    expect(q(0).id).not.toBe(gone);
  });

  it('fixTime banks the running segment first and keeps running', () => {
    lapTimer.open(sheetId);
    run(5 * MIN);
    questionActions.fixTime(sheetId, q(0).id, 60);
    expect(q(0).activeSec).toBe(60);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    run(10 * SEC);
    expect(lapSec(0)).toBe(70);
  });
});

describe('automatic detection', () => {
  const det = [
    { label: '1', page: 1 },
    { label: '2', page: 1 },
    { label: '2(a)', parentLabel: '2', page: 1 },
    { label: '2(b)', parentLabel: '2', page: 2 },
  ];

  beforeEach(() => {
    actions.updateSheet(sheetId, { questions: undefined, resourceId: 'r1', questionsDetectedFrom: undefined });
  });

  it('creates detected questions once per PDF, timing subquestions separately', async () => {
    detected.list = det;
    const r = await detectSheetQuestions(sheetId);
    expect(r).toMatchObject({ status: 'done', count: 3 });
    expect(sheet().questions!.map((x) => [x.label, x.page, x.origin])).toEqual([
      ['1', 1, 'detected'],
      ['2(a)', 1, 'detected'],
      ['2(b)', 2, 'detected'],
    ]);
    expect(sheet().questionsDetectedFrom).toMatchObject({ resourceId: 'r1', count: 4 });
    expect(await detectSheetQuestions(sheetId)).toEqual({ status: 'skipped' });
  });

  it('an unreadable PDF is retried later; nothing found is recorded', async () => {
    detected.list = null;
    expect(await detectSheetQuestions(sheetId)).toEqual({ status: 'unavailable' });
    expect(sheet().questionsDetectedFrom).toBeUndefined();
    detected.list = [];
    expect(await detectSheetQuestions(sheetId)).toEqual({ status: 'none-found' });
    expect(sheet().questionsDetectedFrom).toMatchObject({ count: 0 });
    expect(sheet().questions).toBeUndefined();
  });

  it('never replaces manual questions or ones with time; Detect again merges and keeps them', async () => {
    questionActions.quickSetup(sheetId, 2);
    lapTimer.open(sheetId);
    run(30 * SEC);
    detected.list = det;
    expect(await detectSheetQuestions(sheetId)).toEqual({ status: 'skipped' });
    expect(sheet().questions!.map((x) => x.label)).toEqual(['1', '2']);
    const r = await detectSheetQuestions(sheetId, { force: true });
    expect(r.status).toBe('done');
    // '1' (timed, manual) kept with its time; manual '2' kept and stands in for 2(a), 2(b)
    expect(sheet().questions!.map((x) => x.label)).toEqual(['1', '2']);
    expect(q(0).activeSec).toBe(30);
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
  });

  it('keeps a hand-set percentage when detected questions first appear', async () => {
    actions.updateSheet(sheetId, { progress: 0.4 });
    detected.list = det;
    await detectSheetQuestions(sheetId);
    expect(sheet().progressOverride).toBe(true);
    expect(sheet().progress).toBe(0.4);
  });
});

describe('committing to the store', () => {
  const seg = (questionId: string, startMs: number, sec: number): Segment => ({ sheetId, questionId, startedAt: startMs, endedAt: startMs + sec * 1000, sec });

  it('adds activeSec, whole minutes to actualMin and one merged workspace session', () => {
    const sessions0 = getState().sessions.length;
    commitSegment(seg(q(0).id, Date.now() - 200_000, 150));
    expect(q(0).activeSec).toBe(150);
    expect(sheet().actualMin).toBe(2);
    commitSegment(seg(q(0).id, Date.now() - 40_000, 30)); // 180 s -> 3 min, merged
    const added = getState().sessions.slice(sessions0);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ kind: 'sheet', source: 'workspace', questionId: q(0).id, minutes: 3, refId: sheetId });
  });

  it('ignores segments for questions that no longer exist', () => {
    const n = getState().sessions.length;
    commitSegment(seg('gone', Date.now(), 300));
    expect(getState().sessions.length).toBe(n);
  });
});

describe('lap timer: several windows and midnight', () => {
  it('splits a lap across local midnight between the two days', () => {
    vi.setSystemTime(new Date('2026-12-18T23:50:00').getTime());
    lapTimer.open(sheetId);
    run(25 * MIN);
    lapTimer.pause(sheetId, 'user');
    const mine = getState().sessions.filter((s) => s.refId === sheetId);
    expect(mine.map((s) => [s.date, s.minutes])).toEqual([
      ['2026-12-18', 10],
      ['2026-12-19', 15],
    ]);
    expect(q(0).activeSec).toBe(25 * 60);
  });

  it('a second window ticks a lap it learns about from storage', () => {
    const other = new LapTimer();
    lapTimer.open(sheetId);
    other.external();
    const seen = vi.fn();
    other.subscribe(seen);
    run(3 * SEC);
    expect(seen).toHaveBeenCalled();
    other._reset();
  });

  it('closing the workspace window while another stays open ends the lap at the close', () => {
    lapTimer.open(sheetId);
    const other = new LapTimer();
    other.restore();
    run(30 * SEC);
    lapTimer.pageHide();
    clearInterval((lapTimer as unknown as { interval: ReturnType<typeof setInterval> }).interval); // that window is gone
    other.external();
    run(5 * MIN);
    expect(other.running()).toBeNull();
    expect(q(0).activeSec).toBe(30);
  });
});

describe('lap timer: throttled hidden tab', () => {
  it('a second window opened a minute after the last tick does not pause the lap', () => {
    lapTimer.open(sheetId);
    run(10 * SEC);
    jump(60 * SEC); // a hidden tab's timers are throttled: no heartbeat
    const other = new LapTimer();
    other.restore();
    expect(other.running()).not.toBeNull();
    other._reset();
  });
});
