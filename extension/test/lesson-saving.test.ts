// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://echo360.org.uk/lesson/A/classroom"}
/** What a lecture page saves when the moment is a bad one: closing at once, a restart of Catch-up, two pages, a player that starts again. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackedWatchRecord } from '../src/echo/watch-tracker';

type Watch = Record<string, TrackedWatchRecord>;
type Change = Record<string, { oldValue?: unknown; newValue?: unknown }>;

let store: Record<string, unknown>;
let listeners: ((c: Change, area: string) => void)[];
/** Set to hold every read until it is called. */
let holdReads: Promise<void> | undefined;
let sets: number;
const undo: (() => void)[] = [];

const watch = () => (store['lc:watch'] ?? {}) as Watch;
const save = (o: Record<string, unknown>) => {
  sets++;
  const changes = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { oldValue: store[k], newValue: v }]));
  Object.assign(store, structuredClone(o));
  for (const l of [...listeners]) l(changes, 'local');
};

const other = (id: string, sec = 1200, at = '2026-12-01T10:00:00.000Z'): TrackedWatchRecord => ({
  lessonId: id, url: `https://echo360.org.uk/lesson/${id}/classroom`, coveredSec: sec, maxPositionSec: sec, activeSec: sec, intervals: [[0, sec]], lastSpeed: 1,
  completed: false, activeByDate: { '2026-12-01': sec }, firstSeenAt: at, updatedAt: at, sessions: {}, archivedByDate: { '2026-12-01': sec }, durationSec: 3000, positionSec: sec,
});

function player(at = 0) {
  const v = document.createElement('video');
  const st = { currentSrc: 'blob:a', currentTime: at, duration: 3000, paused: false, ended: false, playbackRate: 1, readyState: 4 };
  for (const k of Object.keys(st) as (keyof typeof st)[]) Object.defineProperty(v, k, { get: () => st[k], set: (x) => ((st as Record<string, unknown>)[k] = x), configurable: true });
  return { v, st };
}

/** Open the page's script, as the browser does on every load. */
async function open() {
  delete window.__lcLessonTracker;
  vi.resetModules();
  await import('../src/echo/lesson-content');
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function play(st: { currentTime: number }, sec: number) {
  for (let i = 0; i < sec; i++) {
    st.currentTime += 1;
    await pass(1000);
  }
}
/** The page and everything it had running are gone. */
function gone() {
  vi.clearAllTimers();
  undo.splice(0).forEach((f) => f());
  listeners = [];
  document.body.innerHTML = '';
  document.querySelectorAll('[data-lc-overlay]').forEach((n) => n.remove());
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 18, 14, 0, 0) });
  vi.stubGlobal('Node', window.Node);
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('lc-overlay-met', 'true');
  store = { 'lc:watch': { X: other('X'), Y: other('Y') } };
  listeners = [];
  holdReads = undefined;
  sets = 0;
  for (const t of [window, document]) {
    const add = t.addEventListener.bind(t);
    vi.spyOn(t, 'addEventListener').mockImplementation(((type: string, fn: EventListener, o?: boolean) => {
      add(type, fn, o);
      undo.push(() => t.removeEventListener(type, fn, o));
    }) as never);
  }
  vi.stubGlobal('chrome', {
    runtime: { id: 'x', sendMessage: (_m: unknown, cb?: (r: unknown) => void) => cb?.(undefined), onMessage: { addListener() {}, removeListener() {} } },
    storage: {
      local: {
        get: async (k: string | string[]) => {
          const got = structuredClone(Object.fromEntries([k].flat().map((x) => [x, store[x]])));
          await holdReads;
          return got;
        },
        set: async (o: Record<string, unknown>) => save(o),
      },
      onChanged: { addListener: (f: (typeof listeners)[number]) => void listeners.push(f), removeListener() {} },
    },
  });
});
afterEach(() => {
  gone();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a lecture page that closes before it has read what is saved', () => {
  it('leaves every other lecture alone, and the next page adds what it saw', async () => {
    holdReads = new Promise(() => undefined);
    const { v, st } = player(600);
    document.body.appendChild(v);
    await open();
    await play(st, 3);
    window.dispatchEvent(new Event('pagehide'));
    expect(Object.keys(watch()).sort()).toEqual(['X', 'Y']);
    gone();

    holdReads = undefined;
    await open();
    await pass(100);
    expect(Object.keys(watch()).sort()).toEqual(['A', 'X', 'Y']);
    expect(watch().A.intervals).toEqual([[600, 603]].map(([a, b]) => [expect.closeTo(a, 0), expect.closeTo(b, 0)]));
    expect(watch().X.intervals).toEqual([[0, 1200]]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith('lc-kept:'))).toEqual([]);
  });
});

