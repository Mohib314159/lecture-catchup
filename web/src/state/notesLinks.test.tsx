import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({ lectures: [] as any[], sheets: [] as any[], modules: [{ id: 'm', name: 'Algebra' }] as any[] }));
const openInLibrary = vi.hoisted(() => vi.fn());
const library = vi.hoisted(() => [
  { id: 'w1', moduleId: 'm', title: 'Week 1 notes', kind: 'notes', week: 1, cached: { hash: 'a' } },
  { id: 'w2', moduleId: 'm', title: 'Week 2 notes', kind: 'notes', week: 2, cached: { hash: 'b' } },
]);
vi.mock('./store', () => ({
  getState: () => state,
  actions: {
    updateLecture: (id: string, patch: object) => Object.assign(state.lectures.find((l) => l.id === id), patch),
    updateSheet: (id: string, patch: object) => Object.assign(state.sheets.find((s) => s.id === id), patch),
  },
}));
vi.mock('./library', () => ({
  openInLibrary,
  useLibrary: () => library,
  getLibrary: () => library,
  getResource: (id: string) => library.find((r) => r.id === id),
}));
vi.mock('../integrations/pdf/outline', () => ({ readOutline: async (id: string) => (id === 'w2' ? [{ title: 'Quotient groups', page: 7 }] : []) }));
vi.mock('../integrations/pdf/detect-questions', () => ({ detectQuestionsForResource: async () => null }));

import { useRelevantNotes } from '../components/notes/RelevantNotes';
import { relevantNotes, setNotesLink } from './notesLinks';

function Button({ id }: { id: string }) {
  const n = useRelevantNotes({ kind: 'lecture', id }, 'm', undefined);
  return (
    <>
      <button onClick={() => void n.open()}>Open relevant notes</button>
      {n.modal}
    </>
  );
}

const lecture = (id: string, title: string) => ({ id, moduleId: 'm', title, index: 1, recordedAt: '2026-10-05T09:00:00' });

beforeEach(() => {
  state.lectures = [lecture('l1', 'Lecture 1'), lecture('l2', 'Quotient groups'), { ...lecture('l9', 'Lecture 9'), recordedAt: undefined, index: 9 }];
});
afterEach(() => {
  cleanup();
  openInLibrary.mockClear();
});

describe('relevant notes', () => {
  it('stores a confident match, and a manual choice beats it', async () => {
    expect((await relevantNotes({ kind: 'lecture', id: 'l1' })).link?.resourceId).toBe('w1');
    expect(state.lectures[0].notesLink).toMatchObject({ resourceId: 'w1', source: 'auto' });
    setNotesLink({ kind: 'lecture', id: 'l1' }, { resourceId: 'w2', page: 3 });
    expect((await relevantNotes({ kind: 'lecture', id: 'l1' })).link).toMatchObject({ resourceId: 'w2', page: 3, source: 'manual' });
  });

  it('opens the viewer at the matched page', async () => {
    // No date and no "lecture 2" notes, so the heading inside the week 2 PDF decides.
    state.lectures[1].recordedAt = undefined;
    state.lectures[1].index = 2;
    render(<Button id="l2" />);
    fireEvent.click(screen.getByText('Open relevant notes'));
    await waitFor(() => expect(openInLibrary).toHaveBeenCalledWith('w2', 7));
  });

  it('asks when unsure and saves the choice as manual', async () => {
    render(<Button id="l9" />);
    fireEvent.click(screen.getByText('Open relevant notes'));
    fireEvent.click(await screen.findByRole('button', { name: /Week 2 notes/ }));
    expect(openInLibrary).toHaveBeenCalledWith('w2', undefined);
    expect(state.lectures[2].notesLink).toMatchObject({ resourceId: 'w2', source: 'manual' });
  });
});

describe('manual notes link whose file is missing', () => {
  it('is not overwritten by a confident auto match', async () => {
    setNotesLink({ kind: 'lecture', id: 'l1' }, { resourceId: 'gone' });
    expect((await relevantNotes({ kind: 'lecture', id: 'l1' })).link?.resourceId).toBe('w1');
    expect(state.lectures[0].notesLink).toMatchObject({ resourceId: 'gone', source: 'manual' });
  });
});
