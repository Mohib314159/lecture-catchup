import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { memoryTranscriptStore, transcriptKeyOf } from '@core';
import TranscriptView from './TranscriptView';
import { actions, getState, mutate } from '../../state/store';
import { transcriptItems } from './menuItems';
import { useToast } from '../../lib/toast';
import { _setTranscriptStore, setTranscriptTimes } from '../../state/transcripts';

const store = memoryTranscriptStore();

const currentToast = () => renderHook(() => useToast()).result.current;
const read = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.readAsText(b); });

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

  it('lists the definitions, theorems and proofs next to it, and goes to the one pressed', async () => {
    render(<TranscriptView />);
    await waitFor(() => screen.getByText('12:34'));
    expect(screen.queryByRole('navigation', { name: 'In this lecture' })).toBeNull();
    cleanup();

    await store.put({
      lessonId: transcriptKeyOf(getState().lectures[0])!,
      status: 'ok',
      cues: [
        { start: 5, end: 9, text: 'Good morning.' },
        { start: 200, end: 208, text: 'Here is the first definition. A set is open if every point has room around it.' },
        { start: 500, end: 508, text: 'So we have the following theorem. A union of open sets is open.' },
        { start: 800, end: 808, text: "So let's prove this. Take a point in the union." },
      ],
      fetchedAt: '2026-10-02T00:00:00.000Z',
    });
    await _setTranscriptStore(store);
    mutate((st) => ({
      ...st,
      bookmarks: [{ id: 'b1', lectureId: id, sec: 502, createdAt: '2026-10-02T00:00:00.000Z' }],
      confusions: [
        { id: 'c1', target: { kind: 'lecture', id, sec: 900 }, text: 'Why the union?', resolved: false, createdAt: '2026-10-02T00:00:00.000Z' },
        { id: 'c2', target: { kind: 'lecture', id, sec: 10 }, text: 'Clear now', resolved: true, createdAt: '2026-10-02T00:00:00.000Z' },
        { id: 'c3', target: { kind: 'lecture', id: 'another', sec: 10 }, text: 'Elsewhere', resolved: false, createdAt: '2026-10-02T00:00:00.000Z' },
      ],
    }));
    const page = render(<TranscriptView />);
    const list = await waitFor(() => screen.getByRole('navigation', { name: 'In this lecture' }));
    expect(within(list).getAllByRole('listitem').map((x) => x.querySelector('span')!.textContent)).toEqual(['Definition', 'Theorem', 'Your bookmark', 'Proof', 'You were confused']);
    expect(within(list).getByText('Why the union?')).toBeTruthy();
    fireEvent.click(within(list).getAllByText(/following theorem/)[0]);
    await waitFor(() => expect(page.container.querySelector('[class*="bg-accent/10"] [data-p]')?.getAttribute('data-p')).toBe('2'));
    // Searching takes over from the place that was jumped to.
    fireEvent.change(screen.getByLabelText('Find in this transcript'), { target: { value: 'room' } });
    await waitFor(() => screen.getByText('1 of 1'));
    expect(page.container.querySelector('[class*="bg-accent/10"]')).toBeNull();
  });

  it('copies with or without times, and downloads both files', async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    const files: { name: string; blob: Blob }[] = [];
    let last: Blob;
    URL.createObjectURL = (b) => ((last = b as Blob), 'blob:x');
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      files.push({ name: this.download, blob: last });
    });
    mutate((s) => ({ ...s, lectures: s.lectures.map((l, i) => (i === 0 ? { ...l, title: 'Sums: <bounds>?' } : l)) }));
    render(<TranscriptView />);
    await waitFor(() => screen.getByText('12:34'));
    const copy = screen.getByRole('button', { name: 'Copy' });
    fireEvent.click(copy);
    await waitFor(() => expect(copied).toEqual(['First we bound the sum.\n\nThen the quuxoid bound follows.']));
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(copy);
    await waitFor(() => expect(copied[1]).toBe('[0:05] First we bound the sum.\n[12:34] Then the quuxoid bound follows.'));
    for (const item of ['Text file (.txt)', 'Markdown (.md)']) {
      fireEvent.click(screen.getByRole('button', { name: 'Download' }));
      fireEvent.click(screen.getByRole('menuitem', { name: item }));
    }
    expect(files.map((f) => f.name)).toEqual(['Sums bounds - transcript.txt', 'Sums bounds - transcript.md']);
    expect(await read(files[0].blob)).toContain('[12:34] Then the quuxoid');
    expect(await read(files[1].blob)).toContain('**12:34** Then the quuxoid');
    click.mockRestore();
    setTranscriptTimes(false);
  });

  it('copies a selected passage, timed by where it starts', async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    setTranscriptTimes(true);
    const { container } = render(<TranscriptView />);
    await waitFor(() => screen.getByText('12:34'));
    const [a, b] = [...container.querySelectorAll('[data-p]')].map((p) => p.firstChild!);
    window.getSelection()!.setBaseAndExtent(a, 6, b, 8);
    fireEvent(document, new Event('selectionchange'));
    const bar = await waitFor(() => screen.getByRole('toolbar', { name: 'Selected text' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(copied).toEqual(['[0:05] we bound the sum.\n[12:34] Then the']));
    setTranscriptTimes(false);
  });

  it('is in the lecture menu, and copying with nothing saved offers the page', async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    mutate((s) => ({ ...s, lectures: s.lectures.map((l, i) => (i === 0 ? { ...l, url: 'https://echo360.org.uk/lesson/G_one/classroom' } : l)) }));
    const items = transcriptItems(getState().lectures[0]);
    expect(items.map((x) => x.label)).toEqual(['View transcript', 'Copy full transcript']);
    items[1].onSelect();
    await waitFor(() => expect(copied).toEqual(['First we bound the sum.\n\nThen the quuxoid bound follows.']));
    store.data.clear();
    await _setTranscriptStore(store);
    items[1].onSelect();
    await waitFor(() => expect(currentToast()?.text).toBe('No transcript saved yet'));
    location.hash = '';
    currentToast()!.action!.run();
    expect(location.hash).toBe(`#/transcript/${encodeURIComponent(id)}`);
    expect(transcriptItems({ id: 'x' })).toEqual([]);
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
