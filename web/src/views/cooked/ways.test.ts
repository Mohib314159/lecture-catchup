import { describe, expect, it } from 'vitest';
import { addDays, buildPlan, deadlineRisks, today, type AppState, type MoodleEvent } from '@core';
import { demoState } from '@core/demo';
import { cookedOf, LONGEST, undoOf, withChange, type Cooked } from './ways';

const T = today();
const hoursOf = (s: AppState, h: number): AppState => ({ ...s, availability: { ...s.availability, weekly: [h, h, h, h, h, h, h].map((x) => x * 60) as AppState['availability']['weekly'] } });
const weeks = (s: AppState, targetWeeks: number): AppState => ({ ...s, settings: { ...s.settings, targetWeeks } });
const look = (s: AppState): Cooked => cookedOf(s, T, buildPlan(s, T));
const noDates = (s: AppState): AppState => ({ ...s, sheets: s.sheets.map((x) => ({ ...x, dueDate: undefined })) });

const base = demoState(T);
const cases: [string, AppState][] = [
  ['the made-up term', base],
  ['far too few hours', hoursOf(base, 1)],
  ['a bit too few hours', hoursOf(noDates(base), 3)],
  ['a date that is nearly here', weeks(noDates(base), 3)],
  ['all the time in the world', hoursOf(noDates(base), 9)],
];

describe("I'm cooked", () => {
  it.each(cases)('%s: every way does what it says once it is used', (_, s) => {
    const c = look(s);
    for (const w of c.ways) {
      const after = withChange(s, w.change);
      const plan = buildPlan(after, T);
      expect([w.finish, w.target, w.fits], w.id).toEqual([plan.finishDate, plan.targetDate, plan.feasible]);
      expect(w.missed).toBe(deadlineRisks(after, T, undefined, { plan, simulate: false }).filter((r) => r.level === 'at-risk' || r.level === 'impossible').length);
      // Only settings change. Work, ticks and logged time are the same objects as before.
      expect([after.lectures === s.lectures, after.sheets === s.sheets, after.sessions === s.sessions]).toEqual([true, true, true]);
      // Nobody is told to study longer than the limit.
      expect(Math.max(...after.availability.weekly)).toBeLessThanOrEqual(Math.max(LONGEST, ...s.availability.weekly));
      for (const m of after.modules) expect(m.playbackSpeed).toBeLessThanOrEqual(Math.max(2, s.modules.find((x) => x.id === m.id)!.playbackSpeed));
      // And taking it back leaves everything as it was.
      expect(withChange(after, undoOf(s, w.change))).toEqual(s);
    }
  });

  it('offers something that works whenever the plan does not fit', () => {
    for (const s of [cases[1][1], cases[2][1], cases[3][1]]) {
      const c = look(s);
      expect(c.now.fits).toBe(false);
      expect(c.level).toBeGreaterThanOrEqual(4);
      expect(c.after.lectures + c.after.sheets).toBeGreaterThan(0);
      expect(c.ways.length).toBeGreaterThan(0);
    }
  });

  it('a fix works once it is used, also with a date more than six months away', () => {
    // So little time that one step more finishes just past the furthest day the plan looks at.
    for (let h = 20; h <= 60; h += 5) {
      const s = weeks({ ...noDates(base), availability: { overrides: {}, weekly: [h, h, h, h, h, h, h] as AppState['availability']['weekly'] } }, 60);
      for (const w of look(s).ways) if (w.id === 'more' || w.id === 'later') expect(w.fits, `${h} minutes a day, ${w.id}`).toBe(true);
    }
  });

  it('only talks about easing off when everything fits with days to spare', () => {
    const c = look(cases[4][1]);
    expect(c.now.fits).toBe(true);
    expect(c.level).toBeLessThan(4);
    expect(c.ways.map((w) => w.id)).toEqual(['less']);
    expect(c.ways[0].dayMin).toBeLessThan(c.now.dayMin);
    expect(c.ways[0].spare).toBeGreaterThanOrEqual(1);
  });

  it('puts what is due first when that is what saves the deadline', () => {
    // An assignment only Moodle knows about, for the module that comes last.
    const roomy = noDates(hoursOf(base, 4));
    const last = roomy.modules[4].id;
    const s: AppState = {
      ...roomy,
      modules: roomy.modules.map((x) => ({ ...x, moodleCourseId: x.id === last ? 77 : undefined, priority: x.id === last ? (1 as const) : (2 as const) })),
      lectures: roomy.lectures.map((l) => ({ ...l, recordedAt: `${addDays(T, -20)}T10:00:00Z` })),
    };
    const events: MoodleEvent[] = [{ id: 5, courseId: 77, name: 'Assignment 2 is due', dueISO: `${addDays(T, 14)}T12:00:00Z`, modulename: 'assign' }];
    const c = cookedOf(s, T, buildPlan(s, T), events);
    expect(c.now.fits).toBe(true);
    expect(c.risks).toHaveLength(1);
    expect(c.level).toBe(4);
    const due = c.ways.find((w) => w.id === 'due')!;
    expect([due.modules, due.missed]).toEqual([[last], 0]);
    expect(due.dayMin).toBe(c.now.dayMin);
  });

  it('offers a push that ends when one deadline is all that is wrong', () => {
    const roomy = noDates(hoursOf(base, 2));
    const open = roomy.sheets.filter((x) => !x.done && x.moduleId === roomy.modules[0].id);
    const s: AppState = { ...roomy, settings: { ...roomy.settings, targetWeeks: 12 }, sheets: roomy.sheets.map((x) => (x.id === open[2].id ? { ...x, dueDate: addDays(T, 2) } : x)) };
    const c = look(s);
    expect([c.now.fits, c.risks.length]).toEqual([true, 1]);
    const w = c.ways.find((x) => x.id === 'until')!;
    expect([w.until, w.missed]).toEqual([addDays(T, 2), 0]);
    // The usual week stays as it is.
    expect(withChange(s, w.change).availability.weekly).toEqual(s.availability.weekly);
  });

  it('has nothing to say when nothing is left', () => {
    const c = look({ ...base, lectures: base.lectures.map((l) => ({ ...l, done: true })), sheets: base.sheets.map((x) => ({ ...x, done: true, progress: 1 })) });
    expect([c.level, c.ways]).toEqual([0, []]);
  });
});
