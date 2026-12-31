// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { addDays, buildPlan, computeVelocity, emptyState, lectureRemainingMin, today, type AppState } from '@core';
import { demoState } from '@core/demo';
import { formatDate, formatLeft } from '../../lib/format';
import { computeProgress } from '../../lib/progress';
import * as render_ from '../../share/render';
import type { DamageFacts } from '../../share/types';
import { hours } from '../../share/words';
import { actions, mutate } from '../../state/store';
import { remainingNow } from '../insights/data';
import InsightsView from '../insights/InsightsView';
import { PlanHeadline } from '../plan/Forecast';
import { finishWords } from '../today/looks/words';
import { damageOf, extrasOf, factsOf } from './damage';
import DamageView from './DamageView';
import { DamageNotice } from './firstLook';
import { damageDue, isDamageDue } from './seen';

const T = today();
const busy = (s: AppState): AppState => ({ ...s, availability: { ...s.availability, weekly: [30, 60, 0, 60, 45, 90, 0] } });
const cases: [string, AppState][] = [
  ['a term half done', demoState(T)],
  ['too few hours for the target', busy(demoState(T))],
  ['a lecture with no length and one with only a guess', { ...demoState(T), lectures: demoState(T).lectures.map((l, i) => (i % 9 === 5 ? { ...l, durationMin: 0, done: false } : l)) }],
  ['an archived module', { ...demoState(T), modules: demoState(T).modules.map((m, i) => (i === 1 ? { ...m, archived: true } : m)) }],
];

describe('the damage report says what the other pages say', () => {
  it('does not call an essay a problem sheet', () => {
    const demo = demoState(T);
    expect(damageOf(demo, buildPlan(demo, T)).sheetWord).toBe('problem sheet');
    const typed = { ...demo, modules: demo.modules.map((m) => ({ ...m, moodleCourseId: undefined })), sheets: demo.sheets.map((x) => ({ ...x, title: 'Essay on Keynes' })) };
    expect(damageOf(typed, buildPlan(typed, T)).sheetWord).toBe('other task');
  });

  it.each(cases)('%s', (_, state) => {
    const plan = buildPlan(state, T);
    const progress = computeProgress(state, plan);
    const d = damageOf(state, plan);
    const active = new Set(state.modules.filter((m) => !m.archived).map((m) => m.id));

    // Today and the header
    expect([d.lectures, d.sheets, d.studyMin]).toEqual([progress.lecturesLeft, progress.sheetsLeft, progress.planLeftMin]);
    expect(d.finishDate).toBe(plan.finishDate);
    expect(finishWords(plan, d.progress).left).toBe(`${formatLeft(d.studyMin)} left`);
    // Plan's forecast
    expect(d.lectures).toBe(plan.modules.reduce((n, m) => n + m.remainingLectures, 0));
    expect([d.targetDate, d.feasible]).toEqual([plan.targetDate, plan.feasible]);
    // Insights' burn-down
    expect(d.studyMin).toBe(remainingNow(plan, state, computeVelocity(state)));
    // The two parts of the study time are the whole of it.
    expect(d.lectureStudyMin + d.sheetStudyMin).toBeCloseTo(d.studyMin, 5);
    // The recordings: what is not watched yet, at normal speed.
    const raw = state.lectures.filter((l) => active.has(l.moduleId) && !l.done && l.durationMin > 0);
    const m1 = (id: string) => ({ ...state.modules.find((m) => m.id === id)!, overhead: 0 });
    expect(d.recordingMin).toBeCloseTo(raw.reduce((n, l) => n + lectureRemainingMin(l, m1(l.moduleId), 1, 1), 0), 5);
    expect(d.recordingMin).toBeLessThanOrEqual(raw.reduce((n, l) => n + l.durationMin, 0) + 0.001);
    // Nothing without a length is quietly given one.
    expect(d.unsized).toBe(plan.unscheduled?.filter((u) => u.reason === 'no-estimate').length ?? 0);
  });

  it('prints hours with the rounding Today uses', () => {
    for (const min of [35, 60, 61, 440, 599, 600, 5861]) expect(hours(min).replace(/ hours?$/, 'h')).toBe(formatLeft(min));
  });
});

/** jsdom has no canvas: the drawing is replaced, and what it was asked to draw is kept. */
let drawn: { kind: string; look: string; size: string; facts: DamageFacts }[] = [];
beforeEach(() => {
  drawn = [];
  localStorage.removeItem('lc:damage');
  location.hash = '';
  URL.createObjectURL = vi.fn(() => `blob:${drawn.length}`);
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(render_, 'renderPicture').mockImplementation(async (kind, look, size, facts) => {
    drawn.push({ kind, look, size, facts: facts as DamageFacts });
    return new Blob([`${drawn.length}`], { type: 'image/png' });
  });
  const demo = demoState(T);
  act(() => mutate(() => ({ ...demo, modules: demo.modules.map((m, i) => ({ ...m, code: `CODE${i}` })), sheets: demo.sheets.map((s) => ({ ...s, title: 'Private title' })) })));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the page', () => {
  it('shows the same figures as Insights and Plan side by side', () => {
    const demo = demoState(T);
    const plan = buildPlan(demo, T);
    render(<PlanHeadline plan={plan} preview={false} dayLabel="Day 1" />);
    const forecast = document.body.textContent!;
    cleanup();
    render(<InsightsView />);
    const total = demo.lectures.length;
    const done = demo.lectures.filter((l) => l.done).length;
    expect(screen.getByText(`${done} of ${total}`)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Damage report/ }).getAttribute('href')).toBe('#/damage');
    cleanup();
    render(<DamageView />);
    const page = document.body.textContent!;
    expect(page).toContain(`${total - done} lectures behind`);
    expect(page).toContain(formatDate(plan.finishDate!, 'short'));
    expect(forecast).toContain(formatDate(plan.finishDate!, 'short'));
    expect(page).toContain(hours(plan.totals.remainingMin));
  });

  it('closes back to Today and on Escape', () => {
    location.hash = '#/damage';
    render(<DamageView />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(location.hash).toBe('#/today');
    location.hash = '#/damage';
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(location.hash).toBe('#/today');
  });

  it('says so when there is nothing to report', () => {
    act(() => mutate(() => emptyState()));
    render(<DamageView />);
    expect(document.body.textContent).toContain('No damage');
    expect(screen.queryByRole('button', { name: 'Make a picture' })).toBeNull();
  });
});

