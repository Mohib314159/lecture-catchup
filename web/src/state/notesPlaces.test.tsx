import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ lectures: [] as any[], sheets: [] as any[], modules: [{ id: 'm', name: 'Economics' }] as any[] }));
const h = vi.hoisted(() => ({ library: [] as any[], texts: {} as Record<string, string[]>, lines: null as any, asked: 0 }));
const openInLibrary = vi.hoisted(() => vi.fn());
vi.mock('./store', () => ({ getState: () => state, actions: { updateSheet: (id: string, patch: object) => Object.assign(state.sheets.find((s) => s.id === id), patch) } }));
vi.mock('./library', () => ({
  openInLibrary,
  useLibrary: () => h.library,
  getLibrary: () => h.library,
  getResource: (id: string) => h.library.find((r) => r.id === id),
  getResourceBlob: async () => new Blob(['%PDF']),
}));
vi.mock('./search', () => ({ idbTextStore: { get: async (hash: string) => (h.asked++, h.texts[hash]?.map((text, i) => ({ page: i + 1, text })) ?? null) } }));
vi.mock('../integrations/pdf/outline', () => ({ readOutline: async () => [] }));
vi.mock('../integrations/pdf/detect-questions', () => ({ detectQuestionsForResource: async () => null, readPdfLines: async () => h.lines }));

import { QuestionNotes } from '../components/notes/QuestionNotes';

const file = (id: string, over: object = {}) => ({ id, moduleId: 'm', title: `Notes ${id}`, kind: 'notes', cached: { hash: `${id}-${n}` }, ...over });
/** The box when no page stands out: it still opens the sheet's notes. */
const PLAIN = 'Open relevant notesFinds the notes for this sheet';
const q = (label: string, over: object = {}): any => ({ id: `q${label}`, label, status: 'not-started', activeSec: 0, ...over });
let n = 0;
let sheet: any;

beforeEach(() => {
  vi.useFakeTimers();
  n++; // answers are kept by the files they came from
  h.asked = 0;
  h.library = [file('a'), file('b'), file('sheet', { kind: 'problem-sheet' }), file('sol', { kind: 'solutions' })];
  h.texts = {
    [`a-${n}`]: ['Consumer surplus\nThe area under the demand curve is the consumer surplus.', 'Price ceilings\nA price ceiling makes a shortage appear.'],
    [`b-${n}`]: ['Game theory\nEach player has a dominant strategy.', 'Rent control\nA price ceiling on rent.'],
    [`sol-${n}`]: ['A price ceiling makes a shortage appear. A price ceiling, a price ceiling.'],
  };
  h.lines = [{ page: 1, corner: { x: 0, y: 842 }, lines: ['1. Explain why a price ceiling makes a shortage appear.', '2. Balance the combustion of propane.', '3. Find the consumer surplus.'].map((text, i) => ({ text, x: 72, y: 700 - i * 20, size: 11 })) }];
  sheet = { id: 's', moduleId: 'm', title: 'Sheet 1', resourceId: 'sheet', questions: [q('1'), q('2'), q('3')], progress: 0 };
  state.sheets = [sheet];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  openInLibrary.mockClear();
});

const settle = (ms = 1000) => act(() => vi.advanceTimersByTimeAsync(ms));
const main = () => screen.getByRole('button', { name: /Open relevant notes/ });

describe('the notes for the question on screen', () => {
  it('names the page and the words, and a press opens it there', async () => {
    render(<QuestionNotes sheet={sheet} question={sheet.questions[0]} />);
    expect(main().textContent).toBe(PLAIN);
    await settle();
    expect(main().textContent).toContain('page 2');
    expect(main().textContent).toContain('Notes a');
    expect(main().textContent).toContain('price ceiling');
    expect(openInLibrary).not.toHaveBeenCalled();
    fireEvent.click(main());
    expect(openInLibrary).toHaveBeenCalledWith('a', 2);
    expect(sheet.notesLink).toBeUndefined(); // a guess is never saved
  });

  it('answers for the next question at once, and says nothing when nothing matches', async () => {
    const { rerender } = render(<QuestionNotes sheet={sheet} question={sheet.questions[0]} />);
    await settle();
    const asked = h.asked;
    rerender(<QuestionNotes sheet={sheet} question={sheet.questions[2]} />);
    expect(main().textContent).toContain('page 1');
    rerender(<QuestionNotes sheet={sheet} question={sheet.questions[1]} />);
    expect(main().textContent).toBe(PLAIN);
    await settle();
    expect(h.asked).toBe(asked);
  });

  it('never suggests a solutions file, under any name', async () => {
    h.library.push(file('copy', { cached: { hash: `sol-${n}` } }));
    h.library[0].kind = 'solutions';
    render(<QuestionNotes sheet={sheet} question={sheet.questions[0]} />);
    await settle();
    fireEvent.click(main());
    expect(openInLibrary).toHaveBeenCalledWith('b', 2);
    expect(screen.queryByText(/copy/)).toBeNull();
  });

  it('steps back for notes chosen by hand', async () => {
    sheet.questions[0].notesLink = { resourceId: 'b', page: 1, source: 'manual' };
    const { rerender } = render(<QuestionNotes sheet={sheet} question={sheet.questions[0]} />);
    await settle();
    expect(main().textContent).toContain('page 1');
    expect(main().textContent).not.toContain('Mentions');
    // A file chosen for the whole sheet: only places in that file.
    delete sheet.questions[0].notesLink;
    rerender(<QuestionNotes sheet={{ ...sheet, notesLink: { resourceId: 'b', source: 'manual' } }} question={sheet.questions[0]} />);
    await settle();
    expect(main().textContent).toContain('Notes b');
    expect(main().textContent).toContain('page 2');
    // A page of it: exactly that.
    rerender(<QuestionNotes sheet={{ ...sheet, notesLink: { resourceId: 'b', page: 1, source: 'manual' } }} question={sheet.questions[0]} />);
    await settle();
    expect(main().textContent).toContain('page 1');
    expect(main().textContent).not.toContain('Mentions');
  });

  it('looks again when the notes had not been read yet, and gives up in the end', async () => {
    const text = h.texts[`a-${n}`];
    h.texts = {};
    render(<QuestionNotes sheet={sheet} question={sheet.questions[0]} />);
    await settle();
    expect(main().textContent).toBe(PLAIN);
    h.texts = { [`a-${n}`]: text };
    await settle(6000);
    expect(main().textContent).toContain('page 2');
    await settle(300_000);
    const asked = h.asked;
    await settle(300_000);
    expect(h.asked).toBe(asked);
  });

  it('keeps the plain way in when the sheet cannot be read', async () => {
    h.lines = null;
    render(<QuestionNotes sheet={sheet} question={sheet.questions[0]} />);
    await settle();
    expect(main().textContent).toBe(PLAIN);
  });
});
