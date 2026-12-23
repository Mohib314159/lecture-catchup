// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ResumeCard } from './ResumeCard';
import { _relaunch, noteSheet } from '../../state/resume';
import { questionActions } from '../../state/questions';
import { actions, getState } from '../../state/store';

let sheetId = '';
const sheet = () => getState().sheets.find((x) => x.id === sheetId)!;

beforeEach(() => {
  localStorage.clear();
  actions.resetToSample();
  sheetId = getState().sheets.find((x) => !x.done)!.id;
  actions.updateSheet(sheetId, { questions: undefined, progress: 0, done: false, progressOverride: undefined });
  questionActions.quickSetup(sheetId, 4);
  location.hash = '#/today';
  act(() => _relaunch());
});
afterEach(cleanup);

describe('Pick up where you left off', () => {
  it('is absent with no last place', () => {
    render(<ResumeCard />);
    expect(screen.queryByText('Pick up where you left off')).toBeNull();
  });

  it('names the sheet, question and page, and Resume opens that sheet', () => {
    noteSheet(sheetId, { questionId: sheet().questions![3].id, page: 2 });
    act(() => _relaunch());
    render(<ResumeCard />);
    expect(screen.getByText(`${sheet().title} · Q4 · page 2`)).toBeTruthy();
    fireEvent.click(screen.getByText('Resume'));
    expect(location.hash).toBe(`#/sheet/${sheetId}`);
    expect(screen.queryByText('Pick up where you left off')).toBeNull();
  });

  it('dismissing hides it, also on the next launch', () => {
    noteSheet(sheetId, { page: 2 });
    act(() => _relaunch());
    render(<ResumeCard />);
    fireEvent.click(screen.getByLabelText('Dismiss'));
    expect(screen.queryByText('Pick up where you left off')).toBeNull();
    act(() => _relaunch());
    expect(screen.queryByText('Pick up where you left off')).toBeNull();
  });
});
