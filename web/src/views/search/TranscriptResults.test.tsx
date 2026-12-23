import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { memoryTranscriptStore, transcriptKeyOf } from '@core';
import SearchView from './SearchView';
import TranscriptSection from '../settings/sections/TranscriptSection';
import { actions, getState, mutate } from '../../state/store';
import { _setTranscriptStore, setSaveTranscripts } from '../../state/transcripts';

describe('transcripts in search and settings', () => {
  const store = memoryTranscriptStore();
  beforeEach(async () => {
    actions.resetToSample();
    location.hash = '#/search';
    mutate((s) => ({ ...s, lectures: s.lectures.map((l, i) => (i === 0 ? { ...l, echoLessonId: 'G_one' } : l)) }));
    await store.put({ lessonId: transcriptKeyOf(getState().lectures[0])!, status: 'ok', cues: [{ start: 754, end: 758, text: 'here is the definition of a quuxoid' }], fetchedAt: '' });
    await _setTranscriptStore(store);
  });
  afterEach(() => cleanup());

  it('shows a timestamped, highlighted hit and jumps the lecture there', async () => {
    render(<SearchView />);
    fireEvent.change(screen.getByLabelText('Search everything'), { target: { value: 'quuxoid' } });
    await waitFor(() => expect(screen.getByText('12:34')).toBeTruthy());
    expect(screen.getByText('quuxoid').tagName).toBe('MARK');
    expect(screen.getByText('possible definition')).toBeTruthy();
    expect(screen.queryByText(/Nothing found/)).toBeNull();
  });

  it('is off by default and deletes what is saved', async () => {
    expect(getState().prefs?.transcripts?.save ?? false).toBe(false);
    render(<TranscriptSection />);
    const toggle = screen.getByRole('switch') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    setSaveTranscripts(true);
    await waitFor(() => expect(toggle.checked).toBe(true));
    await waitFor(() => screen.getByText('1 lecture'));
    fireEvent.click(screen.getByRole('button', { name: /^Delete transcripts for/ }));
    await waitFor(() => expect(store.data.size).toBe(0));
  });
});
