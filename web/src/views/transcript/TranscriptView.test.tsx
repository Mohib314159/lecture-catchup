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
