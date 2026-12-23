// @vitest-environment jsdom
/** Back from the sheet workspace: where it goes, and that no timing is lost or added on the way. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../integrations/pdf/detect-questions', () => ({ detectQuestionsForResource: async () => null }));

import SheetWorkspace from './SheetWorkspace';
import { actions, getState } from '../../state/store';
import { lapTimer, questionActions } from '../../state/questions';
import { timer } from '../../state/timer';
import { navigate } from '../../router';
import { bootViewState } from '../../state/viewState';

let sheetId = '';
const sheet = () => getState().sheets.find((x) => x.id === sheetId)!;
const tick = () => act(async () => void (await vi.advanceTimersByTimeAsync(50)));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T10:00:00'));
  localStorage.clear();
  sessionStorage.clear();
  actions.resetToSample();
  lapTimer._reset();
  timer.discard();
  sheetId = getState().sheets.find((x) => !x.done)!.id;
  actions.updateSheet(sheetId, { questions: undefined, resourceId: undefined, progress: 0, done: false, progressOverride: undefined });
  questionActions.quickSetup(sheetId, 3);
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  history.replaceState(null, '', '#/library');
  bootViewState();
  navigate('sheet', sheetId);
  await tick();
});

afterEach(() => {
  cleanup();
  lapTimer._reset();
  vi.useRealTimers();
});

describe('Back from a sheet', () => {
  it('names the launching screen and goes there', async () => {
    render(<SheetWorkspace />);
    const back = screen.getByRole('button', { name: 'Back to Library' });
    expect(back.title).toBe('Back to Library (Alt+Left)');
    fireEvent.click(back);
    await tick();
    expect(location.hash).toBe('#/library');
  });

  it('does the same on Alt+Left', async () => {
    render(<SheetWorkspace />);
    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
    await tick();
    expect(location.hash).toBe('#/library');
  });

  it('pauses the lap, adds nothing while away, and restores the question and time', async () => {
    const view = render(<SheetWorkspace />);
    const q1 = sheet().questions![0].id;
    await act(async () => void (await vi.advanceTimersByTimeAsync(65_000)));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Library' }));
    view.unmount(); // App swaps the view
    await tick();
    expect(lapTimer.isRunningOn(sheetId)).toBe(false);
    expect(lapTimer.run(sheetId)).toMatchObject({ questionId: q1, paused: 'left' });
    expect(sheet().questions![0].activeSec).toBe(65);

    await act(async () => void (await vi.advanceTimersByTimeAsync(600_000)));
    expect(sheet().questions![0].activeSec).toBe(65);

    navigate('sheet', sheetId);
    await tick();
    render(<SheetWorkspace />);
    expect(lapTimer.isRunningOn(sheetId, q1)).toBe(true);
    expect(screen.getByLabelText(/Time on this question 1:05/)).toBeTruthy();
    expect(sheet().questions![0].laps ?? []).toHaveLength(0);
  });

  it('leaves a lap you paused yourself paused', async () => {
    const view = render(<SheetWorkspace />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    fireEvent.keyDown(window, { key: ' ' });
    view.unmount();
    await tick();
    render(<SheetWorkspace />);
    expect(lapTimer.isRunningOn(sheetId)).toBe(false);
    expect(lapTimer.run(sheetId)!.paused).toBe('user');
    expect(screen.getByLabelText(/Time on this question 0:20/)).toBeTruthy();
  });
});
