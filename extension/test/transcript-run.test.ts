// @vitest-environment jsdom
/** "Fetch all transcripts", service worker side, joined to the real Echo360 fetch so every request is seen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryTranscriptStore } from '../../core/src/transcript-store';
import { _setTranscriptStore, serveTranscriptRun, transcriptStep } from '../src/background/transcripts';
import { fetchTranscript } from '../src/echo/transcripts';

vi.mock('../src/background/workspace', () => ({
  openRefreshTab: vi.fn(async (url: string) => (world.opened.push(url), { windowId: 9, tabId: 100 + world.opened.length })),
  closeRefreshTab: vi.fn(async (ref: { tabId: number }) => void world.closed.push(ref.tabId)),
  tidyHelper: vi.fn(async () => undefined),
  openApp: vi.fn(),
  peekRegistry: vi.fn(async () => ({ study: { windowId: 1, tabId: 1 }, tabs: {}, refresh: [] })),
  readPrefs: vi.fn(async () => world.prefs),
  readState: vi.fn(),
}));

const MEDIA = '1f2e3d4c-0000-4000-8000-abcdefabcdef';
const SECTION = '11111111-2222-3333-4444-555555555555';
const url = (id: string) => `https://echo360.org.uk/lesson/${id}/classroom`;

const world = {
  prefs: { transcripts: { save: true } } as { transcripts?: { save: boolean } },
  opened: [] as string[],
  closed: [] as number[],
  requests: [] as string[],
  tabUrl: 'https://echo360.org.uk/section/x/home',
  asked: [] as number[],
};

const res = (body: string, status = 200) => ({ ok: status < 300, status, url: '', text: async () => body }) as Response;
const echo = async (u: string) => {
  world.requests.push(u);
  if (u.endsWith('/classroom')) return res(`"mediaId":"${MEDIA}"`);
  return res(JSON.stringify({ cues: [{ startMs: 0, endMs: 900, content: 'hello' }] }));
};

describe('a module run', () => {
  const store = memoryTranscriptStore();
  beforeEach(() => {
    store.data.clear();
    _setTranscriptStore(store);
    Object.assign(world, { prefs: { transcripts: { save: true } }, opened: [], closed: [], requests: [], asked: [], tabUrl: 'https://echo360.org.uk/section/x/home' });
    vi.stubGlobal('chrome', {
      tabs: {
        get: async () => ({ url: world.tabUrl }),
        sendMessage: async (tabId: number, msg: { lessonId: string }) => {
          world.asked.push(tabId);
          return fetchTranscript(msg.lessonId, { origin: 'https://echo360.org.uk', pageMediaIds: () => [], fetch: echo });
        },
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const port = () => {
    const replies: unknown[] = [];
    let onMessage: (m: unknown) => void = () => {};
    let onDisconnect: () => void = () => {};
    serveTranscriptRun(
      {
        postMessage: (m: unknown) => void replies.push(m),
        onMessage: { addListener: (f: typeof onMessage) => (onMessage = f) },
        onDisconnect: { addListener: (f: typeof onDisconnect) => (onDisconnect = f) },
      } as unknown as chrome.runtime.Port,
      1,
    );
    return { replies, send: (m: unknown) => onMessage(m), close: () => onDisconnect() };
  };

  it('uses one background tab, asks only what a single fetch asks, and closes it with the page', async () => {
    const p = port();
    p.send({ url: url('a'), sectionId: SECTION });
    p.send({ url: url('b'), sectionId: SECTION });
    await vi.waitFor(() => expect(p.replies).toHaveLength(2));
    expect(p.replies).toEqual([{ status: 'ok', cues: 1 }, { status: 'ok', cues: 1 }]);
    expect(world.opened).toEqual([`https://echo360.org.uk/section/${SECTION}/home`]);
    expect(world.asked).toEqual([101, 101]); // never the study window's tab
    const expected = ['a', 'b'].flatMap((id) => [
      `https://echo360.org.uk/lesson/${id}/classroom`,
      `https://echo360.org.uk/api/ui/echoplayer/lessons/${id}/medias/${MEDIA}/transcript`,
    ]);
    expect(world.requests).toEqual(expected);
    expect(world.closed).toEqual([]);
    p.close();
    await vi.waitFor(() => expect(world.closed).toEqual([101]));
  });

  it('asks nothing for what is saved or said "none" this week, and nothing when saving is off', async () => {
    await store.put({ lessonId: 'a', status: 'ok', cues: [{ start: 0, end: 1, text: 'x' }], fetchedAt: '' });
    await store.put({ lessonId: 'b', status: 'none', cues: [], fetchedAt: new Date().toISOString() });
    const held = {};
    expect(await transcriptStep({ url: url('a') }, held, 1)).toMatchObject({ status: 'ok', skipped: true });
    expect(await transcriptStep({ url: url('b') }, held, 1)).toMatchObject({ status: 'none', skipped: true });
    world.prefs = {};
    expect(await transcriptStep({ url: url('c') }, held, 1)).toEqual({ status: 'off' });
    expect(world.opened).toEqual([]);
    expect(world.requests).toEqual([]);
  });

  it('says signed out without asking the page anything', async () => {
    world.tabUrl = 'https://echo360.org.uk/directLogin';
    expect(await transcriptStep({ url: url('a') }, {}, 1)).toEqual({ status: 'signed-out' });
    expect(world.asked).toEqual([]);
  });
});
