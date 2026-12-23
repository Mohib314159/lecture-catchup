import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SearchView from './SearchView';
import { actions, getState } from '../../state/store';

describe('SearchView', () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    actions.resetToSample();
    location.hash = '#/search';
  });

  it('shows ranked results, source attribution and a coverage line, and never matches nonsense', async () => {
    render(<SearchView />);
    expect(screen.getByText(/PDFs? indexed/)).toBeTruthy();
    const word = getState().lectures[0].title.split(/\s+/)[0];
    fireEvent.change(screen.getByLabelText('Search everything'), { target: { value: word } });
    await waitFor(() => expect(screen.getAllByRole('button').some((b) => b.hasAttribute('data-hit'))).toBe(true));
    fireEvent.change(screen.getByLabelText('Search everything'), { target: { value: 'zzqqxxnotaword' } });
    await waitFor(() => expect(screen.getByText(/Nothing found/)).toBeTruthy());
  });

  it('forgives a typo and says so, and offers everything when the filter hides the matches', async () => {
    actions.updateLecture(getState().lectures[0].id, { title: 'Sequential continuity' });
    render(<SearchView />);
    const box = screen.getByLabelText('Search everything');
    fireEvent.change(box, { target: { value: 'sequential contunuity' } });
    await waitFor(() => expect(screen.getByText(/Showing close spellings/)).toBeTruthy());
    expect(document.querySelectorAll('[data-hit]').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    await waitFor(() => expect(screen.getByText(/it is in your other material/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Search everything' }));
    await waitFor(() => expect(document.querySelectorAll('[data-hit]').length).toBeGreaterThan(0));
  });
});