describe('the picture', () => {
  const open = async () => {
    location.hash = '#/damage/picture';
    render(<DamageView />);
    await waitFor(() => expect(screen.getByRole('img')).toBeTruthy());
  };
  const last = () => drawn[drawn.length - 1].facts;

  it('carries nothing personal until it is switched on, and forgets it afterwards', async () => {
    await open();
    expect(last().details).toEqual({});
    for (const box of screen.getAllByRole('checkbox')) expect((box as HTMLInputElement).checked).toBe(false);
    const stored = JSON.stringify(localStorage);

    fireEvent.click(screen.getByLabelText('Module names'));
    await waitFor(() => expect(last().details.modules?.length).toBeGreaterThan(0));
    expect(JSON.stringify(last().details)).not.toContain('CODE');
    fireEvent.click(screen.getByLabelText('Module names'));
    fireEvent.click(screen.getByLabelText('Module codes'));
    await waitFor(() => expect(last().details.modules?.[0].label).toBe('CODE0'));
    fireEvent.click(screen.getByLabelText('Module codes'));
    fireEvent.click(screen.getByLabelText('Next due dates'));
    await waitFor(() => expect(last().details.deadlines?.length).toBeGreaterThan(0));
    expect(JSON.stringify(last())).not.toContain('Private title');
    fireEvent.click(screen.getByLabelText('Next due dates'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'My name' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'My name' }), { target: { value: 'Sam' } });
    await waitFor(() => expect(last().details).toEqual({ name: 'Sam' }));

    expect(JSON.stringify(localStorage)).toBe(stored);
    cleanup();
    await open();
    expect(last().details).toEqual({});
  });

  it('copies the very file that is shown', async () => {
    const write = vi.fn(async (_: unknown[]) => {});
    Object.assign(navigator, { clipboard: { write } });
    vi.stubGlobal('ClipboardItem', class { constructor(public data: Record<string, Blob>) {} });
    await open();
    const shown = (URL.createObjectURL as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];
    fireEvent.click(screen.getByRole('button', { name: 'Copy picture' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Copied'));
    expect((write.mock.calls[0][0][0] as { data: Record<string, Blob> }).data['image/png']).toBe(shown);
  });

  it('counts the lectures of the modules it names', () => {
    const s = demoState(T);
    const d = damageOf(s, buildPlan(s, T));
    const extras = extrasOf(s, d, T);
    expect(extras.modules!.reduce((n, m) => n + m.left, 0)).toBe(factsOf(d).lectures);
    expect(extrasOf({ ...s, sheets: s.sheets.map((x) => ({ ...x, dueDate: addDays(T, -3) })) }, d, T).deadlines).toEqual([]);
  });
});

describe('then and now', () => {
  const link = () => screen.queryByRole('link', { name: 'Make a picture of then and now' });

  it('is offered from recorded dates only, and draws the number the report shows', async () => {
    render(<DamageView />);
    expect(link()).toBeNull(); // the example lectures have no recording dates
    cleanup();
    act(() => mutate((s) => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, recordedAt: `${addDays(T, -60)}T10:00:00.000Z` })) })));
    render(<DamageView />);
    expect(link()!.getAttribute('href')).toBe('#/damage/comeback');
    cleanup();
    location.hash = '#/damage/comeback';
    render(<DamageView />);
    await waitFor(() => expect(screen.getByRole('img')).toBeTruthy());
    const last = drawn[drawn.length - 1];
    expect(last.kind).toBe('comeback');
    expect(last.facts).toMatchObject({ now: 74, details: {} });
  });
});

describe('the line after the first import', () => {
  const line = () => screen.queryByText(/The count is in/);

  it('is never shown to someone who already uses the app', () => {
    render(<DamageNotice route="today" />);
    expect(line()).toBeNull();
  });

  it('waits for lectures, shows on Today only, and once', () => {
    act(() => actions.clearAll());
    damageDue();
    const { rerender } = render(<DamageNotice route="library" />);
    expect(line()).toBeNull();
    rerender(<DamageNotice route="today" />);
    expect(line()).toBeNull();
    act(() => mutate(() => demoState(T)));
    expect(line()).toBeTruthy();
    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Dismiss' }));
    expect(line()).toBeNull();
    expect(isDamageDue()).toBe(false);
    cleanup();
    damageDue();
    render(<DamageNotice route="today" />);
    expect(line()).toBeNull();
  });

  it('ends once the student has walked past it or read the report', () => {
    damageDue();
    const { rerender } = render(<DamageNotice route="today" />);
    expect(line()).toBeTruthy();
    rerender(<DamageNotice route="plan" />);
    rerender(<DamageNotice route="today" />);
    expect(line()).toBeNull();
    cleanup();
    localStorage.removeItem('lc:damage');
    damageDue();
    render(<DamageView />);
    expect(isDamageDue()).toBe(false);
  });
});
