// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { addDays, buildPlan, today, type AppState } from '@core';
import { demoState } from '@core/demo';
import { formatDate } from '../../lib/format';
import { RATINGS } from '../../lib/ratings';
import { getState, mutate } from '../../state/store';
import { ToastHost } from '../../components/shell/ToastHost';
import CookedView from './CookedView';
import { cookedOf } from './ways';
import { lostWords, verdict, wayWords } from './words';

const T = today();
const few = (s: AppState): AppState => ({ ...s, availability: { ...s.availability, weekly: [0, 120, 120, 120, 120, 120, 0] }, sheets: s.sheets.map((x) => ({ ...x, dueDate: undefined })) });
const settings = (s: AppState) => [s.availability.weekly, s.settings, s.modules.map((m) => [m.id, m.playbackSpeed, m.priority])];

afterEach(cleanup);

describe("the I'm cooked page", () => {
  it('uses a way with one button, says so, and takes it back', () => {
    act(() => mutate(() => few(demoState(T))));
    render(
      <>
        <CookedView />
        <ToastHost />
      </>,
    );
    const c = cookedOf(getState(), T, buildPlan(getState(), T));
    expect(screen.getByRole('heading', { name: RATINGS[c.level].name })).toBeTruthy();
    const w = c.ways[0];
    const words = wayWords(w, c.now, getState());
    const row = screen.getByRole('rowheader', { name: new RegExp(words.name) }).closest('tr')!;
    expect(row.textContent).toContain(formatDate(w.finish!, 'short'));

    const before = settings(getState());
    const work = [getState().lectures, getState().sheets, getState().sessions];
    fireEvent.click(within(row).getByRole('button', { name: `Use this: ${words.name}` }));
    expect(settings(getState())).not.toEqual(before);
    expect(buildPlan(getState(), T).finishDate).toBe(w.finish);
    expect([getState().lectures, getState().sheets, getState().sessions]).toEqual(work);
    // The page now says it fits.
    expect(screen.queryByRole('heading', { name: RATINGS[c.level].name })).toBeNull();
    expect(screen.getByText(/^It all fits by/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(settings(getState())).toEqual(before);
  });

  it('says so when nothing is left, and when nothing was ever added', () => {
    const s = demoState(T);
    act(() => mutate(() => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, done: true })), sheets: s.sheets.map((x) => ({ ...x, done: true, progress: 1 })) })));
    render(<CookedView />);
    expect(screen.getByRole('heading', { name: 'Not cooked' })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    act(() => mutate(() => ({ ...s, modules: [], lectures: [], sheets: [] })));
    expect(screen.getByText(/Nothing has been read or added yet/)).toBeTruthy();
  });

  it('counts the changes that fix it the way a person would', () => {
    const c = cookedOf(few(demoState(T)), T, buildPlan(few(demoState(T)), T));
    const works = { ...c.ways[0], id: 'more' as const, fits: true, missed: 0 };
    const said = (n: number) => verdict({ ...c, ways: Array.from({ length: n }, () => works) });
    expect(said(1)).toMatch(/ One change fixes it\.$/);
    expect(said(2)).toMatch(/ Either of these 2 changes fixes it\.$/);
    expect(said(3)).toMatch(/ Any of these 3 changes fixes it\.$/);
  });

  it('never promises a fix for a deadline that no change saves', () => {
    const s = few(demoState(T));
    const last = s.modules[4].id;
    const state: AppState = { ...s, availability: { ...s.availability, weekly: [240, 240, 240, 240, 240, 240, 240] }, modules: s.modules.map((m) => ({ ...m, moodleCourseId: m.id === last ? 7 : undefined })), lectures: s.lectures.map((l) => ({ ...l, recordedAt: `${addDays(T, -20)}T10:00:00Z` })) };
    const c = cookedOf(state, T, buildPlan(state, T), [{ id: 1, courseId: 7, name: 'Assignment 2 is due', dueISO: `${addDays(T, 4)}T12:00:00Z`, modulename: 'assign' }]);
    expect(verdict(c)).toMatch(/^It all fits by .*, but one deadline is missed on the way\.$/);
    expect(lostWords(c)).toMatch(/^Assignment 2 is due .* does not save it\. It needs 18 lectures, about /);
  });
});