describe('Catch-up restarted (an update) while a lecture is open', () => {
  it('goes on counting, and the next page puts it with the rest, once', async () => {
    const { v, st } = player(600);
    document.body.appendChild(v);
    await open();
    await play(st, 30);
    const before = watch().A;
    delete (chrome.runtime as { id?: string }).id;
    (chrome as unknown as { storage: unknown }).storage = undefined;
    await play(st, 30);
    const line = document.querySelector('[data-lc-overlay]')?.shadowRoot?.querySelector('[data-banner]');
    expect(line?.textContent).toMatch(/Catch-up was updated.*still counted.*Reload this page/);
    expect(line?.closest('.line')?.hasAttribute('hidden')).toBe(true); // waits inside the dot, over nothing
    window.dispatchEvent(new Event('pagehide'));
    expect(watch().A).toEqual(before);
    gone();

    // The next day, on a page with the new copy.
    const kept = Object.keys(localStorage).filter((k) => k.startsWith('lc-kept:')).map((k) => [k, localStorage.getItem(k)!]);
    expect(kept).toHaveLength(1);
    await pass(20 * 3600_000);
    (chrome as unknown as { runtime: unknown }).runtime = { id: 'x', sendMessage: (_m: unknown, cb?: (r: unknown) => void) => cb?.(undefined), onMessage: { addListener() {}, removeListener() {} } };
    (chrome as unknown as { storage: unknown }).storage = {
      local: { get: async (k: string | string[]) => structuredClone(Object.fromEntries([k].flat().map((x) => [x, store[x]]))), set: async (o: Record<string, unknown>) => save(o) },
      onChanged: { addListener() {}, removeListener() {} },
    };
    for (let i = 0; i < 2; i++) {
      for (const [k, raw] of kept) localStorage.setItem(k, raw); // as if two pages did this at once
      await open();
      await pass(100);
      gone();
    }
    expect(watch().A.maxPositionSec).toBeCloseTo(660, 0);
    expect(watch().A.positionSec).toBeCloseTo(660, 0);
    expect(watch().A.activeSec).toBeGreaterThan(57);
    expect(watch().A.activeSec).toBeLessThan(62);
  });

  it('ignores what a page could have put there itself', async () => {
    localStorage.setItem('lc-kept:1', '{"lessonId":5}');
    localStorage.setItem('lc-kept:2', 'nonsense');
    localStorage.setItem('lc-kept:3', '{"lessonId":"Z"}');
    await open();
    await pass(100);
    expect(Object.keys(watch()).sort()).toEqual(['X', 'Y']);
  });
});

describe('two lecture pages saving at the same moment', () => {
  it('puts back what its own save covered up', async () => {
    const { v, st } = player(600);
    document.body.appendChild(v);
    await open();
    await play(st, 9);
    // This page reads the list, the other one closes and saves, and then this one writes.
    let go!: () => void;
    holdReads = new Promise<void>((r) => (go = r));
    await play(st, 2);
    const late = { ...other('X', 2700, new Date().toISOString()), events: [{ id: 'e', type: 'complete' as const, source: 'overlay' as const, at: new Date().toISOString() }] };
    save({ 'lc:watch': { ...watch(), X: late } });
    go();
    holdReads = undefined;
    await pass(50);
    expect(watch().A).toBeDefined();
    expect(watch().X.maxPositionSec).toBe(2700);
    expect(watch().X.events).toHaveLength(1);
  });

  it('leaves alone what the app took away or put back on purpose', async () => {
    const { v, st } = player(600);
    document.body.appendChild(v);
    await open();
    await play(st, 12);
    save({ 'lc:watch': { X: other('X', 60, '2026-11-01T10:00:00.000Z') } });
    await play(st, 25);
    expect(Object.keys(watch()).sort()).toEqual(['A', 'X']);
    expect(watch().X.maxPositionSec).toBe(60);
  });
});

describe('a player that starts its video again at 0 by itself', () => {
  const at = () => watch().A.positionSec;

  it('goes back to where it was when it puts another video in its place', async () => {
    const { v, st } = player(1500);
    document.body.appendChild(v);
    await open();
    await play(st, 12);
    const next = player(0);
    next.st.paused = true;
    v.replaceWith(next.v);
    await pass(3000);
    expect(next.st.currentTime).toBeCloseTo(1512, 0);
    await pass(12_000);
    expect(at()).toBeCloseTo(1512, 0);
  });

  it('keeps the place while the same video has not loaded yet, whatever happens next', async () => {
    const { v, st } = player(1500);
    document.body.appendChild(v);
    await open();
    await play(st, 12);
    st.duration = NaN;
    st.currentTime = 0;
    v.dispatchEvent(new Event('emptied'));
    await pass(20_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(at()).toBeCloseTo(1512, 0);
  });

  it('is left alone when it already knows where it was, or when the student goes to the start', async () => {
    const { v, st } = player(1500);
    document.body.appendChild(v);
    await open();
    await play(st, 12);
    v.dispatchEvent(new Event('emptied'));
    st.currentTime = 1490; // the player's own idea of it
    await pass(1000);
    expect(st.currentTime).toBe(1490);
    st.currentTime = 0;
    await play(st, 12);
    expect(st.currentTime).toBe(12);
    expect(at()).toBeLessThan(13);
  });

  it('does not move another recording', async () => {
    const { v, st } = player(1500);
    document.body.appendChild(v);
    await open();
    await play(st, 12);
    const next = player(0);
    next.st.duration = 700;
    v.replaceWith(next.v);
    await pass(3000);
    expect(next.st.currentTime).toBe(0);
  });
});

describe('a paused lecture that is left open', () => {
  it('does not save the same thing every ten seconds', async () => {
    const { v, st } = player(600);
    document.body.appendChild(v);
    await open();
    await play(st, 12);
    st.paused = true;
    await pass(6 * 60_000); // up to five minutes of a pause count as studying
    const from = sets;
    await pass(10 * 60_000);
    expect(sets - from).toBeGreaterThanOrEqual(4);
    expect(sets - from).toBeLessThanOrEqual(6);
  });
});
