/** Reading Echo360 in the background: it always ends, and one that was cut off carries on. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../core/src/types';

const SID = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const urlOf = (n: number) => `https://echo360.org.uk/section/${SID(n)}/home`;
const never = new Promise<never>(() => undefined);

type Box = Record<string, any>;
let local: Box;
let session: Box;
let tabs: Map<number, { id: number; windowId: number; url: string; status: string }>;
let opened: string[];
let appOpen = true;
/** What happens to a page once it is opened. */
let page: (n: number, tabId: number) => void;
let hangCreate: (url: string) => boolean;
/** Does Echo360 answer this computer? */
let up: boolean;
let sites: typeof import('../src/background/sites');

const echo = () => local[STORAGE_KEYS.syncStatus]?.echo;
const stuck = () => (local[STORAGE_KEYS.syncStatus] = { moodle: { state: 'ok' }, echo: { state: 'syncing', at: '2026-12-28T10:00:00.000Z', attempts: 0, progress: { done: 0, total: 3 } } });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
  vi.resetModules();
  local = { [STORAGE_KEYS.moodle]: { courses: [1, 2, 3].map((n) => ({ id: n, name: `Course ${n}`, echoLinks: [urlOf(n)] })) } };
  session = {};
  tabs = new Map();
  opened = [];
  appOpen = true;
  hangCreate = () => false;
  up = true;
  vi.stubGlobal('fetch', vi.fn(async () => (up ? new Response() : Promise.reject(new TypeError('Failed to fetch')))));
  page = (n, id) => void setTimeout(() => sites.onSectionSeen(id, SID(n)), 2000);
  let nextId = 10;
  const area = (box: Box) => ({
    get: async (k: string | string[]) => structuredClone(Object.fromEntries([k].flat().map((x) => [x, box[x]]))),
    set: async (v: Box) => void Object.assign(box, structuredClone(v)),
  });
  vi.stubGlobal('chrome', {
    runtime: { id: 'me', getURL: (p: string) => `chrome-extension://me/${p}` },
    storage: { local: area(local), session: area(session) },
    windows: {
      getAll: async () => [{ id: 1, type: 'normal', tabs: [...tabs.values()] }],
      get: async () => ({ id: 1, state: 'minimized' }),
      create: async () => ({ id: 1, state: 'minimized', tabs: [{ id: 5 }] }),
      update: async () => ({}),
      remove: async () => undefined,
    },
    tabs: {
      create: async ({ url }: { url: string }) => {
        if (hangCreate(url)) return never;
        const t = { id: nextId++, windowId: 1, url, status: 'loading' };
        tabs.set(t.id, t);
        opened.push(url);
        page(Number(/section\/0000000(\d)/.exec(url)?.[1]), t.id);
        return t;
      },
      get: async (id: number) => tabs.get(id) ?? Promise.reject(new Error('gone')),
      remove: async (id: number) => void tabs.delete(id),
      query: async (q: { url?: string }) => (q.url?.startsWith('chrome-extension://me/app/index.html') ? (appOpen ? [{ id: 99 }] : []) : []),
    },
  });
  sites = await import('../src/background/sites');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a read that was cut off', () => {
  it('carries on, and finishes', async () => {
    stuck();
    const p = sites.resumeCutOff();
    await vi.advanceTimersByTimeAsync(100);
    await expect(p).resolves.toBe(true);
    expect(echo()).toMatchObject({ state: 'syncing', progress: { done: 0, total: 3 } });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(echo()).toMatchObject({ state: 'ok' });
    expect(echo().progress).toBeUndefined();
    expect([...new Set(opened)].sort()).toEqual([1, 2, 3].map(urlOf));
    expect(local[STORAGE_KEYS.syncStatus].moodle).toEqual({ state: 'ok' });
  });

  it('does not read again what it had already read', async () => {
    page = (n, id) => void (n < 3 && setTimeout(() => sites.onSectionSeen(id, SID(n)), 2000));
    void sites.echoRefresh(undefined, true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(echo().progress).toEqual({ done: 2, total: 3 });
    // The browser stops the worker, and a new one starts.
    const now = Date.now();
    vi.clearAllTimers(); // also puts the clock back
    vi.setSystemTime(now);
    tabs.clear();
    opened = [];
    vi.resetModules();
    sites = await import('../src/background/sites');
    page = (n, id) => void setTimeout(() => sites.onSectionSeen(id, SID(n)), 2000);
    const p = sites.resumeCutOff();
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(p).resolves.toBe(true);
    expect(opened).toEqual([urlOf(3)]);
    expect(echo().state).toBe('ok');
  });

  it('is only cleared while Catch-up is closed, so no pages open by themselves', async () => {
    stuck();
    appOpen = false;
    const p = sites.resumeCutOff();
    await vi.advanceTimersByTimeAsync(100);
    await expect(p).resolves.toBe(false);
    expect(echo().state).toBe('idle');
    expect(opened).toEqual([]);
  });

  it('is not started over and over when it keeps being cut off', async () => {
    stuck();
    local['lc:workspaceMeta'] = { resumedAt: Date.now() - 60_000 };
    const p = sites.resumeCutOff();
    await vi.advanceTimersByTimeAsync(100);
    await expect(p).resolves.toBe(false);
    expect(echo().state).toBe('idle');
    expect(opened).toEqual([]);
  });

  it('one that is still going is left alone', async () => {
    void sites.echoRefresh(undefined, true);
    await vi.advanceTimersByTimeAsync(1500);
    const before = echo();
    expect(before.state).toBe('syncing');
    const p = sites.resumeCutOff();
    await vi.advanceTimersByTimeAsync(10);
    await expect(p).resolves.toBe(false);
    expect(echo()).toEqual(before);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(echo().state).toBe('ok');
    expect(opened).toHaveLength(3);
  });

  it('nothing happens when the last one ended properly', async () => {
    local[STORAGE_KEYS.syncStatus] = { echo: { state: 'signed-out', attempts: 0 } };
    await expect(sites.resumeCutOff()).resolves.toBe(false);
    expect(echo()).toEqual({ state: 'signed-out', attempts: 0 });
  });
});

