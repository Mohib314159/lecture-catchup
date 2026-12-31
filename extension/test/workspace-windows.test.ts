/** Which windows a request ends in, against a small stand-in for the browser: one lecture window and one app window, whatever happens. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NAV_LIMIT_MS } from '../../core/src/limit';

const EXT = 'chrome-extension://me/';
const lesson = (n: number) => `https://echo360.org.uk/lesson/L${n}/classroom`;
const STATE = {
  version: 3,
  modules: [{ id: 'm1', name: 'Social Psychology', code: 'PS111', color: '#8B9CF7', priority: 2, playbackSpeed: 1.5, overhead: 0.2 }],
  lectures: [1, 2, 3].map((n) => ({ id: `l${n}`, moduleId: 'm1', index: n, title: `Lecture ${n}`, durationMin: 50, watchedFraction: 0, done: false, source: 'echo360', echoLessonId: `L${n}`, url: lesson(n) })),
  sheets: [], sessions: [],
  availability: { weekly: [240, 240, 240, 240, 240, 240, 240], overrides: {} },
  settings: { startDate: '2026-12-18', targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
};

interface Tab { id: number; windowId: number; url: string; pendingUrl?: string }
let tabs: Tab[];
let local: Record<string, unknown>;
let session: Record<string, unknown>;
let on: Record<string, ((...a: never[]) => unknown)[]>;
let next: number;
/** Tabs that were closed or sent somewhere, by id. */
let touched: number[];

const NORMAL = [5, 50]; // the student's own window, and the one in the background

const area = (box: () => Record<string, unknown>) => ({
  get: async (k: string | string[]) => structuredClone(Object.fromEntries([k].flat().map((x) => [x, box()[x]]))),
  set: async (v: Record<string, unknown>) => void Object.assign(box(), structuredClone(v)),
});
const event = (name: string) => ({ addListener: (f: (...a: never[]) => unknown) => void (on[name] ??= []).push(f), removeListener() {} });

/** The background part starts (again). */
async function wake() {
  on = {};
  vi.resetModules();
  (await import('../src/background/router')).installWorkspace();
}
const ask = (msg: unknown, url = `${EXT}app/index.html`) =>
  new Promise((r) => on.message[0](msg as never, { id: 'me', url, tab: { id: 5, windowId: 5, url } } as never, r as never));
const at = (part: string) => tabs.filter((t) => (t.url || t.pendingUrl || '').includes(part));

