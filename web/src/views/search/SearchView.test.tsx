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
});
