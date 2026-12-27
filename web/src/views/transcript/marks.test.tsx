import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { memoryTranscriptStore } from '@core';
import { actions, getState, mutate } from '../../state/store';
import { _setTranscriptStore } from '../../state/transcripts';
import LecturesTable from '../backlog/LecturesTable';

describe('lecture rows', () => {
  afterEach(() => cleanup());

  it('marks each lecture row only when it has been asked about', async () => {
    actions.resetToSample();
    mutate((s) => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, done: false, echoLessonId: `G_${l.id}` })) }));
    const m = getState().modules[0];
    const mine = getState().lectures.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index);
    const store = memoryTranscriptStore();
    await store.put({ lessonId: `G_${mine[0].id}`, status: 'ok', cues: [{ start: 0, end: 1, text: 'x' }], fetchedAt: '' });
    await store.put({ lessonId: `G_${mine[1].id}`, status: 'none', cues: [], fetchedAt: '' });
    await _setTranscriptStore(store);
    render(<LecturesTable module={m} onThrough={() => {}} />);
    await waitFor(() => screen.getAllByText(/transcript saved/));
    expect(screen.getAllByText(/transcript saved/)).toHaveLength(1);
    expect(screen.getAllByText(/no transcript/)).toHaveLength(1);
  });
});
