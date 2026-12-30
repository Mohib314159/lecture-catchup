import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { memoryTranscriptStore, type TranscriptRecord } from '@core';
import { actions, getState, mutate } from '../../state/store';
import { _setTranscriptStore } from '../../state/transcripts';
import * as run from '../../state/transcriptRun';
import * as backup from '../../state/backup';
import ModuleTranscripts from './ModuleTranscripts';
import { transcriptZip } from './moduleZip';
import { readZipHeader } from '@core/backup';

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

  it('downloads every saved transcript of the module in one ZIP', async () => {
    actions.resetToSample();
    mutate((s) => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, echoLessonId: undefined, url: `https://echo360.org.uk/lesson/${l.id}/classroom` })) }));
    const m = getState().modules[0];
    const mine = getState().lectures.filter((l) => l.moduleId === m.id);
    const store = memoryTranscriptStore();
    for (const l of mine.slice(0, 2)) await store.put({ lessonId: l.id, status: 'ok', cues: [{ start: 65, end: 70, text: 'A set is compact.' }], fetchedAt: '' });
    await _setTranscriptStore(store);
    const save = vi.spyOn(backup, 'saveBlob').mockImplementation(() => undefined);
    render(<ModuleTranscripts module={m} />);
    await waitFor(() => screen.getByText(`2 of ${mine.length} transcripts`));
    fireEvent.click(screen.getByRole('button', { name: /Download/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'ZIP of text files (.txt)' }));
    expect(save).toHaveBeenCalledWith(`${m.name} - transcripts.zip`, expect.any(Uint8Array), 'application/zip');
  });
});

describe('the ZIP', () => {
  const m = { id: 'm1', name: 'Analysis: 2', code: 'MA1', color: '#fff', priority: 2, playbackSpeed: 1.5, overhead: 0.2 } as never;
  const lec = (n: number, over = {}) => ({ id: `l${n}`, moduleId: 'm1', index: n, title: `Compact sets ${n}`, durationMin: 50, watchedFraction: 0, done: false, source: 'manual', url: `https://echo360.org.uk/lesson/k${n}/classroom`, ...over }) as never;
  const rec = (id: string, status: 'ok' | 'none' = 'ok'): [string, TranscriptRecord] => [id, { lessonId: id, status, cues: status === 'ok' ? [{ start: 65, end: 70, text: `Said in ${id}.` }] : [], fetchedAt: '' }];
  const read = (b: Uint8Array) => {
    const out: Record<string, string> = {};
    for (let at = 0, h; (h = readZipHeader(b.subarray(at))); at += h.length + h.size) out[h.name] = new TextDecoder().decode(b.subarray(at + h.length, at + h.length + h.size));
    return out;
  };

  it('has one numbered file per lecture, in order, with a gap where one is missing', () => {
    const zip = transcriptZip(m, [lec(3), lec(1), lec(2), lec(4, { moduleId: 'other' })], new Map([rec('k3'), rec('k1'), rec('k2', 'none'), rec('k4')]), 'txt', false)!;
    expect(zip).toMatchObject({ name: 'Analysis 2 - transcripts.zip', count: 2 });
    const files = read(zip.data);
    expect(Object.keys(files)).toEqual(['01 Compact sets 1 - transcript.txt', '03 Compact sets 3 - transcript.txt']);
    expect(files['03 Compact sets 3 - transcript.txt']).toBe('Compact sets 3\nAnalysis: 2\n\nSaid in k3.\n');
  });

  it('keeps the times when they are on, puts a recording listed twice in once, and is nothing when nothing is saved', () => {
    const files = read(transcriptZip(m, [lec(1), lec(2, { url: 'https://echo360.org.uk/lesson/k1/classroom' })], new Map([rec('k1')]), 'md', true)!.data);
    expect(Object.keys(files)).toEqual(['01 Compact sets 1 - transcript.md']);
    expect(Object.values(files)[0]).toContain('**1:05** Said in k1.');
    expect(transcriptZip(m, [lec(1)], new Map([rec('k1', 'none')]), 'txt', true)).toBeNull();
  });
});
