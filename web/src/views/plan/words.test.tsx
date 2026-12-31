// @vitest-environment jsdom
/** Words around the numbers on Plan and Today, for the days when there is one of something or very little left. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { buildPlan, type AppState, type Plan, type WeeklyMinutes } from '@core';
import { demoState } from '@core/demo';
import { SummaryCard } from '../today/SummaryCard';
import { Overview } from '../today/StatTiles';
import { todayStats } from '../today/stats';
import { wayWords } from '../cooked/words';
import type { Way } from '../cooked/ways';
import { NothingYet, nothingYet } from '../../components/status/NothingYet';
import { FixCallout } from './FixCallout';
import { PlanNotes } from './PlanNotes';
import { computeFixes, type Fixes } from './simulate';

const T = '2026-12-31';
const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ');
const hours = (n: number, s: AppState = demoState(T)): AppState => ({ ...s, availability: { weekly: Array(7).fill(n) as WeeklyMinutes, overrides: {} } });
const none = () => undefined;
afterEach(cleanup);

describe('plan words', () => {
  it('one way to fix it is not "either of these"', () => {
    const plan = { ...buildPlan(demoState(T), T), feasible: false, shortfallMin: 90 } as Plan;
    const moveTarget = { targetWeeks: 8, targetDate: '2027-02-03' };
    const moreTime = { extraMin: 15, weekly: Array(7).fill(75) as WeeklyMinutes, finishDate: '2027-01-20' };
    const say = (fixes: Fixes) => text(render(<FixCallout plan={plan} fixes={fixes} onApplyMoreTime={none} onApplyTarget={none} onOpenWhatIf={none} />).container);
    expect(say({ moreTime: null, moveTarget })).toContain('This fixes it:');
    expect(say({ moreTime, moveTarget })).toContain('Either of these fixes it:');
  });

  it('with the target tomorrow it does not offer 41 hours more a day', () => {
    const s = demoState(T);
    const soon = { ...s, settings: { ...s.settings, startDate: '2026-12-26', targetWeeks: 1 } };
    const fixes = computeFixes(soon, T, buildPlan(soon, T));
    expect(fixes.moreTime).toBeNull();
    expect(fixes.moveTarget).not.toBeNull();
  });

  it('when nothing can be planned, what is not in the plan is everything left', () => {
    const s = hours(0);
    const plan = buildPlan({ ...s, lectures: s.lectures.map((l) => ({ ...l, durationMin: 50.6 })) }, T);
    const said = Number(/items · ([\d.]+)h/.exec(text(render(<PlanNotes plan={plan} state={s} />).container))?.[1]);
    expect(said).toBe(Math.round(plan.totals.remainingMin / 6) / 10);
  });

  it('a module typed in with nothing in it is not "all caught up", and says what to do next', () => {
    const s = demoState(T);
    const typed: AppState = { ...s, lectures: [], sheets: [], modules: [{ ...s.modules[0], name: 'Pottery', origin: 'manual', echoSectionId: undefined, moodleCourseId: undefined }] };
    expect(nothingYet(typed)).toBe(true);
    expect(text(render(<NothingYet state={typed} />).container)).toBe('Nothing to plan yetAdd lectures or a problem sheet to Pottery, and your plan starts here.Open Modules');
    cleanup();
    // One that Moodle found is still being read.
    const found = { ...typed, modules: [{ ...typed.modules[0], origin: 'moodle' as const, moodleCourseId: 1 }] };
    expect(text(render(<NothingYet state={found} />).container)).toContain('Finding your modules');
    // Done work is work: that one is caught up.
    expect(nothingYet({ ...s, lectures: s.lectures.map((l) => ({ ...l, done: true })) })).toBe(false);
  });

  it('with no study days at all, more a day is not "your days off stay off"', () => {
    const more = { id: 'more', extra: 60 } as Way;
    expect(wayWords(more, more, hours(0)).note).toBe('Every day, until it is done.');
    const weekends = hours(60);
    weekends.availability.weekly[0] = 0;
    expect(wayWords(more, more, weekends).note).toBe('Your days off stay off.');
  });

  it('a quarter of an hour left is 14m, not 0.2h, and one bookmark is one bookmark', () => {
    const s = demoState(T);
    const last = s.lectures.find((l) => !l.done)!;
    const at = `${T}T09:00:00.000Z`;
    const almost: AppState = {
      ...s,
      lectures: s.lectures.map((l) => (l.id === last.id ? { ...l, durationMin: 20, watchedFraction: 0 } : { ...l, done: true, doneAt: l.doneAt ?? at })),
      sheets: s.sheets.map((x) => ({ ...x, done: true, progress: 1, doneAt: x.doneAt ?? at })),
      bookmarks: [{ id: 'b', lectureId: last.id, sec: 5, createdAt: at }],
    };
    const plan = buildPlan(almost, T);
    const tiles = text(render(<Overview s={todayStats(almost, plan, T, null)} loggedTodayMin={0} />).container);
    expect(tiles).toMatch(/Left overall\d+m1 lecture/);
    cleanup();
    const { container, getByText } = render(<SummaryCard state={almost} date={T} today={T} />);
    getByText('Details').click();
    return Promise.resolve().then(() => {
      expect(text(container)).toMatch(/\d+m left, finishing/);
      expect(text(container)).not.toMatch(/1 bookmarks/);
    });
  });
});