beforeEach(async () => {
  tabs = [{ id: 5, windowId: 5, url: 'https://example.org/' }];
  local = { 'lc:state': STATE };
  session = { 'lc:alive': true };
  next = 100;
  touched = [];
  vi.stubGlobal('chrome', {
    runtime: { id: 'me', getURL: (p: string) => EXT + p, getManifest: () => ({ version: '1', update_url: 'x' }), sendMessage: async () => undefined, onMessage: event('message'), onConnect: event('connect'), onInstalled: event('installed'), onStartup: event('startup') },
    storage: { session: area(() => session), local: area(() => local), onChanged: event('changed') },
    commands: { onCommand: event('command') },
    windows: {
      getAll: async () => [...new Set(tabs.map((t) => t.windowId))].map((id) => ({ id, type: NORMAL.includes(id) ? 'normal' : 'popup', state: 'normal', tabs: tabs.filter((t) => t.windowId === id) })),
      remove: async (id: number) => {
        touched.push(...tabs.filter((t) => t.windowId === id).map((t) => t.id));
        tabs = tabs.filter((t) => t.windowId !== id);
      },
      get: async (id: number) => ({ id, state: 'normal', type: 'popup', tabs: tabs.filter((t) => t.windowId === id) }),
      update: async () => ({}),
      // As in the browser: the address is '' until the page has started to load.
      create: async (o: { url: string }) => {
        const t: Tab = { id: next++, windowId: next++, url: '', pendingUrl: o.url };
        tabs.push(t);
        return { id: t.windowId, tabs: [{ ...t }] };
      },
      onRemoved: event('windowRemoved'),
    },
    tabs: {
      get: async (id: number) => {
        const t = tabs.find((x) => x.id === id);
        if (!t) throw new Error('no tab');
        return { ...t };
      },
      create: async (o: { windowId: number; url: string }) => {
        const t: Tab = { id: next++, windowId: o.windowId, url: o.url };
        tabs.push(t);
        return t;
      },
      remove: async (id: number) => {
        touched.push(id);
        tabs = tabs.filter((t) => t.id !== id);
      },
      update: async (id: number, o: { url?: string }) => {
        if (!o.url) return;
        touched.push(id);
        Object.assign(tabs.find((x) => x.id === id)!, { url: o.url });
      },
      query: async () => [],
      sendMessage: async () => ({ ok: true }),
      onRemoved: event('tabRemoved'), onReplaced: event('tabReplaced'), onUpdated: event('tabUpdated'),
    },
  });
  await wake();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('one window for lectures, one for the app', () => {
  it('pressing twice before the page has loaded opens it once', async () => {
    await Promise.all([ask({ type: 'lc/open-app' }), ask({ type: 'lc/open-app' }), ask({ type: 'lc/open-app', hash: '#/today' })]);
    expect(at('app/index.html')).toHaveLength(1);
  });

  it('is used again after Catch-up was restarted', async () => {
    await ask({ type: 'lc/open-lecture', lectureId: 'l1', url: lesson(1) });
    session = {}; // what a restart does
    await wake();
    await ask({ type: 'lc/open-lecture', lectureId: 'l2', url: lesson(2) });
    expect(at('/lesson/').map((t) => t.url)).toEqual([lesson(2)]);
  });

  it('is used again after the browser put it to rest, also while the background part was asleep', async () => {
    for (const asleep of [false, true]) {
      await ask({ type: 'lc/open-lecture', lectureId: 'l1', url: lesson(1) });
      const t = at('/lesson/')[0];
      const before = t.id;
      t.id = next++;
      if (asleep) await wake();
      on.tabReplaced[0](t.id as never, before as never);
      await ask({ type: 'lc/open-lecture', lectureId: 'l3', url: lesson(3) });
      expect(at('/lesson/').map((x) => x.url)).toEqual([lesson(3)]);
    }
  });

  it('a Next lecture that comes too late is left to the page, which has gone there by itself', async () => {
    const from = lesson(1);
    const press = (at: number) => ask({ type: 'lc/nav', action: 'next-lecture', lessonId: 'L1', at }, from);
    expect(await press(Date.now() - NAV_LIMIT_MS)).toEqual({ ok: false, reason: 'too-late' });
    expect(at('/lesson/')).toHaveLength(0);
    expect(await press(Date.now())).toMatchObject({ ok: true });
    expect(at('/lesson/')).toHaveLength(1);
  });
});

describe('what the disk says about windows of an earlier run', () => {
  const DISK = {
    v: 1, study: { windowId: 60, tabId: 61, lectureId: 'l1' }, helper: { windowId: 50 },
    tabs: { moodle: { windowId: 50, tabId: 51 }, echo: { windowId: 50, tabId: 52 }, original: { windowId: 70, tabId: 71 } },
    refresh: [{ windowId: 50, tabId: 53 }],
  };
  const SECTION = 'https://echo360.org.uk/section/11111111-2222-3333-4444-555555555555/home';
  const OURS: Tab[] = [
    { id: 61, windowId: 60, url: lesson(1) }, { id: 71, windowId: 70, url: 'https://moodle.warwick.ac.uk/mod/page/view.php?id=1' },
    { id: 51, windowId: 50, url: 'https://moodle.warwick.ac.uk/my/' }, { id: 52, windowId: 50, url: 'https://echo360.org.uk/' }, { id: 53, windowId: 50, url: SECTION },
  ];
  /** A new start of the background part with nothing in the session, and then one of everything asked for. */
  async function startAndUse(before: () => unknown = () => undefined) {
    session = {};
    local['lc:workspace'] = structuredClone(DISK);
    await wake();
    before();
    await ask({ type: 'lc/open-lecture', lectureId: 'l2', url: lesson(2) });
    await ask({ type: 'lc/open-managed', purpose: 'original', url: 'https://moodle.warwick.ac.uk/mod/page/view.php?id=2' });
  }

  it('is believed for our own windows after a restart of Catch-up: used again, and what a stopped sync left is closed', async () => {
    tabs.push(...structuredClone(OURS));
    await startAndUse();
    expect(tabs.map((t) => t.id).sort((a, b) => a - b)).toEqual([5, 51, 52, 61, 71]);
    expect(at('/lesson/')).toMatchObject([{ id: 61, url: lesson(2) }]);
  });

  it("never closes or moves the student's own tabs that have the same numbers but another address", async () => {
    const own = OURS.map((t) => ({ ...t, url: `https://example.org/${t.id}` }));
    tabs.push(...structuredClone(own));
    await startAndUse();
    expect(touched).toEqual([]);
    expect(tabs.slice(1, 6)).toEqual(own);
    expect(at('/lesson/')).toHaveLength(1);
    expect(at('view.php?id=2')).toHaveLength(1);
    expect(at('/lesson/')[0].id).toBeGreaterThanOrEqual(100);
  });

  it('leaves a window alone when it holds anything else, even at the right address', async () => {
    const own = [...OURS, { id: 62, windowId: 60, url: 'https://example.org/a' }, { id: 54, windowId: 50, url: 'https://example.org/b' }, { id: 72, windowId: 70, url: 'https://example.org/c' }];
    tabs.push(...structuredClone(own));
    await startAndUse();
    expect(touched).toEqual([]);
    expect(tabs.slice(1, 9)).toEqual(own);
  });

  it('is forgotten when the browser starts, whatever is at those numbers, also when a job was there first', async () => {
    for (const late of [false, true]) {
      tabs = [{ id: 5, windowId: 5, url: 'https://example.org/' }, ...structuredClone(OURS)];
      touched = [];
      // The first job begins when the background part does; the browser says it has started a moment later.
      await startAndUse(() => (late ? setTimeout(() => on.startup.forEach((f) => f()), 200) : on.startup.forEach((f) => f())));
      expect(touched).toEqual([]);
      expect(tabs.slice(1, 6)).toEqual(OURS);
      expect(at(lesson(2))).toHaveLength(1);
      expect(JSON.stringify(local['lc:workspace'])).not.toMatch(/\b(5[0-3]|6[01]|7[01])\b/);
    }
  });

  it('is let go of when the browser says so only after that', async () => {
    tabs.push(...structuredClone(OURS.slice(0, 1)));
    session = {};
    local['lc:workspace'] = { ...DISK, helper: undefined, tabs: {}, refresh: [] };
    await wake();
    await ask({ type: 'lc/open-app' }); // waits its turn behind the first job
    expect(JSON.stringify(session)).toContain('"tabId":61');
    on.startup.forEach((f) => f());
    await ask({ type: 'lc/open-lecture', lectureId: 'l2', url: lesson(2) });
    expect(touched).toEqual([]);
    expect(tabs[1]).toEqual(OURS[0]);
  });
});
