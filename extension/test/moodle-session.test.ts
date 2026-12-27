import { describe, expect, it, beforeEach, vi } from 'vitest';
import { checkFetchRequest, handleMoodleFetch, MAX_BODY_BYTES, CHUNK_BYTES, type ProxyPort } from '../src/moodle/proxy';
import { moodleSessionCore, moodleSession, __resetSessionForTests, type SessionDeps } from '../src/background/moodle-session';
import { courseOfLinks, gatherRefreshTargets, undiscoveredLinks } from '../src/background/sections';
import { MSG_MOODLE_FETCH, MOODLE_BYTES_PORT_PREFIX, type MoodleBytesChunk } from '../../core/src/messages';
import { routeAccepts } from '../src/background/router';

const ORIGIN = 'https://moodle.warwick.ac.uk';
const req = (o: Record<string, unknown> = {}) => ({ type: MSG_MOODLE_FETCH, id: 'r1', url: `${ORIGIN}/my/`, method: 'GET', as: 'text', ...o }) as never;

describe('content-script fetch validation', () => {
  it('accepts a same-origin https GET and POST', () => {
    expect(checkFetchRequest(req(), ORIGIN).ok).toBe(true);
    expect(checkFetchRequest(req({ method: 'POST', body: '[]', headers: { 'Content-Type': 'application/json', Cookie: 'x', 'X-Evil': '1' } }), ORIGIN)).toMatchObject({ ok: true, init: { headers: { 'Content-Type': 'application/json' } } });
  });
  it('refuses other origins, http, credentials, odd methods, big bodies, bad ids', () => {
    for (const url of ['https://evil.example/my/', 'http://moodle.warwick.ac.uk/my/', 'https://moodle.warwick.ac.uk.evil.com/', 'https://u:p@moodle.warwick.ac.uk/', 'javascript:alert(1)', 'nope']) {
      expect(checkFetchRequest(req({ url }), ORIGIN).ok, url).toBe(false);
    }
    expect(checkFetchRequest(req({ method: 'DELETE' }), ORIGIN).ok).toBe(false);
    expect(checkFetchRequest(req({ method: 'POST', body: 'x'.repeat(MAX_BODY_BYTES + 1) }), ORIGIN).ok).toBe(false);
    expect(checkFetchRequest(req({ method: 'GET', body: 'x' }), ORIGIN).ok).toBe(false);
    expect(checkFetchRequest(req({ id: '../x' }), ORIGIN).ok).toBe(false);
    expect(checkFetchRequest(req({ as: 'blob' }), ORIGIN).ok).toBe(false);
  });
  it('text reply carries the final url; bytes stream in 512 KB chunks and respect maxBytes', async () => {
    const body = new Uint8Array(CHUNK_BYTES * 2 + 10).map((_, i) => i % 251);
    const res = () => Object.defineProperty(new Response(body, { headers: { 'content-type': 'application/x-forcedownload' } }), 'url', { value: `${ORIGIN}/pluginfile.php/1/x.pdf` });
    const chunks: MoodleBytesChunk[] = [];
    let name = '';
    const port: ProxyPort = { postMessage: (m) => chunks.push(m), disconnect: () => undefined };
    const deps = { origin: ORIGIN, fetchFn: (async () => res()) as unknown as typeof fetch, connect: (n: string) => ((name = n), port) };
    const r = await handleMoodleFetch(req({ as: 'bytes' }), deps);
    expect(r).toMatchObject({ ok: true, size: body.length, url: `${ORIGIN}/pluginfile.php/1/x.pdf` });
    expect(name).toBe(MOODLE_BYTES_PORT_PREFIX + 'r1');
    expect(chunks.map((c) => c.seq)).toEqual([0, 1, 2]);
    expect(chunks.at(-1)!.last).toBe(true);
    expect((await handleMoodleFetch(req({ as: 'bytes', maxBytes: 100 }), deps)).error).toBe('too-large');
    const t = await handleMoodleFetch(req(), { ...deps, fetchFn: (async () => Object.defineProperty(new Response('hi'), 'url', { value: 'https://websignon.warwick.ac.uk/x' })) as unknown as typeof fetch });
    expect(t).toMatchObject({ ok: true, text: 'hi', url: 'https://websignon.warwick.ac.uk/x' });
  });
});

function deps(tabs: ({ url: string; status: string } | undefined)[], pingOk = true): SessionDeps & { shown: number } {
  let i = 0;
  let t = 0;
  const d = {
    shown: 0,
    open: async () => ({ tabId: 5, windowId: 9, hidden: true }),
    getTab: async () => tabs[Math.min(i++, tabs.length - 1)],
    ping: async () => pingOk,
    show: async () => void d.shown++,
    hide: async () => undefined,
    sleep: async (ms: number) => void (t += ms),
    now: () => t,
    online: () => true,
  };
  return d;
}
const on = (url: string) => ({ url, status: 'complete' });

