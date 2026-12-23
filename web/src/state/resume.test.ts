// @vitest-environment jsdom
/** "Last place" record, the once-per-launch offer, and reconciling timers after a restart. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./workspace', () => ({ openTask: () => undefined }));

import type { EchoWatchRecord } from '@core';
import { mkLecture, mkSheet } from '../../../core/test/helpers/fixtures';
import {
  RESUME_MAX_AGE_MS,
  _relaunch,
  agoLabel,
  closeResumeOffer,
  currentPlace,
  dismissResume,
  leaveSheet,
  lecturePlace,
  noteLibrary,
  noteSheet,
  resolveResume,
  resumeCardShown,
  resumeLaunch,
  targetHash,
  type ResumeInput,
} from './resume';
import { lapTimer, questionActions, SLEEP_GAP_MS } from './questions';
import { actions, getState } from './store';
import { timer } from './timer';

const T0 = new Date('2026-12-22T10:00:00').getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const stored = () => JSON.parse(localStorage.getItem('lc:resume') ?? 'null');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  localStorage.clear();
  _relaunch();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('resume record', () => {
  it('notes the sheet, page and question at once and writes them shortly after (debounced)', () => {
    noteSheet('s1', { questionId: 'q4' });
    noteSheet('s1', { page: 2 });
    expect(currentPlace()).toEqual({ kind: 'sheet', sheetId: 's1', questionId: 'q4', page: 2, at: T0 });
    expect(stored()).toBeNull();
    vi.advanceTimersByTime(600);
    expect(stored().place).toMatchObject({ kind: 'sheet', sheetId: 's1', questionId: 'q4', page: 2 });
  });

  it('flushes straight away when the page hides', () => {
    noteSheet('s1', { page: 3 });
    window.dispatchEvent(new Event('pagehide'));
    expect(stored().place.page).toBe(3);
  });

  it('a window closing with nothing new to write leaves another window\'s newer place alone', () => {
    noteSheet('s1', { page: 3 });
    vi.advanceTimersByTime(600);
    const other = { v: 1, place: { kind: 'sheet', sheetId: 's2', page: 9, at: T0 + MIN } };
    localStorage.setItem('lc:resume', JSON.stringify(other));
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()).toEqual(other);
  });

  it('a different sheet starts a new place; leaving stamps the time but keeps page and question', () => {
    noteSheet('s1', { page: 5, questionId: 'q1' });
    noteSheet('s2', { questionId: 'q9' });
    expect(currentPlace()).toEqual({ kind: 'sheet', sheetId: 's2', questionId: 'q9', at: T0 });
    vi.setSystemTime(T0 + 40 * MIN);
    leaveSheet('s2');
    leaveSheet('s1'); // not the current place: ignored
    expect(currentPlace()).toEqual({ kind: 'sheet', sheetId: 's2', questionId: 'q9', at: T0 + 40 * MIN });
    noteSheet('s2', { questionId: undefined, finished: true });
    expect(currentPlace()).toMatchObject({ finished: true });
    expect(currentPlace()).not.toHaveProperty('questionId');
  });

  it('a library PDF counts from page 2; page 1 of another PDF does not replace the sheet', () => {
    noteSheet('s1', { page: 2, questionId: 'q4' });
    noteLibrary('r1', 1, 30);
    expect(currentPlace()).toMatchObject({ kind: 'sheet', sheetId: 's1' });
    noteLibrary('r1', 7, 30);
    expect(currentPlace()).toEqual({ kind: 'library', resourceId: 'r1', page: 7, pageCount: 30, at: T0 });
    noteLibrary('r1', 1, 30); // back to the start of the same PDF is still noted
    expect(currentPlace()).toMatchObject({ resourceId: 'r1', page: 1 });
  });

  it('records no time: noting never touches the lap timer or the focus timer', () => {
    noteSheet('s1', { questionId: 'q1', page: 2 });
    expect(lapTimer.running()).toBeNull();
    expect(timer.stop()).toBe(0);
  });
});

describe('once per launch', () => {
  it('the offer uses the record as it was at launch, and ends once you work on something', () => {
    noteSheet('s1', { page: 2 });
    _relaunch();
    expect(resumeLaunch()).toMatchObject({ closed: false, place: { sheetId: 's1', page: 2 } });
    noteSheet('s2', { page: 1 });
    expect(resumeLaunch()).toMatchObject({ closed: true, place: { sheetId: 's1' } });
    _relaunch();
    expect(resumeLaunch()).toMatchObject({ closed: false, place: { sheetId: 's2' } });
  });

  it('leaving Today after seeing the card ends it; a remount (StrictMode) does not', () => {
    noteSheet('s1');
    _relaunch();
    const off1 = resumeCardShown();
    off1();
    const off2 = resumeCardShown(); // remounted in the same tick
    vi.advanceTimersByTime(1);
    expect(resumeLaunch().closed).toBe(false);
    off2();
    vi.advanceTimersByTime(1);
    expect(resumeLaunch().closed).toBe(true);
    _relaunch();
    expect(resumeLaunch().closed).toBe(false);
  });

  it('Resume closes the offer; a dismissed place stays dismissed on later launches', () => {
    noteSheet('s1');
    _relaunch();
    closeResumeOffer();
    expect(resumeLaunch().closed).toBe(true);
    _relaunch();
    const key = `sheet:s1:${T0}`;
    dismissResume(key);
    _relaunch();
    expect(resumeLaunch()).toMatchObject({ closed: false, dismissed: key });
  });
});

describe('what the card offers', () => {
  const sheet = mkSheet('m1', 3, {
    title: 'Sheet 3',
    questions: [
      { id: 'q3', label: '3', status: 'solved', activeSec: 300 },
      { id: 'q4', label: '4', status: 'attempting', activeSec: 120 },
    ],
  });
  const lecture = mkLecture('m1', 12, { title: 'Lecture 12', url: 'https://echo360.org.uk/lesson/abc', echoLessonId: 'abc', positionSec: 23 * 60 + 10 });
  const base = (over: Partial<ResumeInput> = {}): ResumeInput => ({
    launch: { at: T0, closed: false, place: { kind: 'sheet', sheetId: sheet.id, questionId: 'q4', page: 2, at: T0 - 2 * HOUR } },
    sheets: [sheet],
    lectures: [lecture],
    resources: [{ id: 'r1', title: 'Lecture notes week 5', moduleId: 'm1' }],
    now: T0,
    ...over,
  });

  it('a sheet: title, question and page; Resume opens the sheet plainly (no ?q=)', () => {
    const card = resolveResume(base())!;
    expect(card).toMatchObject({ kind: 'sheet', title: 'Sheet 3 · Q4 · page 2', moduleId: 'm1', target: { kind: 'sheet', sheetId: sheet.id } });
    expect(targetHash(card.target)).toBe(`#/sheet/${sheet.id}`);
  });

  it('a library PDF: Resume opens the viewer on that page', () => {
    const card = resolveResume(base({ launch: { at: T0, closed: false, place: { kind: 'library', resourceId: 'r1', page: 14, pageCount: 40, at: T0 - HOUR } } }))!;
    expect(card.title).toBe('Lecture notes week 5 · page 14');
    expect(targetHash(card.target)).toBe('#/library/r1?page=14');
  });

  it('a lecture: from the newest watch record, at its resume position', () => {
    const watch = { abc: watchRec('abc', T0 - HOUR, 3000) };
    const lp = lecturePlace([lecture], watch);
    expect(lp).toMatchObject({ kind: 'lecture', lectureId: lecture.id, positionSec: 1390, durationSec: 3000 });
    const card = resolveResume(base({ lecture: lp }))!; // newer than the sheet
    expect(card).toMatchObject({ kind: 'lecture', title: 'Lecture 12 at 23:10', target: { kind: 'lecture', lectureId: lecture.id } });
    expect(targetHash(card.target)).toBeNull();
  });

  it('the newest place wins', () => {
    const lp = lecturePlace([lecture], { abc: watchRec('abc', T0 - 5 * HOUR, 3000) });
    expect(resolveResume(base({ lecture: lp }))?.kind).toBe('sheet');
  });

  it('hidden when older than about three days', () => {
    expect(resolveResume(base({ now: T0 - 2 * HOUR + RESUME_MAX_AGE_MS - MIN }))).not.toBeNull();
    expect(resolveResume(base({ now: T0 - 2 * HOUR + RESUME_MAX_AGE_MS + MIN }))).toBeNull();
  });

  it('hidden when finished: sheet done or its pass over, lecture done or at the end, PDF on its last page', () => {
    expect(resolveResume(base({ sheets: [{ ...sheet, done: true }] }))).toBeNull();
    expect(resolveResume(base({ launch: { at: T0, closed: false, place: { kind: 'sheet', sheetId: sheet.id, finished: true, at: T0 - HOUR } } }))).toBeNull();
    const near = lecturePlace([{ ...lecture, positionSec: 2970 }], { abc: watchRec('abc', T0 - HOUR, 3000) });
    expect(resolveResume(base({ lecture: near }))).toBeNull();
    const done = lecturePlace([{ ...lecture, done: true }], { abc: watchRec('abc', T0 - HOUR, 3000) });
    expect(resolveResume(base({ lecture: done, lectures: [{ ...lecture, done: true }] }))).toBeNull();
    expect(resolveResume(base({ launch: { at: T0, closed: false, place: { kind: 'library', resourceId: 'r1', page: 40, pageCount: 40, at: T0 - HOUR } } }))).toBeNull();
  });

  it('hidden when the thing is gone, dismissed, closed for this launch, or a lecture was watched since launch', () => {
    expect(resolveResume(base({ sheets: [] }))).toBeNull();
    expect(resolveResume(base({ launch: { ...base().launch, dismissed: `sheet:${sheet.id}:${T0 - 2 * HOUR}` } }))).toBeNull();
    expect(resolveResume(base({ launch: { ...base().launch, closed: true } }))).toBeNull();
    const since = lecturePlace([lecture], { abc: watchRec('abc', T0 + 5 * MIN, 3000) });
    expect(resolveResume(base({ lecture: since, now: T0 + 10 * MIN }))).toBeNull();
  });

  it('a lecture barely started is not offered', () => {
    const lp = lecturePlace([{ ...lecture, positionSec: 12 }], { abc: watchRec('abc', T0 - HOUR, 3000) });
    expect(resolveResume(base({ lecture: lp, launch: { at: T0, closed: false } }))).toBeNull();
  });

  it('labels how long ago', () => {
    expect(agoLabel(T0, T0 + 30_000)).toBe('just now');
    expect(agoLabel(T0, T0 + 25 * MIN)).toBe('25 min ago');
    expect(agoLabel(T0, T0 + 3 * HOUR)).toBe('3 h ago');
    expect(agoLabel(T0, T0 + 30 * HOUR)).toBe('yesterday');
    expect(agoLabel(T0, T0 + 50 * HOUR)).toBe('2 days ago');
  });
});

describe('reconciling after a restart: nothing unstudied is logged', () => {
  let sheetId = '';
  const q = (i: number) => getState().sheets.find((x) => x.id === sheetId)!.questions![i];
  const sheetMinutes = () => getState().sessions.filter((s) => s.refId === sheetId).reduce((a, s) => a + s.minutes, 0);

  beforeEach(() => {
    actions.resetToSample();
    lapTimer._reset();
    timer.discard();
    sheetId = getState().sheets.find((x) => !x.done)!.id;
    actions.updateSheet(sheetId, { progress: 0, done: false, questions: undefined, progressOverride: undefined, actualMin: 0 });
    questionActions.quickSetup(sheetId, 3);
  });
  afterEach(() => {
    lapTimer._reset();
    timer.discard();
  });

  it('a lap running when the app closed: hours later Resume continues the same question with none of the gap', () => {
    lapTimer.open(sheetId);
    vi.advanceTimersByTime(5 * MIN);
    noteSheet(sheetId, { questionId: q(0).id, page: 2 });
    lapTimer.pageHide();
    window.dispatchEvent(new Event('pagehide'));

    vi.setSystemTime(Date.now() + 6 * HOUR); // the app is closed
    lapTimer._reload();
    _relaunch();
    const card = resolveResume({ launch: resumeLaunch(), sheets: getState().sheets, lectures: [], resources: [], now: Date.now() })!;
    expect(card.target).toEqual({ kind: 'sheet', sheetId });
    expect(lapTimer.run(sheetId)).toMatchObject({ questionId: q(0).id, paused: 'closed' });
    expect(q(0).activeSec).toBe(300);
    expect(sheetMinutes()).toBe(5);

    lapTimer.open(sheetId); // what opening the workspace does
    expect(lapTimer.isRunningOn(sheetId, q(0).id)).toBe(true);
    vi.advanceTimersByTime(2 * MIN);
    lapTimer.press(sheetId, 'solved');
    expect(q(0).laps!.at(-1)!.sec).toBe(7 * 60);
    expect(sheetMinutes()).toBe(7);
  });

  it('a lap running when the computer slept (no close): the gap is left out', () => {
    lapTimer.open(sheetId);
    vi.advanceTimersByTime(3 * MIN);
    vi.setSystemTime(Date.now() + SLEEP_GAP_MS + 2 * HOUR);
    lapTimer._reload();
    lapTimer.open(sheetId);
    vi.advanceTimersByTime(MIN);
    lapTimer.press(sheetId, 'solved');
    expect(q(0).activeSec).toBe(4 * 60);
    expect(sheetMinutes()).toBe(4);
  });

  it('a focus timer restored on a new launch after a long gap logs only the time before it', async () => {
    const start = Date.now();
    localStorage.setItem('lc:timer', JSON.stringify({ task: { kind: 'lecture', refId: 'x', title: 'L', moduleId: 'm' }, startedAt: start }));
    localStorage.setItem('lc:timer:hb', String(start + 10 * MIN)); // last heartbeat, then the app closed
    vi.setSystemTime(start + 10 * MIN + 5 * HOUR);
    vi.resetModules();
    const fresh = await import('./timer');
    const st = fresh.focusTimerState()!;
    expect(Math.round((Date.now() - st.startedAt) / MIN)).toBe(10);
    expect(fresh.timer.stop()).toBe(10); // the minutes it logs
  });
});

function watchRec(lessonId: string, updatedAt: number, durationSec: number): EchoWatchRecord {
  return {
    lessonId,
    url: `https://echo360.org.uk/lesson/${lessonId}`,
    durationSec,
    coveredSec: 0,
    maxPositionSec: 0,
    activeSec: 0,
    intervals: [],
    lastSpeed: 1,
    completed: false,
    activeByDate: {},
    firstSeenAt: new Date(updatedAt - HOUR).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
  };
}
