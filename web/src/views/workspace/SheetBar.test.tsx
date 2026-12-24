// @vitest-environment jsdom
/** The sheet at full size: one bar, and what is drawn on the sheet itself. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { PageLines } from '@core';

const pdf = vi.hoisted(() => ({ lines: [] as PageLines[], jumps: [] as unknown[], viewer: true }));
vi.mock('../../integrations/pdf/detect-questions', () => ({
  detectQuestionsForResource: async () => ['1', '2(a)', '2(b)', '3'].map((label) => ({ label, page: label === '3' ? 2 : 1, ...(label[1] ? { parentLabel: '2' } : {}) })),
  readPdfLines: async () => pdf.lines,
}));
vi.mock('../../components/pdf/PdfViewer', async () => {
  const { useImperativeHandle } = await import('react');
  return {
    default: (p: { plain?: boolean; marks?: { kind: string; note?: string; page: number }[]; goTo?: unknown; handle?: never; end?: React.ReactNode }) => {
      useImperativeHandle(p.handle, () => (pdf.viewer ? { zoomIn() {}, zoomOut() {}, fit() {}, find() {} } : null));
      pdf.jumps.push(p.goTo);
      return (
        <div data-testid="pdf" data-plain={!!p.plain}>
          <span>{(p.marks ?? []).map((m) => `${m.kind}${m.note ? ` ${m.note}` : ''} p${m.page}`).join(', ')}</span>
          {p.end}
        </div>
      );
    },
  };
});
vi.mock('../../state/library', async (original) => {
  const items = () => [{ id: 'sheet-pdf', title: 'Problem Sheet 1', kind: 'sheet', moduleId, position: 0, cached: { hash: 'h', size: 1 } }];
  const blob = new Blob(['x']);
  return {
    ...(await original<typeof import('../../state/library')>()),
    useLibrary: items,
    useResource: (id?: string) => items().find((r) => r.id === id),
    getResource: (id?: string) => items().find((r) => r.id === id),
    getResourceBlob: async () => blob,
  };
});

import SheetWorkspace from './SheetWorkspace';
import { actions, getState } from '../../state/store';
import { lapTimer } from '../../state/questions';
import { timer } from '../../state/timer';

let sheetId = '';
let moduleId = '';
const status = (label: string) => getState().sheets.find((x) => x.id === sheetId)!.questions!.find((q) => q.label === label)!.status;
const settle = (ms = 100) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const marks = () => screen.getByTestId('pdf').querySelector('span')!.textContent;
const key = (k: string) => fireEvent.keyDown(document.body, { key: k });
const full = async () => {
  render(<SheetWorkspace />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Full screen PDF' }));
  await settle();
};
const now = () => within(screen.getByRole('navigation', { name: 'Questions' })).getAllByRole('button').find((b) => b.getAttribute('aria-current'))?.textContent;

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
  actions.updateSheet(sheetId, { title: 'Problem Sheet 1', resourceId: 'sheet-pdf', questions: undefined, questionsDetectedFrom: undefined, progress: 0, done: false });
  const page = (n: number, ...text: string[]): PageLines => ({ page: n, corner: { x: 0, y: 842 }, lines: text.map((t, i) => ({ text: t, x: 72, y: 780 - i * 20, size: 11, right: 500 })) });
  pdf.lines = [page(1, '1. Show it', '2. Let f be a map', '(a) first', '(b) second'), page(2, '3. Last one')];
  pdf.jumps = [];
  pdf.viewer = true;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  // Browsers now hand back a promise here; an effect that returns it breaks the page.
  Element.prototype.scrollIntoView = (() => Promise.resolve()) as never;
  location.hash = `#/sheet/${sheetId}`;
});
afterEach(() => {
  cleanup();
  lapTimer._reset();
  vi.useRealTimers();
});

describe('the sheet at full size', () => {
  it('highlights the question being worked on and ticks off the finished ones', async () => {
    await full();
    expect(screen.getByTestId('pdf').dataset.plain).toBe('true');
    expect(now()).toBe('1');
    expect(marks()).toBe('now p1');
    await settle(65_000);
    fireEvent.click(screen.getByRole('button', { name: 'Solved' }));
    await settle();
    expect(now()).toBe('2(a)');
    expect(marks()).toBe('solved 1:05 p1, stem p1, now p1');
    key('a');
    await settle();
    expect(status('2(a)')).toBe('stuck');
    expect(marks()).toContain('attempted');
  });

  it('brings the next question into view, and only when it changes', async () => {
    await full();
    key('s');
    await settle();
    key('s');
    await settle();
    key('s');
    await settle();
    expect(now()).toBe('3');
    const there = pdf.jumps.at(-1);
    expect(there).toMatchObject({ page: 2 });
    await settle(5000); // the clock ticking must not pull the page back
    expect(pdf.jumps.at(-1)).toBe(there);
  });

  it('offers undo and how hard it was, then lets go of them', async () => {
    await full();
    key('s');
    await settle();
    const said = screen.getByRole('status');
    fireEvent.click(within(said).getByRole('radio', { name: '4' }));
    expect(getState().sheets.find((x) => x.id === sheetId)!.questions![0].difficulty).toBe(4);
    fireEvent.click(within(said).getByRole('button', { name: 'Undo' }));
    await settle();
    expect(now()).toBe('1');
    key('s');
    await settle(120_000);
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('goes back to a question from its number', async () => {
    await full();
    key('s');
    await settle();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Questions' })).getByRole('button', { name: '1' }));
    await settle();
    expect(now()).toBe('1');
  });

  it('closes a menu before it leaves full size, and opens the next sheet the way this one was left', async () => {
    await full();
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    key('Escape');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Questions' })).toBeTruthy();
    cleanup();
    render(<SheetWorkspace />);
    await settle();
    expect(screen.getByRole('navigation', { name: 'Questions' })).toBeTruthy();
    key('Escape');
    await settle();
    expect(screen.queryByRole('navigation', { name: 'Questions' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Question timer' })).toBeTruthy();
    cleanup();
    render(<SheetWorkspace />);
    await settle();
    expect(screen.queryByRole('navigation', { name: 'Questions' })).toBeNull();
  });

  it('leaves zoom and search out of the menu when there is no PDF to use them on', async () => {
    await full();
    const items = () => screen.getAllByRole('menuitem').map((i) => i.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    expect(items()).toEqual(expect.arrayContaining(['Zoom inCtrl +', 'Hint for 1', 'Change PDF']));
    cleanup();
    pdf.viewer = false;
    render(<SheetWorkspace />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    expect(items()).not.toContain('Zoom inCtrl +');
  });

  it('still works on a scan, with nothing drawn', async () => {
    pdf.lines = [];
    await full();
    key('s');
    await settle();
    expect(now()).toBe('2(a)');
    expect(marks()).toBe('');
  });

  it('says so when every question is done', async () => {
    await full();
    for (const k of 'sssk') {
      key(k);
      await settle();
    }
    fireEvent.click(screen.getByRole('button', { name: 'See how it went' }));
    await settle();
    expect(screen.getByRole('region', { name: 'Sheet summary' })).toBeTruthy();
  });
});
