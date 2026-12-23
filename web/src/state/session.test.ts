// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const opened: { kind: string; refId: string }[] = [];
vi.mock('./workspace', () => ({ openTask: (t: { kind: string; refId: string }) => void opened.push({ kind: t.kind, refId: t.refId }) }));

import { buildQueue } from '@core/queue';
import { actions, getState } from './store';
import { _rehydrate, _resetSession, getSession, session, tick } from './session';
import { timer } from './timer';
import { mkLecture, mkModule, mkSheet, mkState } from '../../../core/test/helpers/fixtures';

const NOW = new Date('2026-12-18T09:00:00');
const MIN = 60_000;
const advance = (min: number) => vi.advanceTimersByTime(min * MIN);
const keys = () => buildQueue(getState(), '2026-12-18').items.map((i) => i.key);
const logged = () => getState().sessions.length;
const loggedMin = () => getState().sessions.reduce((a, s) => a + s.minutes, 0);
const done = (key: string) => {
  const [kind, ...r] = key.split(':');
  const id = r.join(':');
  if (kind === 'lecture') actions.setLectureDone(id, true);
  else actions.setSheetDone(id, true);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  opened.length = 0;
  _resetSession();
  const s = mkState({
    modules: [mkModule('m1'), mkModule('m2', { color: '#5FC4B4' })],
    lectures: [1, 2, 3, 4].flatMap((i) => [mkLecture('m1', i), mkLecture('m2', i)]),
    sheets: [mkSheet('m1', 1, { afterLecture: 1 })],
    settings: { startDate: '2026-12-18', targetWeeks: 3, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  });
  actions.importJSON(JSON.stringify(s));
  timer.discard();
});

afterEach(() => {
  session.stop();
  timer.discard();
  _resetSession();
  vi.useRealTimers();
});

