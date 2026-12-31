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
  vi.stubGlobal('chrome', {
    runtime: { id: 'me', getURL: (p: string) => EXT + p, getManifest: () => ({ version: '1', update_url: 'x' }), sendMessage: async () => undefined, onMessage: event('message'), onConnect: event('connect'), onInstalled: event('installed'), onStartup: event('startup') },
    storage: { session: area(() => session), local: area(() => local), onChanged: event('changed') },
    commands: { onCommand: event('command') },
    windows: {
      getAll: async () => [...new Set(tabs.map((t) => t.windowId))].map((id) => ({ id, type: id === 5 ? 'normal' : 'popup', state: 'normal', tabs: tabs.filter((t) => t.windowId === id) })),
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
      update: async (id: number, o: { url?: string }) => void (o.url && Object.assign(tabs.find((x) => x.id === id)!, { url: o.url })),
      query: async () => [],
      sendMessage: async () => ({ ok: true }),
      onRemoved: event('tabRemoved'), onReplaced: event('tabReplaced'), onUpdated: event('tabUpdated'),
    },
  });
  await wake();
});
afterEach(() => vi.unstubAllGlobals());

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
