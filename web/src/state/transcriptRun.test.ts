import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryTranscriptStore, type TranscriptFetchStatus, type TranscriptRunStep } from '@core';
import { actions, getState, mutate } from './store';
import { _setTranscriptStore, setSaveTranscripts } from './transcripts';
import { _resetTranscriptRun, startTranscriptRun, stopTranscriptRun, toFetch, useTranscriptRun } from './transcriptRun';
import { renderHook } from '@testing-library/react';

const store = memoryTranscriptStore();
const now = () => new Date().toISOString();
const current = () => renderHook(() => useTranscriptRun()).result.current!;

describe('fetching a module’s transcripts', () => {
  let moduleId = '';
  let ids: string[] = [];
  beforeEach(async () => {
    actions.resetToSample();
    _resetTranscriptRun();
    store.data.clear();
    await _setTranscriptStore(store);
    moduleId = getState().modules[0].id;
    mutate((s) => ({ ...s, lectures: s.lectures.map((l) => ({ ...l, echoLessonId: undefined, url: `https://echo360.org.uk/lesson/${l.id}/classroom` })) }));
    ids = toFetch(getState().lectures, new Map(), moduleId).map((l) => l.id);
    setSaveTranscripts(true);
  });
  afterEach(() => vi.useRealTimers());

  /** A service worker that answers from a list; the last answer repeats. */
  const link = (answers: (TranscriptFetchStatus | undefined)[]) => {
    const asked: string[] = [];
    let closed = 0;
    let connects = 0;
    let n = 0;
    return {
      asked,
      get closed() { return closed; },
      get connects() { return connects; },
      connect: () => {
        connects++;
        return {
          step: async (m: TranscriptRunStep) => {
            const status = answers[Math.min(n++, answers.length - 1)];
            const id = /lesson\/([^/]+)/.exec(m.url)![1];
            asked.push(id);
            if (status === 'ok' || status === 'none') await store.put({ lessonId: id, status, cues: status === 'ok' ? [{ start: 0, end: 1, text: 'x' }] : [], fetchedAt: now() });
            return status && { status };
          },
          close: () => void closed++,
        };
      },
    };
  };

  it('skips what is saved or said none this week, goes in order and leaves all other state as it was', async () => {
    expect(ids.length).toBeGreaterThan(5);
    await store.put({ lessonId: ids[0], status: 'ok', cues: [{ start: 0, end: 1, text: 'x' }], fetchedAt: now() });
    await store.put({ lessonId: ids[1], status: 'none', cues: [], fetchedAt: now() });
    await store.put({ lessonId: ids[2], status: 'none', cues: [], fetchedAt: '2020-01-01T00:00:00.000Z' });
    const before = JSON.stringify(getState());
    const stored = localStorage.getItem('lc:state');
    const l = link(['ok', 'none', 'ok']);
    await startTranscriptRun(moduleId, { link: l.connect, pause: 0 });
    expect(l.asked).toEqual(ids.slice(2));
    expect(l.connects).toBe(1);
    expect(l.closed).toBe(1);
    expect(current()).toMatchObject({ running: false, total: ids.length - 2, tried: ids.length - 2, none: 1, failed: 0, rest: [] });
    expect(current().stopped).toBeUndefined();
    expect(JSON.stringify(getState())).toBe(before);
    expect(localStorage.getItem('lc:state')).toBe(stored);
  });

  it('waits about two seconds between lectures', async () => {
    vi.useFakeTimers();
    const l = link(['ok']);
    void startTranscriptRun(moduleId, { link: l.connect });
    await vi.advanceTimersByTimeAsync(10);
    expect(l.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1900);
    expect(l.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(l.asked).toHaveLength(2);
    stopTranscriptRun();
    await vi.advanceTimersByTimeAsync(10);
    expect(current()).toMatchObject({ running: false, stopped: 'user' });
    expect(l.asked).toHaveLength(2);
    expect(l.closed).toBe(1);
  });

  it('stops at once when signed out', async () => {
    const l = link(['ok', 'signed-out']);
    await startTranscriptRun(moduleId, { link: l.connect, pause: 0 });
    expect(l.asked).toHaveLength(2);
    expect(current()).toMatchObject({ stopped: 'signed-out', saved: 1, tried: 1 });
    expect(current().rest).toEqual(ids.slice(1));
  });

  it('stops after three errors in a row and can carry on past them', async () => {
    const l = link(['error', 'ok', 'error', 'error', 'error', 'ok']);
    await startTranscriptRun(moduleId, { link: l.connect, pause: 0 });
    expect(l.asked).toHaveLength(5);
    expect(current()).toMatchObject({ stopped: 'errors', saved: 1, failed: 4 });
    const rest = current().rest;
    await startTranscriptRun(moduleId, { link: l.connect, pause: 0, only: rest });
    expect(l.asked.slice(5)).toEqual(ids.slice(5));
  });

  it('says why when Echo360 only gives them once opened', async () => {
    await startTranscriptRun(moduleId, { link: link(['no-media']).connect, pause: 0 });
    expect(current()).toMatchObject({ stopped: 'no-media', failed: 3 });
  });

  it('opens a lost connection again for the same lecture', async () => {
    const l = link([undefined, 'ok']);
    await startTranscriptRun(moduleId, { link: l.connect, pause: 0 });
    expect(l.asked.slice(0, 2)).toEqual([ids[0], ids[0]]);
    expect(l.connects).toBe(2);
    expect(current().failed).toBe(0);
  });
});
