// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyState, today as todayFn, type AppState } from '@core';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const opened = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('../../state/workspace', () => ({ openTask: (r: unknown) => opened.calls.push(r) }));

import { getState, mutate } from '../../state/store';
import { withCalendars } from '../../state/calendars';
import { ClassesCard } from './ClassesCard';

const day = todayFn();
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const show = () => act(() => root.render(<ClassesCard state={getState()} today={day} />));

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const s: AppState = {
    ...emptyState(day),
    modules: [{ id: 'm', code: 'MA270', name: 'Analysis', color: '#7C8CF8', priority: 2, playbackSpeed: 2, overhead: 0.35 }],
    lectures: [{ id: 'l1', moduleId: 'm', index: 1, title: 'Limits', durationMin: 50, done: false, source: 'echo360', url: 'https://echo360.org.uk/lesson/1/classroom', recordedAt: `${day}T10:05:00.000` }],
  } as AppState;
  const feed = {
    id: 'c', name: 'Timetable', importedAt: 'x', eventCount: 3, from: day, to: day,
    blocks: { [day]: [[600, 660], [720, 780], [840, 900]] as [number, number][] },
    homeBlocks: { [day]: [[840, 900]] as [number, number][] },
    classes: [
      { date: day, start: 600, end: 660, code: 'MA270', type: 'lecture' as const, place: 'MS.01' },
      { date: day, start: 720, end: 780, code: 'MA270', type: 'lecture' as const, place: 'MS.01' },
      { date: day, start: 840, end: 900, code: 'MA270', type: 'seminar' as const, place: 'B3.02' },
    ],
  };
  mutate(() => withCalendars(s, [feed]));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('lists today, opens a posted recording, and the switch gives lecture time back', () => {
  show();
  expect(host.textContent).toContain('3 today');
  expect(host.textContent).toContain('Seminar · B3.02');
  expect(getState().availability.busy?.[day]).toBe(180);
  expect(host.textContent).not.toContain('not posted yet');

  act(() => host.querySelector<HTMLInputElement>('[role="switch"]')!.click());
  show();
  expect(getState().prefs?.workFromHome).toBe(true);
  expect(getState().availability.busy?.[day]).toBe(60);
  expect(host.textContent).toContain('Recording not posted yet');
  expect(host.textContent).not.toContain('MS.01');
  expect(host.textContent).toContain('B3.02');

  const watch = [...host.querySelectorAll('button')].filter((b) => b.textContent === 'Watch recording');
  expect(watch).toHaveLength(1);
  act(() => watch[0].click());
  expect(opened.calls).toEqual([{ kind: 'lecture', refId: 'l1' }]);

  act(() => host.querySelector<HTMLInputElement>('[role="switch"]')!.click());
  expect(getState().availability.busy?.[day]).toBe(180);
});

it('shows nothing on a day without classes', () => {
  act(() => root.render(<ClassesCard state={getState()} today="2030-01-01" />));
  expect(host.innerHTML).toBe('');
});
