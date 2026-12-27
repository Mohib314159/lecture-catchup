import { describe, expect, it, vi } from 'vitest';
import type { Lecture, Plan, ProblemSheet } from '@core';
import type { TimerSnapshot } from '../../../state/timer';
import type { SessionSnapshot } from '../../../state/session';
import type { Row, TodayModel } from '../model';
import { extraADay } from '../../../lib/progress';
import { caughtUpHero, dayDoneHero, numberParts, sessionHero, taskHero } from './hero';
import { finishWords, overWords, totalsWords } from './words';

const lecture = (o: Partial<Lecture> = {}): Lecture =>
  ({ id: 'l1', moduleId: 'm', index: 18, title: 'Sylow theorems II', durationMin: 50, done: false, ...o }) as Lecture;
const row = (o: Partial<Row> = {}): Row =>
  ({
    key: 'k', kind: 'lecture', refId: 'l1', moduleId: 'm', color: '#5FC9B1', moduleName: 'Algebra', title: 'Sylow theorems II', minutes: 20,
    done: false, isPartial: false, fraction: 1, watchedFraction: 0, markedByHand: false, origin: 'plan', url: 'https://x', lecture: lecture(), ...o,
  }) as Row;
const sheetRow = (o: Partial<ProblemSheet> = {}, r: Partial<Row> = {}) =>
  row({ kind: 'sheet', refId: 's1', title: 'Problem Sheet 4', lecture: undefined, url: undefined, minutes: 45, sheet: { id: 's1', estMin: 150, progress: 0, done: false, ...o } as ProblemSheet, ...r });
const idle = { running: false, elapsedSec: 0 } as TimerSnapshot;
const opts = (o: Partial<Parameters<typeof taskHero>[1]> = {}) => ({ t: idle, lectureCount: 30, canStartSession: true, onToggle: vi.fn(), onStop: vi.fn(), ...o });
const labels = (h: ReturnType<typeof taskHero>) => [h.primary?.label, ...h.links.map((l) => l.label)];

describe('the big number', () => {
  it('splits hours and minutes and puts the tail on the last unit', () => {
    expect(numberParts(20, 'left')).toEqual([{ n: '20', unit: 'min left' }]);
    expect(numberParts(64, 'left')).toEqual([{ n: '1', unit: 'h' }, { n: '4', unit: 'min left' }]);
    expect(numberParts(120)).toEqual([{ n: '2', unit: 'h' }]);
    expect(numberParts(-3)).toEqual([{ n: '0', unit: 'min' }]);
  });
});

describe('the next task', () => {
  it('a lecture left part way says where, and the button resumes there', () => {
    const h = taskHero(row({ watchedFraction: 0.42, lecture: lecture({ positionSec: 1260 }) }), opts());
    expect(h.place).toBe('Algebra, lecture 18 of 30');
    expect(h.detail).toBe('Stopped at 21:00, 42% watched. Time left is at 1× speed, notes included.');
    expect(labels(h)).toEqual(['Resume at 21:00', 'Mark done', 'Open lecture', 'Time it']);
    expect(h.progress).toEqual({ value: 0.42, label: 'Watched' });
    expect(h.number![0].unit).toBe('min left');
  });

  it('a few seconds in, or in the last minute, is not a place to resume', () => {
    expect(taskHero(row({ lecture: lecture({ positionSec: 12 }) }), opts()).primary!.label).toBe('Start studying');
    expect(taskHero(row({ lecture: lecture({ positionSec: 49.5 * 60 }) }), opts()).primary!.label).toBe('Start studying');
  });

  it('a lecture number past the ones that count is not "35 of 30"', () => {
    expect(taskHero(row({ lecture: lecture({ index: 35 }) }), opts()).place).toBe('Algebra, lecture 35');
  });

  it('never offers the same action twice', () => {
    expect(labels(taskHero(row(), opts({ canStartSession: false })))).toEqual(['Open lecture', 'Mark done', 'Time it']);
    const noLink = taskHero(row({ url: undefined }), opts({ canStartSession: false }));
    expect(labels(noLink)).toEqual(['Start timer', 'Mark done', 'Open lecture']);
    expect(noLink.links[1].run).toBeUndefined(); // shown, but it cannot open anything
  });

  it('a sheet says how much is left of it and when it is due', () => {
    const h = taskHero(sheetRow({ progress: 0.7, dueDate: '2026-12-22' }, { late: true, part: { k: 1, n: 2 } }), opts());
    expect(h.place).toBe('Algebra, problem sheet, part 1 of 2');
    expect(h.late).toBe(true);
    expect(h.detail).toMatch(/^45m of about 2h 30m in all, 70% done, due Tue 22 Dec\.$/);
  });

  it('a running timer shows the clock, then says how far over it is', () => {
    const t = (elapsedSec: number) => ({ running: true, elapsedSec, task: { kind: 'lecture', refId: 'l1' } }) as TimerSnapshot;
    const h = taskHero(row(), opts({ t: t(61) }));
    expect(h.state).toBe('timing');
    expect(h.clock).toEqual({ text: '01:01', note: 'of 20m planned', over: false });
    expect(labels(h)).toEqual(['Mark done', 'Open lecture', 'Stop', 'Discard']);
    const late = taskHero(row(), opts({ t: t(27 * 60) }));
    expect(late.clock).toEqual({ text: '27:00', note: '7m over the 20m planned', over: true });
    expect(late.progress!.value).toBe(1);
  });
});

