import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { memoryTranscriptStore, transcriptKeyOf } from '@core';
import TranscriptView from './TranscriptView';
import { actions, getState, mutate } from '../../state/store';
import { _setTranscriptStore } from '../../state/transcripts';

const store = memoryTranscriptStore();

describe('transcript page', () => {
  let id = '';
  beforeEach(async () => {
    actions.resetToSample();
    mutate((s) => ({ ...s, lectures: s.lectures.map((l, i) => (i === 0 ? { ...l, echoLessonId: 'G_one' } : l)) }));
    id = getState().lectures[0].id;
    location.hash = `#/transcript/${encodeURIComponent(id)}`;
    store.data.clear();
    await store.put({
      lessonId: transcriptKeyOf(getState().lectures[0])!,
      status: 'ok',
      cues: [
        { start: 5, end: 9, text: 'First we bound the sum.' },
        { start: 754, end: 758, text: 'Then the quuxoid bound follows.' },
      ],
      fetchedAt: '2026-10-01T00:00:00.000Z',
    });
    await _setTranscriptStore(store);
  });
  afterEach(() => cleanup());

  it('shows paragraphs with times and jumps between matches', async () => {
    const { container } = render(<TranscriptView />);
    await waitFor(() => screen.getByText('12:34'));
    expect(screen.getByRole('button', { name: 'Play from 0:05' })).toBeTruthy();
    const find = screen.getByLabelText('Find in this transcript');
    fireEvent.change(find, { target: { value: 'bound' } });
    await waitFor(() => screen.getByText('1 of 2'));
    fireEvent.keyDown(find, { key: 'Enter' });
    await waitFor(() => screen.getByText('2 of 2'));
    expect(container.querySelector('mark[data-current]')?.closest('[data-p]')?.getAttribute('data-p')).toBe('1');
    fireEvent.change(find, { target: { value: 'follows quuxoid' } });
    await waitFor(() => screen.getByText('1 of 1 places'));
    fireEvent.change(find, { target: { value: 'zzzz' } });
    await waitFor(() => screen.getByText('Not found'));
  });

  it('offers to fetch when nothing is saved, and tells "none" apart', async () => {
    store.data.clear();
    await _setTranscriptStore(store);
    render(<TranscriptView />);
    await waitFor(() => screen.getByText('No transcript saved yet'));
    cleanup();
    await store.put({ lessonId: transcriptKeyOf(getState().lectures[0])!, status: 'none', cues: [], fetchedAt: '2026-10-01T00:00:00.000Z' });
    await _setTranscriptStore(store);
    render(<TranscriptView />);
    await waitFor(() => screen.getByText('No transcript for this lecture'));
  });
});