describe('session machine', () => {
  it('start opens the first queue item and times it', () => {
    const first = keys()[0];
    session.start();
    const snap = getSession();
    expect(snap.phase).toBe('running');
    expect(snap.current?.key).toBe(first);
    expect(opened).toEqual([{ kind: snap.current!.kind, refId: snap.current!.refId }]);
    expect(JSON.parse(localStorage.getItem('lc:timer')!).task.refId).toBe(snap.current!.refId);
    advance(5);
    expect(getSession().elapsedSec).toBe(300);
  });

  it('detects completion, logs the time once, and offers the next task', () => {
    const [a, b] = keys();
    session.start();
    advance(20);
    done(a);
    const snap = getSession();
    expect(snap.phase).toBe('transition');
    expect(snap.transition?.reason).toBe('done');
    expect(snap.transition?.actualMin).toBe(20);
    expect(snap.transition?.nextKey).toBe(b);
    expect(snap.transition?.autoAt).toBeUndefined();
    expect(logged()).toBe(1);
    expect(loggedMin()).toBe(20);
    expect(localStorage.getItem('lc:timer')).toBeNull();
    advance(30); // idle on the card: nothing more is logged and nothing advances
    expect(getSession().phase).toBe('transition');
    expect(logged()).toBe(1);
    session.advance();
    expect(getSession().current?.key).toBe(b);
    expect(opened.at(-1)?.refId).toBe(getSession().current!.refId);
    // completing the same item again (or stopping) never logs twice
    actions.setLectureDone(a.split(':')[1], true);
    session.stop();
    expect(logged()).toBe(1);
  });

  it('auto-advance fires after the countdown and can be cancelled', () => {
    session.setConfig({ autoAdvance: true, autoAdvanceSec: 10 });
    const [a, b, c] = keys();
    session.start();
    advance(3);
    done(a);
    expect(getSession().phase).toBe('transition');
    expect(getSession().countdownSec).toBe(10);
    vi.advanceTimersByTime(4000);
    expect(getSession().countdownSec).toBe(6);
    vi.advanceTimersByTime(6000);
    expect(getSession().phase).toBe('running');
    expect(getSession().current?.key).toBe(b);

    advance(2);
    done(b);
    expect(getSession().transition?.autoAt).toBeDefined();
    session.cancelAutoAdvance();
    advance(5);
    expect(getSession().phase).toBe('transition');
    session.advance();
    expect(getSession().current?.key).toBe(c);
  });

  it('a break with no session around it counts down, logs nothing, and ends in no session', () => {
    session.startBreak();
    expect(getSession()).toMatchObject({ phase: 'break', soloBreak: true, breakRemainingSec: 600 });
    advance(11);
    expect(getSession()).toMatchObject({ phase: 'break', breakOver: true });
    expect(logged()).toBe(0);
    session.endBreak();
    expect(getSession().active).toBe(false);
    expect(localStorage.getItem('lc:session')).toBeNull();
  });

  it('starting to study from a break on its own starts a normal session', () => {
    session.startBreak();
    session.start();
    expect(getSession()).toMatchObject({ phase: 'running', soloBreak: false });
    expect(getSession().current).toBeTruthy();
  });

  it('suggests a break after about 90 minutes of work, can snooze, and resumes the same task after a break', () => {
    session.start();
    const cur = getSession().current!;
    advance(89);
    expect(getSession().breakSuggested).toBe(false);
    advance(2);
    expect(getSession().breakSuggested).toBe(true);
    session.snoozeBreak();
    expect(getSession().breakSuggested).toBe(false);
    advance(19);
    expect(getSession().breakSuggested).toBe(false);
    advance(2);
    expect(getSession().breakSuggested).toBe(true);

    const before = loggedMin();
    session.startBreak();
    expect(getSession().phase).toBe('break');
    expect(getSession().breakRemainingSec).toBe(600);
    expect(loggedMin()).toBeGreaterThan(before);
    expect(localStorage.getItem('lc:timer')).toBeNull();
    const logs = logged();
    advance(10);
    expect(getSession().breakOver).toBe(true);
    expect(getSession().phase).toBe('break');
    expect(logged()).toBe(logs);
    session.endBreak();
    expect(getSession().phase).toBe('running');
    expect(getSession().current?.key).toBe(cur.key);
    expect(getSession().breakSuggested).toBe(false);
  });

  it('breaks can be turned off', () => {
    session.setConfig({ breaksEnabled: false });
    session.start();
    advance(120);
    expect(getSession().breakSuggested).toBe(false);
  });

  it('pause stops and logs the timer; resume reopens the task and restarts it', () => {
    session.start();
    const cur = getSession().current!;
    advance(7);
    session.pause();
    expect(getSession().phase).toBe('paused');
    expect(loggedMin()).toBe(7);
    advance(30);
    expect(getSession().elapsedSec).toBe(7 * 60);
    opened.length = 0;
    session.resume();
    expect(getSession().phase).toBe('running');
    expect(opened).toEqual([{ kind: cur.kind, refId: cur.refId }]);
    advance(3);
    expect(getSession().elapsedSec).toBe(10 * 60);
  });

  it('survives a reload and keeps timing', () => {
    session.start();
    const cur = getSession().current!;
    advance(10);
    _rehydrate();
    const snap = getSession();
    expect(snap.phase).toBe('running');
    expect(snap.current?.key).toBe(cur.key);
    expect(snap.elapsedSec).toBe(600);
    advance(5);
    expect(getSession().elapsedSec).toBe(900);
    expect(logged()).toBe(0);
  });

  it('after a long gap (machine asleep) it pauses and only counts time up to the last heartbeat', () => {
    session.start();
    advance(10); // heartbeat written
    const timerRaw = localStorage.getItem('lc:timer');
    vi.useRealTimers(); // freeze the interval so no heartbeat occurs during the gap
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW.getTime() + 3 * 60 * MIN));
    expect(timerRaw).toBeTruthy();
    _rehydrate();
    expect(getSession().phase).toBe('paused');
    expect(getSession().elapsedSec).toBeLessThanOrEqual(10 * 60);
    expect(loggedMin()).toBeLessThanOrEqual(10);
    expect(localStorage.getItem('lc:timer')).toBeNull();
    vi.useRealTimers();
    vi.useFakeTimers();
  });

  it('a lecture finished while the app was closed moves to the transition on reload', () => {
    session.start();
    const a = getSession().current!;
    advance(4);
    // the window closes: simulate the module being gone, then the completion arriving
    localStorage.setItem('lc:session', localStorage.getItem('lc:session')!);
    actions.setLectureDone(a.refId, true); // handled live here; reload must not double handle
    _rehydrate();
    expect(getSession().phase).toBe('transition');
    expect(logged()).toBe(1);
  });

  it('skip hides the task for today only and moves on', () => {
    const [a, b] = keys();
    session.start();
    advance(1);
    session.skip();
    expect(getSession().current?.key).toBe(b);
    expect(keys()).not.toContain(a);
    expect(getState().lectures.find((l) => l.id === a.split(':')[1])?.done).toBe(false);
    expect(buildQueue(getState(), '2026-12-19').skipped).toEqual([]);
  });

  it('next leaves the task without finishing it and never offers it again this session', () => {
    const seen = new Set<string>();
    session.start();
    for (let i = 0; i < 20 && getSession().phase === 'running'; i++) {
      const k = getSession().current!.key;
      expect(seen.has(k)).toBe(false);
      seen.add(k);
      advance(1);
      session.next();
    }
    expect(getSession().phase).toBe('finished');
    expect(seen.size).toBe(keys().length);
  });

  it('stop ends the session and logs the time exactly once', () => {
    session.start();
    advance(12);
    session.stop();
    expect(getSession().phase).toBe('idle');
    expect(loggedMin()).toBe(12);
    session.stop();
    expect(logged()).toBe(1);
    expect(localStorage.getItem('lc:session')).toBeNull();
  });

  it('starting on a task the timer is already timing does not create a second timer', () => {
    const first = keys()[0];
    const [kind, refId] = [first.split(':')[0] as 'lecture' | 'sheet', first.split(':')[1]];
    timer.start({ kind, refId, title: 'x', moduleId: 'm1' });
    advance(2);
    session.start();
    advance(3);
    session.stop();
    expect(logged()).toBe(1);
  });

  it('start with fromKey makes that task first', () => {
    const k = keys();
    session.start({ fromKey: k[2] });
    expect(getSession().current?.key).toBe(k[2]);
  });

  it('finishes with an empty queue', () => {
    for (const k of keys()) done(k);
    // plan may add more tasks after completion; mark everything done
    for (const l of getState().lectures) actions.setLectureDone(l.id, true);
    for (const s of getState().sheets) actions.setSheetDone(s.id, true);
    session.start();
    expect(getSession().phase).toBe('finished');
  });

  it('tick is harmless when idle', () => {
    expect(() => tick()).not.toThrow();
  });
});