describe('moodle session warm-up', () => {
  it('signed-in after bouncing through the sign-on host', async () => {
    const d = deps([on('https://websignon.warwick.ac.uk/origin/hs'), on('https://websignon.warwick.ac.uk/origin/hs'), on(`${ORIGIN}/my/`)]);
    expect(await moodleSessionCore(false, d)).toEqual({ ok: true, state: 'signed-in', tabId: 5 });
  });
  it('signed-out only after >8 s on a login page; interactive shows the tab then waits', async () => {
    const login = on('https://websignon.warwick.ac.uk/origin/hs');
    expect(await moodleSessionCore(false, deps([login]))).toMatchObject({ ok: false, state: 'signed-out' });
    const seq = Array.from({ length: 30 }, () => login);
    const d = deps([...seq, on(`${ORIGIN}/my/`)]);
    expect(await moodleSessionCore(true, d)).toMatchObject({ ok: true, state: 'signed-in' });
    expect(d.shown).toBe(1);
  });
  it('a Moodle page whose content script does not answer is not signed-in', async () => {
    const r = await moodleSessionCore(false, deps([on(`${ORIGIN}/my/`)], false));
    expect(r.state).not.toBe('signed-in');
  });
  it('concurrent callers share one warm-up', async () => {
    __resetSessionForTests();
    const d = deps([on(`${ORIGIN}/my/`)]);
    const open = vi.spyOn(d, 'open');
    const [a, b] = await Promise.all([moodleSession(false, d), moodleSession(false, d)]);
    expect(a).toEqual(b);
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('routing and course attribution', () => {
  it('session messages come from extension pages only; section-seen from echo content only', () => {
    expect(routeAccepts('lc/moodle-session', 'extension-page')).toBe(true);
    expect(routeAccepts('lc/moodle-session', 'other-content')).toBe(false);
    expect(routeAccepts('lc/moodle-session', 'echo-content')).toBe(false);
    expect(routeAccepts('lc/section-seen', 'echo-content')).toBe(true);
    expect(routeAccepts('lc/section-seen', 'extension-page')).toBe(false);
  });
  const SID = '11111111-2222-3333-4444-555555555555';
  const moodle = { host: 'm', scrapedAt: '', events: [], courses: [{ id: 3, fullname: '', shortname: '', url: '', items: [], echoLinks: [`${ORIGIN}/mod/lti/view.php?id=9`] }, { id: 4, fullname: '', shortname: '', url: '', items: [], echoLinks: [] }] };
  it('prefers the course link over a direct section whose course is known; tags courseId', () => {
    const t = gatherRefreshTargets({ modules: [{ echoSectionId: SID, archived: false } as never] }, undefined, moodle as never, { [SID]: 3 });
    expect(t).toEqual([{ url: `${ORIGIN}/mod/lti/view.php?id=9`, courseId: 3 }]);
    const unknown = gatherRefreshTargets({ modules: [{ echoSectionId: SID, archived: false } as never] }, undefined, moodle as never, {});
    expect(unknown.map((x) => x.sectionId ?? 'lti')).toEqual(['lti', SID]);
  });
  it('finds courses still to be discovered', () => {
    expect(undiscoveredLinks(moodle, {})).toEqual([`${ORIGIN}/mod/lti/view.php?id=9`]);
    expect(undiscoveredLinks(moodle, { [SID]: 3 })).toEqual([]);
    expect(courseOfLinks(moodle as never).get(`${ORIGIN}/mod/lti/view.php?id=9`)).toBe(3);
  });
});

describe('echoCourseMap recording', () => {
  beforeEach(() => {
    const store: Record<string, unknown> = {};
    (globalThis as { chrome?: unknown }).chrome = {
      storage: { local: { get: async (k: string) => ({ [k]: store[k] }), set: async (o: Record<string, unknown>) => void Object.assign(store, o) }, onChanged: { addListener: () => undefined } },
      tabs: { onUpdated: { addListener: () => undefined } },
    };
    (globalThis as { __store?: unknown }).__store = store;
  });
  it('records section -> course, lower-cased, without losing other entries', async () => {
    const { recordCourseMap } = await import('../src/background/sites');
    await recordCourseMap(SID_UP, 3);
    await recordCourseMap('99999999-2222-3333-4444-555555555555', 4);
    expect((globalThis as unknown as { __store: Record<string, unknown> }).__store['lc:echoCourseMap']).toEqual({ [SID_UP.toLowerCase()]: 3, '99999999-2222-3333-4444-555555555555': 4 });
  });

  it('does not hand out a signed-in tab that no longer answers (the browser put it to sleep)', async () => {
    __resetSessionForTests();
    let opens = 0;
    let awake = true;
    const d: SessionDeps = { ...deps([{ url: 'https://moodle.warwick.ac.uk/my/', status: 'complete' }]), open: async () => (opens++, { tabId: 5, windowId: 9, hidden: true }), ping: async () => awake || opens > 1 };
    expect((await moodleSession(false, d)).state).toBe('signed-in');
    expect((await moodleSession(false, d)).state).toBe('signed-in');
    expect(opens).toBe(1);
    awake = false;
    expect((await moodleSession(false, d)).state).toBe('signed-in');
    expect(opens).toBe(2);
  });
});
const SID_UP = '11111111-2222-3333-4444-5555555555AA';