describe('a page that does not load', () => {
  it('that the browser never even opens does not stop the others', async () => {
    hangCreate = (u) => u === urlOf(1);
    void sites.echoRefresh(undefined, true);
    await vi.advanceTimersByTimeAsync(sites.PAGE_LIMIT_MS + 30_000);
    expect(echo().state).toBe('ok');
    expect(echo().message).toMatch(/Updated 2 of 3 Echo360 courses\. 1 did not load/);
  });

  it('gets longer while it is still loading', async () => {
    page = (n, id) => void setTimeout(() => sites.onSectionSeen(id, SID(n)), 45_000);
    void sites.echoRefresh([urlOf(1)], true);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(echo().state).toBe('ok');
    expect(opened).toHaveLength(1);
  });

  it('is tried twice when it loads with nothing in it, then given up on', async () => {
    page = (_, id) => void (tabs.get(id)!.status = 'complete');
    void sites.echoRefresh([urlOf(1)], true);
    await vi.advanceTimersByTimeAsync(2 * sites.SECTION_TIMEOUT_MS + 10_000);
    expect(opened).toHaveLength(2);
    expect(echo().state).toBe('error');
    expect(tabs.size).toBe(0);
  });
});

describe('Echo360 cannot be reached at all', () => {
  const broken = () => {
    up = false;
    page = (_, id) => void (tabs.get(id)!.status = 'complete'); // the browser's own error page
  };

  it('is noticed within seconds, said plainly, and no more pages are opened', async () => {
    broken();
    void sites.echoRefresh(undefined, true);
    await vi.advanceTimersByTimeAsync(sites.NOTHING_YET_MS + 4000);
    expect(echo()).toMatchObject({ state: 'error', unreachable: true });
    expect(echo().message).toMatch(/^Echo360 can't be reached from this computer right now/);
    expect(opened.length).toBeLessThanOrEqual(2);
    expect(tabs.size).toBe(0);
  });

  it('trying again opens nothing until it answers, then reads everything', async () => {
    broken();
    void sites.echoRefresh(undefined, true);
    await vi.advanceTimersByTimeAsync(20_000);
    const first = echo();
    opened = [];
    let p = sites.echoRefresh(undefined);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(p).resolves.toEqual({ ok: false, reason: 'unreachable' });
    expect(opened).toEqual([]);
    expect(echo().nextRetryAt - Date.parse(echo().at)).toBeGreaterThan(first.nextRetryAt - Date.parse(first.at)); // less and less often
    up = true;
    page = (n, id) => void setTimeout(() => sites.onSectionSeen(id, SID(n)), 2000);
    p = sites.echoRefresh(undefined);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(p).resolves.toMatchObject({ ok: true, total: 3 });
    expect(echo().state).toBe('ok');
    expect(echo().unreachable).toBeUndefined();
    expect([...new Set(opened)].sort()).toEqual([1, 2, 3].map(urlOf));
  });

  it('is not what it says when only one course page is empty', async () => {
    page = (n, id) => void (n === 1 ? (tabs.get(id)!.status = 'complete') : setTimeout(() => sites.onSectionSeen(id, SID(n)), 2000));
    void sites.echoRefresh(undefined, true);
    await vi.advanceTimersByTimeAsync(2 * sites.SECTION_TIMEOUT_MS + 10_000);
    expect(echo().state).toBe('ok');
    expect(echo().unreachable).toBeUndefined();
  });
});