describe('switchTo', () => {
  it('switches mid-task without losing the abandoned one and logs its time once', () => {
    const k = keys();
    session.start();
    advance(6);
    session.switchTo(k[2]);
    expect(getSession().current?.key).toBe(k[2]);
    expect(loggedMin()).toBe(6);
    expect(keys()[0]).toBe(k[2]);
    expect(keys()).toContain(k[0]);
    advance(2);
    done(k[2]);
    session.advance();
    expect(getSession().current?.key).toBe(k[0]);
  });

  it('starts the session from idle', () => {
    const k = keys();
    session.switchTo(k[1]);
    expect(getSession().current?.key).toBe(k[1]);
  });
});

describe('follow (the player moved on by itself)', () => {
  const next = 'lecture:' + mkLecture('m2', 3).id;

  it('times the new lecture, keeps the old one, and opens nothing', () => {
    session.start();
    const first = getSession().current!;
    advance(6);
    opened.length = 0;
    session.follow(next);
    expect(getSession()).toMatchObject({ phase: 'running', current: { key: next } });
    expect(JSON.parse(localStorage.getItem('lc:timer')!).task.refId).toBe(next.slice(8));
    expect(opened).toEqual([]);
    advance(4);
    session.stop();
    const minutes = (key: string) => getState().sessions.filter((x) => `${x.kind}:${x.refId}` === key).reduce((a, x) => a + x.minutes, 0);
    expect([minutes(first.key), minutes(next)]).toEqual([6, 4]);
  });

  it('leaves the end-of-lecture card for the lecture now playing', () => {
    session.start();
    advance(5);
    done(getSession().current!.key);
    expect(getSession().phase).toBe('transition');
    session.follow(next);
    expect(getSession()).toMatchObject({ phase: 'running', current: { key: next }, completedCount: 1 });
  });

  it('never starts a session', () => {
    session.follow(next);
    expect(getSession().phase).toBe('idle');
  });
});
