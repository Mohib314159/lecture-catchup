import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { memoryTranscriptStore } from '@core';
import { actions, getState, mutate } from '../../state/store';
import { _setTranscriptStore } from '../../state/transcripts';
import * as run from '../../state/transcriptRun';
import ModuleTranscripts from './ModuleTranscripts';

vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), isExtension: true }));

describe('the module’s transcript line', () => {
  afterEach(() => cleanup());

  it('tells saved, none and not checked apart, and asks before switching saving on', async () => {
    actions.resetToSample();
    mutate((s) => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, echoLessonId: undefined, url: `https://echo360.org.uk/lesson/${l.id}/classroom` })) }));
    const m = getState().modules[0];
    const mine = getState().lectures.filter((l) => l.moduleId === m.id);
    const store = memoryTranscriptStore();
    await store.put({ lessonId: mine[0].id, status: 'ok', cues: [{ start: 0, end: 1, text: 'x' }], fetchedAt: '' });
    await store.put({ lessonId: mine[1].id, status: 'none', cues: [], fetchedAt: new Date().toISOString() });
    await _setTranscriptStore(store);
    const start = vi.spyOn(run, 'startTranscriptRun').mockResolvedValue();
    render(<ModuleTranscripts module={m} />);
    await waitFor(() => screen.getByText(`1 of ${mine.length} transcripts`));
    expect(screen.getByRole('region', { name: 'Transcripts' }).textContent).toContain(`1 has none · ${mine.length - 2} not checked`);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch all transcripts' }));
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: `Switch on and fetch ${mine.length - 2}` }));
    expect(start).toHaveBeenCalledWith(m.id);
    expect(getState().prefs?.transcripts?.save).toBe(true);
  });
});
