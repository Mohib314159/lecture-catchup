// @vitest-environment jsdom
/** Notes and Inbox come back with the filters you left them with; a fresh visit starts clean. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import NotesView from './NotesView';
import InboxView from '../inbox/InboxView';
import { actions } from '../../state/store';
import { navigate } from '../../router';
import { bootViewState } from '../../state/viewState';

vi.mock('../../lib/pdf', () => ({}));

const tick = () => act(async () => void (await vi.advanceTimersByTimeAsync(50)));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  actions.resetToSample();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function goAwayAndBack(unmount: () => void) {
  navigate('library');
  await tick();
  unmount();
  history.back();
  await tick();
}

describe('filters on return', () => {
  it('Notes keeps its tab and search', async () => {
    history.replaceState(null, '', '#/notes');
    bootViewState();
    const view = render(<NotesView />);
    fireEvent.click(screen.getByText(/^Confusion \d/));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'limit' } });
    await goAwayAndBack(view.unmount);
    render(<NotesView />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('limit');
    expect(screen.getByText(/^Confusion \d/).closest('[aria-selected="true"], [aria-checked="true"], [aria-pressed="true"]')).toBeTruthy();
  });

  it('Inbox keeps its module', async () => {
    history.replaceState(null, '', '#/inbox');
    bootViewState();
    const view = render(<InboxView />);
    const select = () => screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    const chosen = select().options[1].value;
    fireEvent.change(select(), { target: { value: chosen } });
    await goAwayAndBack(view.unmount);
    const again = render(<InboxView />);
    expect(select().value).toBe(chosen);
    again.unmount();
    navigate('inbox');
    await tick();
    navigate('today');
    await tick();
    navigate('inbox');
    await tick();
    render(<InboxView />);
    expect(select().value).toBe('');
  });
});
