// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../../integrations/pdf/detect-questions', () => ({ detectQuestionsForResource: async () => null }));

import SheetWorkspace from './SheetWorkspace';
import { actions, getState } from '../../state/store';
import { lapTimer, questionActions } from '../../state/questions';
import { currentPlace } from '../../state/resume';
import { timer } from '../../state/timer';

let sheetId = '';
const sheet = () => getState().sheets.find((x) => x.id === sheetId)!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-12-18T10:00:00'));
  localStorage.clear();
  actions.resetToSample();
  lapTimer._reset();
  timer.discard();
  sheetId = getState().sheets.find((x) => !x.done)!.id;
  actions.updateSheet(sheetId, { questions: undefined, resourceId: undefined, progress: 0, done: false, progressOverride: undefined });
  if (typeof ResizeObserver === 'undefined') {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
  }
  Element.prototype.scrollIntoView ??= () => {};
  location.hash = `#/sheet/${sheetId}`;
});

afterEach(() => {
  cleanup();
  lapTimer._reset();
  vi.useRealTimers();
});

describe('sheet workspace', () => {
  it('starts Q1 on opening, and Solved records the lap and moves to Q2', () => {
    questionActions.quickSetup(sheetId, 3);
    render(<SheetWorkspace />);
    expect(lapTimer.isRunningOn(sheetId, sheet().questions![0].id)).toBe(true);
    act(() => void vi.advanceTimersByTime(65_000));
    expect(screen.getByLabelText(/Time on this question 1:05/)).toBeTruthy();
    fireEvent.click(screen.getByTitle('Solved (S)'));
    expect(sheet().questions![0]).toMatchObject({ status: 'solved', activeSec: 65 });
    expect(lapTimer.isRunningOn(sheetId, sheet().questions![1].id)).toBe(true);
    expect(screen.getByText(/1 solved in/)).toBeTruthy();
    fireEvent.keyDown(window, { key: 'a' });
    expect(sheet().questions![1].status).toBe('stuck');
    fireEvent.keyDown(window, { key: 'u' });
    expect(sheet().questions![1].status).toBe('attempting');
  });

  it('keeps every control while paused, and says why it stopped', () => {
    questionActions.quickSetup(sheetId, 3);
    render(<SheetWorkspace />);
    fireEvent.keyDown(window, { key: 's' });
    fireEvent.keyDown(window, { key: ' ' });
    const panel = within(screen.getByRole('region', { name: 'Question timer' }));
    expect(panel.getByText('Paused')).toBeTruthy();
    for (const title of ['Resume (Space)', 'Solved (S)', 'Attempted (A)', 'Skip (K)', 'Undo the last press (U)']) expect(panel.getByTitle(title)).toBeTruthy();
    fireEvent.click(panel.getByTitle('Resume (Space)'));
    act(() => lapTimer.pause(sheetId, 'switched', 'Lecture 4'));
    expect(panel.getByText('Paused: timing Lecture 4')).toBeTruthy();
    // A press while paused still counts, for this question.
    fireEvent.click(panel.getByTitle('Attempted (A)'));
    expect(sheet().questions![1].status).toBe('stuck');
  });

  it('starts the question named by ?q= instead of the first one', () => {
    questionActions.quickSetup(sheetId, 3);
    const third = sheet().questions![2].id;
    location.hash = `#/sheet/${sheetId}?q=${third}`;
    render(<SheetWorkspace />);
    expect(lapTimer.isRunningOn(sheetId, third)).toBe(true);
    expect(location.hash).toBe(`#/sheet/${sheetId}`);
  });

  it('reopening after a restart continues the same question, and the last place follows the timer', () => {
    questionActions.quickSetup(sheetId, 3);
    const view = render(<SheetWorkspace />);
    fireEvent.keyDown(window, { key: 's' });
    const second = sheet().questions![1].id;
    expect(currentPlace()).toMatchObject({ kind: 'sheet', sheetId, questionId: second });
    act(() => void vi.advanceTimersByTime(30_000));
    view.unmount();
    lapTimer._reload();
    render(<SheetWorkspace />);
    expect(lapTimer.isRunningOn(sheetId, second)).toBe(true);
    expect(currentPlace()).toMatchObject({ sheetId, questionId: second });
  });

  it('shows the summary once every question is pressed, and pauses when the workspace closes', () => {
    questionActions.quickSetup(sheetId, 2);
    const view = render(<SheetWorkspace />);
    fireEvent.keyDown(window, { key: 's' });
    fireEvent.keyDown(window, { key: 'k' });
    expect(screen.getByLabelText('Sheet summary')).toBeTruthy();
    expect(screen.getByText(/1 solved · 1 skipped/)).toBeTruthy();
    fireEvent.click(screen.getByTitle('Work on 2 again'));
    expect(lapTimer.isRunningOn(sheetId, sheet().questions![1].id)).toBe(true);
    view.unmount();
    act(() => void vi.advanceTimersByTime(10));
    expect(lapTimer.running()).toBeNull();
    expect(lapTimer.run(sheetId)!.paused).toBe('left');
  });

  it('with no questions offers manual setup, which starts timing straight away', () => {
    render(<SheetWorkspace />);
    fireEvent.click(screen.getByText('Start'));
    expect(lapTimer.isRunningOn(sheetId, sheet().questions![0].id)).toBe(true);
  });
});
