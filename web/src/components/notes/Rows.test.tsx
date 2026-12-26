// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bookmark, Confusion } from '@core';
import { importLocalPdf, openInLibrary } from '../../state/library';
import { clearDraft, loadDraft } from '../../state/notes';
import { setNotesLink } from '../../state/notesLinks';
import { actions, getState } from '../../state/store';
import { NoteEditor } from './NoteEditor';
import { BookmarkRow, ConfusionRow } from './Rows';

vi.mock('../../lib/pdf', () => ({}));
vi.mock('../../state/library', async (real) => ({ ...(await real<typeof import('../../state/library')>()), openInLibrary: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLElement;
let root: Root;
beforeEach(() => {
  el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
});
afterEach(() => act(() => root.unmount()));
const button = () => el.querySelector<HTMLButtonElement>('[aria-label="Open relevant notes"]');

describe('relevant notes from a bookmark or a confused mark', () => {
  it('open the notes linked to that lecture or sheet, and are offered only where there are some', async () => {
    const m = actions.addModule({ name: 'Analysis', color: '#888', priority: 2, playbackSpeed: 2, overhead: 1 });
    actions.addLectures(m, 1, 50);
    const lectureId = getState().lectures[0].id;
    const b: Bookmark = { id: 'b', lectureId, sec: 60, createdAt: '2026-12-01T00:00:00Z' };
    const c: Confusion = { id: 'c', target: { kind: 'lecture', id: lectureId, sec: 5 }, text: 'why', resolved: false, createdAt: '2026-12-01T00:00:00Z' };
    act(() => root.render(<BookmarkRow b={b} />));
    expect(button()).toBeNull();

    const notes = await importLocalPdf(new File([`%PDF-1.7 ${'x'.repeat(500)}`], 'Lecture notes.pdf', { type: 'application/pdf' }), { moduleId: m });
    act(() => setNotesLink({ kind: 'lecture', id: lectureId }, { resourceId: notes.id, page: 7 }));
    for (const row of [<BookmarkRow b={b} />, <ConfusionRow c={c} state={getState()} />]) {
      vi.mocked(openInLibrary).mockClear();
      act(() => root.render(row));
      await act(async () => button()!.click());
      expect(openInLibrary).toHaveBeenCalledWith(notes.id, 7);
    }
    act(() => root.render(<ConfusionRow c={{ ...c, target: { kind: 'general' } }} state={getState()} />));
    expect(button()).toBeNull();
  });
});

describe('the draft of a note', () => {
  it('is kept with every key, and does not come back after the note was saved', () => {
    const key = 'lc:draft:test';
    act(() => root.render(<NoteEditor value="" draftKey={key} onChange={() => undefined} />));
    const type = (text: string) => {
      const area = el.querySelector('textarea')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, text);
      act(() => void area.dispatchEvent(new Event('input', { bubbles: true })));
    };
    type('half a thought');
    expect(loadDraft(key)).toBe('half a thought'); // the page may close right now
    type('half a thought, finished');
    clearDraft(key); // saved with Ctrl+Enter straight away
    act(() => root.render(<p />));
    expect(loadDraft(key)).toBeNull();
  });
});
