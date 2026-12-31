// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { addDays, emptyState, today, weekday, type AppState } from '@core';
import { demoState } from '@core/demo';
import { navigate } from '../../router';
import { drawStacks } from '../../share/stacks';
import type { Ctx } from '../../share/draw';
import { actions, mutate } from '../../state/store';
import * as workspace from '../../state/workspace';
import { periodOf, recapOf, termsOf } from './facts';
import RecapView, { firstBack } from './RecapView';
import { altOf, barName, datesOf, factsOf, headline, notesOf } from './words';

const WED = '2026-11-18';
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`).toISOString();
const lec = (id: string, moduleId: string, doneAt?: string, more = {}) => ({ id, moduleId, index: 1, title: `Lecture ${id}`, durationMin: 50, watchedFraction: doneAt ? 1 : 0, done: !!doneAt, source: 'echo360' as const, recordedAt: at('2026-11-02'), ...(doneAt ? { doneAt } : {}), ...more });
const sheet = (id: string, moduleId: string, doneAt?: string, more = {}) => ({ id, moduleId, title: `Sheet ${id}`, estMin: 60, progress: doneAt ? 1 : 0, done: !!doneAt, source: 'manual' as const, ...(doneAt ? { doneAt } : {}), ...more });
const mod = (id: string, name: string) => ({ id, name, color: '#7C8CF8', priority: 2, playbackSpeed: 1, overhead: 0.3 }) as AppState['modules'][number];
const base = (over: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  modules: [mod('a', 'Analysis'), mod('b', 'Topology')],
  lectures: [
    lec('1', 'a', at('2026-11-16', 10)),
    lec('2', 'b', at('2026-11-16', 9)),
    lec('3', 'a', at('2026-11-17')),
    lec('4', 'a', at('2026-11-17'), { completion: { source: 'bulk' } }),
    lec('5', 'a', at('2026-11-17'), { completion: { source: 'import' } }),
    lec('6', 'b', at('2026-11-10')),
    lec('7', 'b'),
  ] as AppState['lectures'],
  sheets: [sheet('s', 'b', at('2026-11-17', 20))] as AppState['sheets'],
  sessions: [{ id: 'x', date: '2026-11-16', minutes: 95 }, { id: 'y', date: '2026-11-09', minutes: 30 }] as AppState['sessions'],
  ...over,
});
const week = (s = base(), back = 0) => recapOf(s, periodOf(s, 'week', WED, back)!, WED);

describe('what goes in a recap', () => {
  it('puts each thing on the day it was really finished, in order, and leaves out what was ticked in bulk or imported', () => {
    const r = week();
    expect(r.period).toMatchObject({ from: '2026-11-16', to: '2026-11-22' });
    expect(r.bars.map((b) => b.blocks.map((x) => x.title))).toEqual([['Lecture 2', 'Lecture 1'], ['Lecture 3', 'Sheet s'], [], [], [], [], []]);
    expect(r.bars.map((b) => b.min)).toEqual([95, 0, 0, 0, 0, 0, 0]);
    expect([r.lectures, r.sheets, r.studyMin, r.days]).toEqual([3, 1, 95, 1]);
    expect(headline(r)).toBe('3 lectures, 1 sheet');
    expect(r.modules.map((m) => [m.name, m.lectures, m.sheets, m.done, m.total])).toEqual([
      ['Analysis', 2, 0, 4, 4],
      ['Topology', 1, 1, 2, 3],
    ]);
  });

  it('a month is in weeks cut at its ends, and nothing is lost or counted twice', () => {
    const s = base();
    const r = recapOf(s, periodOf(s, 'month', WED)!, WED);
    expect(r.bars.map((b) => barName(b, 'month'))).toEqual(['1', '2 to 8', '9 to 15', '16 to 22', '23 to 29', '30']);
    expect(r.bars.flatMap((b) => b.blocks).length).toBe(r.lectures + r.sheets);
    expect(r.bars.reduce((n, b) => n + b.min, 0)).toBe(125);
    expect(datesOf(r.period, WED)).toBe('November');
  });

  it('a holiday between recordings starts a new term, a reading week does not', () => {
    const days = ['2026-10-05', '2026-10-19', '2026-11-02', '2027-01-11', '2027-01-18'];
    const s = base({ lectures: days.map((d, i) => lec(String(i), 'a', undefined, { recordedAt: at(d) })) as AppState['lectures'] });
    expect(termsOf(s, '2027-01-20')).toEqual([
      { unit: 'term', from: '2027-01-11', to: '2027-01-20' },
      { unit: 'term', from: '2026-10-05', to: '2027-01-10' },
    ]);
    expect(periodOf(base({ lectures: [] }), 'term', WED)).toBeNull();
  });

  it('opens on the week before while this one has hardly begun', () => {
    const s = base();
    expect(firstBack(s, 'week', '2026-11-16')).toBe(1);
    expect(firstBack(s, 'week', WED)).toBe(0);
    expect(firstBack(s, 'week', '2026-11-25')).toBe(1); // a Wednesday with nothing done yet
    expect(firstBack(s, 'week', '2026-12-02')).toBe(0); // nothing last week either
    expect(firstBack(base({ lectures: [], sheets: [], sessions: [] }), 'week', '2026-11-16')).toBe(0);
  });

  it('on 1 January the week carries on over New Year, and December opens before January', () => {
    const done = ['2026-12-30', '2027-01-01'].map((d, i) => lec(String(i), 'a', at(d)));
    const s = base({ lectures: done as AppState['lectures'], sheets: [], sessions: [] });
    const day = '2027-01-01';
    const r = recapOf(s, periodOf(s, 'week', day)!, day);
    expect([r.lectures, datesOf(r.period, day), r.bars.map((b) => barName(b, 'week'))]).toEqual([2, '28 December to 3 January', ['Mon 28', 'Tue 29', 'Wed 30', 'Thu 31', 'Fri 1', 'Sat 2', 'Sun 3']]);
    expect(firstBack(s, 'week', day)).toBe(0);
    expect(firstBack(s, 'month', day)).toBe(1);
    const month = (back: number) => recapOf(s, periodOf(s, 'month', day, back)!, day);
    expect([month(0).lectures, month(1).lectures]).toEqual([1, 1]);
    expect(month(0).bars.map((b) => barName(b, 'month'))).toEqual(['1 to 3', '4 to 10', '11 to 17', '18 to 24', '25 to 31']);
    expect([0, 1, 12].map((b) => datesOf(month(b).period, day))).toEqual(['January', 'December', 'January 2026']);
  });

  it('says only what was recorded', () => {
    const none = week(base({ lectures: [], sheets: [], sessions: [] }));
    expect(none.empty).toBe(true);
    expect(headline(none)).toBe('Nothing yet');
    const timed = week(base({ lectures: [], sheets: [] }));
    expect(headline(timed)).toBe('1h 35m studied');
    expect(notesOf(timed, WED)).toEqual([]);
    expect(factsOf(timed, WED)).toMatchObject({ done: ['1h 35m studied'], items: [], estimate: false });
  });

  it('the picture has no names on it', () => {
    const f = factsOf(week(), WED);
    expect(f.stacks.slice(0, 2)).toEqual([[{ sheet: false, m: 1 }, { sheet: false, m: 0 }], [{ sheet: false, m: 0 }, { sheet: true, m: 1 }]]);
    expect(JSON.stringify(f) + altOf(f)).not.toMatch(/Analysis|Topology|Lecture \d|Sheet s/);
  });

  it('a full term of blocks stays inside its box', () => {
    const seen: number[] = [];
    const stacks = Array.from({ length: 12 }, (_, i) => Array.from({ length: i * 9 }, () => ({ sheet: false, m: 0 })));
    const top = drawStacks({} as Ctx, { stacks }, { x: 10, y: 100, w: 800, h: 300 }, (_, r) => seen.push(r.y, r.y + r.h, r.x, r.x + r.w));
    expect(Math.min(...seen.filter((_, i) => i % 4 === 0))).toBeGreaterThanOrEqual(100);
    expect(Math.max(...seen.filter((_, i) => i % 4 === 1))).toBeLessThanOrEqual(400.001);
    expect(Math.max(...seen.filter((_, i) => i % 4 === 3))).toBeLessThanOrEqual(810.001);
    expect(top!.y).toBeCloseTo(101, 0);
    expect(drawStacks({} as Ctx, { stacks: [[], []] }, { x: 0, y: 0, w: 9, h: 9 }, () => undefined)).toBeNull();
  });
});

describe('the recap page', () => {
  beforeEach(() => {
    localStorage.clear();
    actions.resetToSample();
    window.location.hash = '#/recap';
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  const day = today();
  const monday = addDays(day, -((weekday(day) + 6) % 7));

  it('shows the names on their days, opens one when it is pressed, and goes back a week', () => {
    const open = vi.spyOn(workspace, 'openLecture').mockImplementation(() => undefined);
    mutate(() => base({ lectures: [lec('9', 'a', at(addDays(monday, -7))), lec('8', 'b', at(addDays(monday, -14)))] as AppState['lectures'], sheets: [], sessions: [] }));
    render(<RecapView />);
    if (screen.queryByText('Lecture 9') === null) fireEvent.click(screen.getByLabelText('The week before'));
    fireEvent.click(screen.getByText('Lecture 9'));
    expect(open).toHaveBeenCalledWith('9');
    fireEvent.click(screen.getByLabelText('The week before'));
    expect(screen.getByText('Lecture 8')).toBeTruthy();
    expect(screen.queryByText('Lecture 9')).toBeNull();
    expect((screen.getByLabelText('The week before') as HTMLButtonElement).disabled).toBe(true);
  });

  it('with nothing in it there is no picture to make', () => {
    mutate(() => base({ lectures: [], sheets: [], sessions: [] }));
    render(<RecapView />);
    expect(screen.getByRole('heading').textContent).toBe('Nothing yet');
    expect(screen.queryByText('Make a picture')).toBeNull();
    fireEvent.click(within(screen.getByRole('navigation')).getByText('Term'));
  });

  it('an empty week says whether it is this one or one that is over', () => {
    mutate(() => base({ lectures: [lec('8', 'b', at(addDays(monday, -21)))] as AppState['lectures'], sheets: [], sessions: [] }));
    const { container } = render(<RecapView />);
    expect(container.textContent).toContain('Nothing yetNothing is finished this week so far. The week before may have more.');
    fireEvent.click(screen.getByLabelText('The week before'));
    expect(container.textContent).toContain('Nothing finishedThe week before may have more.');
  });

  it('draws the demo in every look', () => {
    for (const look of ['band', 'pad', 'proof', 'classic'] as const) {
      mutate(() => ({ ...demoState(day), prefs: { ...base().prefs!, appearance: { look, palette: 'night' } } }) as AppState);
      navigate('recap', 'month');
      const { container, unmount } = render(<RecapView />);
      expect(container.querySelector('.rk')).toBeTruthy();
      expect(container.textContent).not.toMatch(/undefined|NaN/);
      unmount();
    }
  });
});
