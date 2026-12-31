// @vitest-environment jsdom
/** Solutions open at the question being worked on, and a replaced sheet PDF never costs any work. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const pdf = vi.hoisted(() => ({
  files: {} as Record<string, { label: string; parentLabel?: string; page: number }[]>,
  hash: 'h1',
}));
vi.mock('../../integrations/pdf/detect-questions', () => ({ detectQuestionsForResource: async (id: string) => pdf.files[id] ?? null }));
vi.mock('../../components/pdf/PdfViewer', () => ({
  default: (p: { initialPage?: number; goTo?: { page: number } }) => <div data-testid="pdf">{`page ${p.goTo?.page ?? p.initialPage ?? 1}`}</div>,
}));
vi.mock('../../state/library', async (original) => {
  const items = () =>
    [
      { id: 'sheet-pdf', title: 'Problem Sheet 1', kind: 'sheet' },
      { id: 'sol-pdf', title: 'Solutions 1', kind: 'solutions' },
      { id: 'new-pdf', title: 'Sheet 1 corrected', kind: 'other' },
    ].map((r) => ({ ...r, moduleId: moduleId, position: 0, cached: { hash: r.id === 'sheet-pdf' ? pdf.hash : r.id[0], size: 1 } }));
  return {
    ...(await original<typeof import('../../state/library')>()),
    useLibrary: items,
    useResource: (id?: string) => items().find((r) => r.id === id),
    getResource: (id?: string) => items().find((r) => r.id === id),
    getResourceBlob: async () => new Blob(['x']),
  };
});

import { setLibraryPrefs } from '../../state/library';
import SheetWorkspace from './SheetWorkspace';
import { actions, getState } from '../../state/store';
import { lapTimer, parentNumber, solutionPage } from '../../state/questions';
import { timer } from '../../state/timer';

let sheetId = '';
let moduleId = '';
const sheet = () => getState().sheets.find((x) => x.id === sheetId)!;
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(100)));
const q = (label: string, page: number) => ({ label, page });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T10:00:00'));
  localStorage.clear();
  sessionStorage.clear();
  actions.resetToSample();
  lapTimer._reset();
  timer.discard();
  const s = getState().sheets.find((x) => !x.done)!;
  sheetId = s.id;
  moduleId = s.moduleId;
  actions.updateSheet(sheetId, { title: 'Problem Sheet 1', resourceId: 'sheet-pdf', questions: undefined, questionsDetectedFrom: undefined, solutionRevealedAt: undefined, progress: 0, done: false });
  pdf.hash = 'h1';
  pdf.files = { 'sheet-pdf': [q('1', 1), q('2', 1), q('3', 2)], 'sol-pdf': [q('1', 1), q('2', 3), q('3', 4)] };
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  location.hash = `#/sheet/${sheetId}`;
});

afterEach(() => {
  cleanup();
  lapTimer._reset();
  vi.useRealTimers();
});

const solutionsShown = () => screen.getAllByTestId('pdf').at(-1)!.textContent;

describe('solutions page', () => {
  it('is only given when the solutions are numbered like the sheet', () => {
    const qs = [{ label: '1' }, { label: '2(a)', parentLabel: '2' }, { label: '2(b)', parentLabel: '2' }] as never;
    expect(parentNumber({ label: '2b' })).toBe('2');
    expect(solutionPage([q('1', 1), q('2', 3)], qs, '2')).toBe(3);
    expect(solutionPage([q('1', 1)], qs, '1')).toBeUndefined(); // one missing
    expect(solutionPage([q('1', 1), q('2', 1), q('3', 1)], qs, '2')).toBeUndefined(); // a list of steps
    expect(solutionPage([], qs, '1')).toBeUndefined();
  });

  it('warns first, opens at the current question and offers the next one without jumping', async () => {
    render(<SheetWorkspace />);
    await settle();
    fireEvent.keyDown(window, { key: 's' });
    expect(screen.getByText('The page may show answers to other questions too.')).toBeTruthy();
    fireEvent.click(screen.getByText('Show solutions anyway'));
    await settle();
    expect(solutionsShown()).toBe('page 3');
    fireEvent.keyDown(window, { key: 's' });
    await settle();
    expect(solutionsShown()).toBe('page 3');
    fireEvent.click(screen.getByRole('button', { name: 'Go to Question 3' }));
    expect(solutionsShown()).toBe('page 4');
  });

  it('starts at page 1 and says so when the question cannot be found', async () => {
    pdf.files['sol-pdf'] = [];
    render(<SheetWorkspace />);
    await settle();
    fireEvent.click(screen.getByText('Show solutions anyway'));
    await settle();
    expect(solutionsShown()).toBe('page 1');
    expect(screen.getByText("Couldn't find Question 1 in the solutions, so this starts at page 1.")).toBeTruthy();
  });
});

describe('a replaced sheet PDF', () => {
  const update = () => screen.queryByRole('button', { name: 'Update the question list' });
  const replace = () => {
    pdf.hash = 'h2';
    pdf.files['sheet-pdf'] = [q('1', 2), q('2', 2), q('3', 3), q('4', 3)];
  };
  const open = async () => {
    const view = render(<SheetWorkspace />);
    await settle();
    return view;
  };

  it('is read again quietly while nothing has been worked', async () => {
    actions.updateSheet(sheetId, { resourceId: 'sheet-pdf' });
    pdf.files['sheet-pdf'] = [q('1', 1)];
    const first = await open();
    first.unmount();
    lapTimer._reset();
    actions.updateSheet(sheetId, { questions: sheet().questions!.map((x) => ({ ...x, status: 'not-started' as const, activeSec: 0 })) });
    replace();
    await open();
    expect(sheet().questions).toHaveLength(4);
    expect(sheet().questionsDetectedFrom!.hash).toBe('h2');
    expect(update()).toBeNull();
  });

  it('says so when another PDF is put on a sheet with work, and adds its new questions', async () => {
    const first = await open();
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    fireEvent.keyDown(window, { key: 's' });
    first.unmount();
    pdf.files['new-pdf'] = [q('1', 1), q('2', 1), q('3', 2), q('4', 2)];
    actions.updateSheet(sheetId, { resourceId: 'new-pdf' });
    await open();
    expect(screen.getByText('These questions came from a different PDF.')).toBeTruthy();
    const worked = sheet().questions![0];
    fireEvent.click(update()!);
    await settle();
    expect(sheet().questions!.map((x) => x.label)).toEqual(['1', '2', '3', '4']);
    expect(sheet().questions![0].activeSec).toBe(worked.activeSec);
    expect(update()).toBeNull();
  });

  it('asks first when there is work, and keeps it with its time', async () => {
    const first = await open();
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    fireEvent.keyDown(window, { key: 's' });
    first.unmount();
    replace();
    await open();
    expect(sheet().questions).toHaveLength(3);
    const worked = sheet().questions![0];
    fireEvent.click(update()!);
    await settle();
    expect(sheet().questions).toHaveLength(4);
    expect(sheet().questions![0]).toMatchObject({ id: worked.id, status: 'solved', activeSec: worked.activeSec, laps: worked.laps, page: 2 });
    expect(update()).toBeNull();
  });

  it('data from before hashes were stored triggers nothing', async () => {
    const first = await open();
    fireEvent.keyDown(window, { key: 's' });
    first.unmount();
    const { hash: _h, ...old } = sheet().questionsDetectedFrom!;
    actions.updateSheet(sheetId, { questionsDetectedFrom: old });
    replace();
    await open();
    expect(update()).toBeNull();
    expect(sheet().questions).toHaveLength(3);
  });
});

describe('when solutions can be opened without asking', () => {
  /** Offered with nothing to confirm (the PDF viewer, and so its tabs, is a stand-in here). */
  const unasked = () => screen.queryByRole('button', { name: 'Show solutions' });
  const open = async (policy: 'ask' | 'finished' | 'always') => {
    setLibraryPrefs({ solutionReveal: policy });
    render(<SheetWorkspace />);
    await settle();
    await settle();
  };

  it('asks by default', async () => {
    await open('ask');
    fireEvent.keyDown(window, { key: 's' });
    await settle();
    expect(unasked()).toBeNull();
  });

  it('after a question: nothing until one is finished, and they never open on their own', async () => {
    await open('finished');
    expect(unasked()).toBeNull();
    fireEvent.keyDown(window, { key: 's' });
    await settle();
    expect(unasked()).not.toBeNull();
    expect(screen.queryByText('page 3')).toBeNull();
    expect(sheet().solutionRevealedAt).toBeUndefined();
    fireEvent.click(unasked()!);
    await settle();
    expect(sheet().solutionRevealedAt).toBeTruthy();
  });

  it('always: there from the start', async () => {
    await open('always');
    expect(unasked()).not.toBeNull();
    expect(sheet().solutionRevealedAt).toBeUndefined();
  });
});
