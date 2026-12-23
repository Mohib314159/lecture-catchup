// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MSG_TRANSCRIPT_HAVE, MSG_TRANSCRIPT_SAVE } from '../../core/src/messages';
import { memoryTranscriptStore } from '../../core/src/transcript-store';
import { autoSave, fetchTranscript, mediaIdsInMarkup, mediaIdsInRequests, type FetchDeps } from '../src/echo/transcripts';
import { hasPendingSeek, seekTo } from '../src/echo/seek';
import { _setTranscriptStore, onTranscriptFetch, onTranscriptHave, onTranscriptSave } from '../src/background/transcripts';

const MEDIA = '1f2e3d4c-0000-4000-8000-abcdefabcdef';
const LESSON = 'G_abc_2026-10-06T10:00:00.000_2026-10-06T11:00:00.000';
const URL_ = `https://echo360.org.uk/lesson/${encodeURIComponent(LESSON)}/classroom`;

const res = (body: string, status = 200, url = '') => ({ ok: status < 300, status, url, text: async () => body }) as Response;
const deps = (answers: Record<string, Response>, pageIds: string[] = []): FetchDeps & { fetch: ReturnType<typeof vi.fn> } => ({
  origin: 'https://echo360.org.uk',
  pageMediaIds: () => pageIds,
  fetch: vi.fn(async (u: string) => Object.entries(answers).find(([k]) => u.endsWith(k))?.[1] ?? res('', 404)),
});

describe('media ids', () => {
  it('reads escaped player config and the player’s own requests', () => {
    expect(mediaIdsInMarkup(`<script>x("{\\"mediaId\\":\\"${MEDIA}\\"}")</script>`)).toEqual([MEDIA]);
    const made = `https://echo360.org.uk/api/ui/echoplayer/lessons/${encodeURIComponent(LESSON)}/medias/${MEDIA}/transcript`;
    expect(mediaIdsInRequests([made], LESSON)).toEqual([MEDIA]);
    expect(mediaIdsInRequests([made], 'another')).toEqual([]);
  });
});

describe('fetchTranscript', () => {
  const cues = JSON.stringify({ data: { contentJSON: { cues: [{ startMs: 1000, endMs: 2000, content: 'hello' }] } } });

  it('fetches same-origin with the session, via the media id on the lesson page', async () => {
    const d = deps({ '/classroom': res(`"mediaId":"${MEDIA}"`), '/transcript': res(cues) });
    expect(await fetchTranscript(LESSON, d)).toEqual({ status: 'ok', cues: [{ start: 1, end: 2, text: 'hello' }] });
    for (const [url, init] of d.fetch.mock.calls) {
      expect(url.startsWith('https://echo360.org.uk/')).toBe(true);
      expect(init.credentials).toBe('include');
    }
  });

  it('reports none, no-media, signed out and errors distinctly', async () => {
    expect((await fetchTranscript(LESSON, deps({}, [MEDIA]))).status).toBe('none');
    expect((await fetchTranscript(LESSON, deps({ '/classroom': res('<html></html>') }))).status).toBe('no-media');
    expect((await fetchTranscript(LESSON, deps({ '/transcript': res('', 401) }, [MEDIA]))).status).toBe('signed-out');
    expect((await fetchTranscript(LESSON, deps({ '/transcript': res('<html>') }, [MEDIA]))).status).toBe('error');
  });
});

describe('opt-in gating', () => {
  const run = async (enabled: boolean) => {
    const fetch = vi.fn(async () => ({ status: 'ok' as const, cues: [{ start: 0, end: 1, text: 'x' }] }));
    const sent: string[] = [];
    await autoSave(LESSON, {
      send: async <T>(m: { type: string }) => {
        sent.push(m.type);
        return (m.type === MSG_TRANSCRIPT_HAVE ? { enabled } : { ok: true }) as T;
      },
      fetch,
      wait: async () => {},
      current: () => true,
    });
    return { fetch, sent };
  };

  it('requests nothing from Echo360 when saving is off', async () => {
    const { fetch, sent } = await run(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(sent).toEqual([MSG_TRANSCRIPT_HAVE]);
  });

  it('fetches once and saves when on', async () => {
    const { fetch, sent } = await run(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([MSG_TRANSCRIPT_HAVE, MSG_TRANSCRIPT_SAVE]);
  });
});

describe('service worker store', () => {
  let store = memoryTranscriptStore();
  let prefs: unknown;
  const sender = { url: URL_ } as chrome.runtime.MessageSender;
  const save = (status: 'ok' | 'none') => onTranscriptSave({ lessonId: LESSON, status, cues: [{ start: 1, end: 2, text: 'hi' }] }, sender);

  beforeEach(() => {
    store = memoryTranscriptStore();
    _setTranscriptStore(store);
    prefs = { transcripts: { save: true } };
    vi.stubGlobal('chrome', {
      storage: { local: { get: async () => ({ 'lc:state': { version: 3, modules: [], lectures: [], sheets: [], sessions: [], prefs } }) } },
      tabs: { create: vi.fn(), sendMessage: vi.fn() },
    });
  });
  afterEach(() => {
    _setTranscriptStore(null);
    vi.unstubAllGlobals();
  });

  it('stores only when the setting is on, and only for the sender’s own lesson', async () => {
    prefs = {};
    expect(await save('ok')).toEqual({ ok: false });
    expect(await onTranscriptHave({ lessonId: LESSON }, sender)).toEqual({ enabled: false });
    expect(await onTranscriptFetch({ url: URL_ })).toEqual({ status: 'off' });
    expect(store.data.size).toBe(0);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    prefs = { transcripts: { save: true } };
    expect(await onTranscriptSave({ lessonId: 'other', status: 'ok', cues: [] }, sender)).toEqual({ ok: false });
    expect(await save('ok')).toEqual({ ok: true });
    expect(store.data.get(LESSON)?.cues).toHaveLength(1);
  });

  it('never replaces a saved transcript with "none"', async () => {
    await save('ok');
    await save('none');
    expect(store.data.get(LESSON)?.status).toBe('ok');
    expect(await onTranscriptHave({ lessonId: LESSON }, sender)).toEqual({ enabled: true, have: true });
  });
});

describe('jump to a moment', () => {
  it('seeks once the player is ready, and again if the player restores its own position', () => {
    vi.useFakeTimers();
    const v = document.createElement('video');
    let duration = NaN;
    Object.defineProperty(v, 'duration', { get: () => duration });
    let at = 0;
    Object.defineProperty(v, 'currentTime', { get: () => at, set: (x) => (at = x) });
    document.body.append(v);
    seekTo('L', 120);
    expect(hasPendingSeek('L')).toBe(true);
    duration = 3000;
    vi.advanceTimersByTime(500);
    expect(at).toBe(120);
    at = 900; // the player's own resume
    vi.advanceTimersByTime(2000);
    expect(at).toBe(120);
    v.remove();
    vi.useRealTimers();
  });
});