describe('a session, a finished day, nothing left', () => {
  const snap = (o: Partial<SessionSnapshot>) => ({ phase: 'running', elapsedSec: 600, estMin: 20, current: { title: 'Sylow theorems II' }, ...o }) as SessionSnapshot;
  it('a session offers the way back, or Resume when paused', () => {
    expect(sessionHero(snap({}), 'Algebra', '#5FC9B1')).toMatchObject({ place: 'Studying now. Algebra', clock: { text: '10:00' }, primary: { label: 'Back to it' }, links: [{ label: 'Pause' }] });
    expect(sessionHero(snap({ phase: 'break' }), 'Algebra', '')).toMatchObject({ color: undefined, place: 'On a break. Algebra', primary: { label: 'Resume' }, links: [] });
    expect(sessionHero(snap({ phase: 'transition' }), '', '')).toMatchObject({ place: 'Choose what is next' });
  });
  it('an empty day says why it is empty', () => {
    const say = (empty: 'off' | 'free' | 'no-hours') => dayDoneHero({ doneMin: 0, count: 0, empty });
    expect(say('off').detail).toBe('This is a day off in your availability.');
    expect(say('free').detail).toBe('');
    expect(say('no-hours')).toMatchObject({ detail: 'No study time is set, so nothing can be planned.', primary: { label: 'Set your hours' } });
  });
  it('a target that has gone does not ask for more hours than a day has', () => {
    expect(extraADay({ extraMinPerDayNeeded: 97 * 60 })).toBe(0);
    expect(extraADay({ extraMinPerDayNeeded: 45.2 })).toBe(45);
  });
  it('a day off is not called finished', () => {
    expect(dayDoneHero({ doneMin: 0, count: 0 })).toMatchObject({ title: 'Nothing planned today', primary: undefined });
    expect(dayDoneHero({ doneMin: 30, count: 1 }).detail).toBe('1 task, 30m of planned work.');
    expect(caughtUpHero('9h').title).toBe('All caught up');
  });
});

describe('the short lines', () => {
  const plan = (o: Partial<Plan>) => ({ feasible: true, finishDate: '2027-01-12', targetDate: '2027-01-20', extraMinPerDayNeeded: 0, ...o }) as Plan;
  const progress = { doneFraction: 0.47, planLeftMin: 97 * 60 } as Parameters<typeof finishWords>[1];
  it('says how the finish date sits against the target', () => {
    expect(finishWords(plan({}), progress)).toMatchObject({ date: 'Tue 12 Jan', spare: '8 days spare', tone: 'good', done: '47% done', left: '97h left' });
    expect(finishWords(plan({ targetDate: '2027-01-12' }), progress).spare).toBe('Right on your target');
    expect(finishWords(plan({ feasible: false, finishDate: '2027-01-23', extraMinPerDayNeeded: 25 }), progress)).toMatchObject({ spare: '3 days over, 25m more a day fixes it', tone: 'warn' });
    expect(finishWords(plan({ feasible: false, finishDate: undefined, extraMinPerDayNeeded: 90 }), progress)).toMatchObject({ date: null, spare: 'Behind, 1h 30m more a day fixes it', tone: 'bad' });
    expect(finishWords(plan({ feasible: false, finishDate: '2027-01-28', extraMinPerDayNeeded: 443 }), progress).spare).toBe('8 days over your target');
  });
  it('adds up the day, and says when it holds too much', () => {
    const m = (t: Partial<TodayModel['totals']>) => ({ totals: { plannedMin: 301, doneMin: 0, lectureMin: 192, sheetMin: 109, capacityMin: 420, ...t } }) as TodayModel;
    expect(totalsWords(m({}))).toBe('5h 1m in all, 3h 12m of it lectures');
    expect(totalsWords(m({ doneMin: 37 }))).toBe('37m of 5h 1m done');
    expect(totalsWords(m({ sheetMin: 0 }))).toBe('5h 1m in all');
    expect(totalsWords(m({ plannedMin: 0 }))).toBe('');
    expect(overWords(m({}))).toBeNull();
    expect(overWords(m({ capacityMin: 240 }))).toBe('1h 1m more than the 4h you have today');
    expect(overWords(m({ capacityMin: 0 }))).toBe('Planned on a day off');
  });
});
