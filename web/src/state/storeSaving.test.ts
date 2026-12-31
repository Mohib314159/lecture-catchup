// @vitest-environment jsdom
/** Nothing saved is replaced by an older copy: opening, two windows, replacing everything, and a full disk. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState, SCHEMA_VERSION, STORAGE_KEYS, type AppState } from '@core';

const KEY = STORAGE_KEYS.state;
const mod = (id: string) => ({ id, name: id, colour: '#888' }) as never;
const saved = (id: string, updatedAt: string): AppState => ({ ...emptyState('2026-10-01'), modules: [mod(id)], updatedAt });
const names = (s: AppState | undefined) => s?.modules.map((m) => m.id);

/** chrome.storage shared by every window of the extension; reads can be held back and writes can fail. */
function fakeChrome(init: Record<string, unknown>) {
  const data: Record<string, unknown> = structuredClone(init);
  const listeners: ((c: Record<string, { newValue: unknown }>, area: string) => void)[] = [];
  const o = { data, writes: 0, full: false, brokenReads: 0, hold: Promise.resolve() };
  vi.stubGlobal('chrome', {
    runtime: { id: 'x', getURL: (p: string) => p, sendMessage: async () => undefined, onMessage: { addListener() {}, removeListener() {} } },
    storage: {
      local: {
        async get(keys: string | string[]) {
          await o.hold;
          if (o.brokenReads-- > 0) throw new Error('IO error');
          return structuredClone(Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]])));
        },
        async set(items: Record<string, unknown>) {
          if (o.full) throw new Error('QUOTA_BYTES');
          if (KEY in items) o.writes++;
          Object.assign(data, structuredClone(items));
          for (const [k, v] of Object.entries(items)) listeners.forEach((l) => l({ [k]: { newValue: structuredClone(v) } }, 'local'));
        },
      },
      onChanged: { addListener: (l: never) => listeners.push(l), removeListener() {} },
    },
  });
  vi.stubGlobal('location', { protocol: 'chrome-extension:', origin: 'chrome-extension://x', hash: '', href: 'chrome-extension://x/app/index.html' });
  return o;
}

async function openWindow() {
  vi.resetModules();
  const store = await import('./store');
  return { ...store, safety: await import('./upgradeSafety') };
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

beforeEach(() => localStorage.clear());
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('opening the app in the extension', () => {
  it('a browser that never answers is a failed read: it says so, writes nothing and tries again', async () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, JSON.stringify(saved('old', '2026-11-01T10:00:00Z')));
    const c = fakeChrome({ [KEY]: saved('new', '2026-11-02T10:00:00Z') });
    c.hold = new Promise<void>(() => {});
    const app = await openWindow();
    app.mutate((s) => ({ ...s, modules: [...s.modules, mod('added')] }));
    await vi.advanceTimersByTimeAsync(5100);
    expect(app.safety.isSaveFailed()).toBe(true);
    expect(c.writes).toBe(0);
    c.hold = Promise.resolve();
    await vi.advanceTimersByTimeAsync(2100);
    expect(app.safety.isSaveFailed()).toBe(false);
    expect(names(c.data[KEY] as AppState)).toEqual(['new', 'added']);
  });

  it('writes nothing until the stored copy has been read, and makes early edits on that copy', async () => {
    localStorage.setItem(KEY, JSON.stringify(saved('old', '2026-11-01T10:00:00Z')));
    const c = fakeChrome({ [KEY]: saved('new', '2026-11-02T10:00:00Z') });
    let go!: () => void;
    c.hold = new Promise<void>((r) => (go = r));
    const app = await openWindow();
    app.mutate((s) => ({ ...s, modules: [...s.modules, mod('added')] }));
    await settle();
    expect(c.writes).toBe(0);
    go();
    await settle();
    expect(names(app.getState())).toEqual(['new', 'added']);
    expect(names(c.data[KEY] as AppState)).toEqual(['new', 'added']);
  });

  it('takes a full copy that has no date over an empty one, and never the other way round', async () => {
    const undated = (id: string): AppState => ({ ...saved(id, ''), updatedAt: undefined });
    localStorage.setItem(KEY, JSON.stringify({ ...emptyState('2026-10-01'), updatedAt: '2026-11-03T10:00:00Z' }));
    const c = fakeChrome({ [KEY]: undated('mine') });
    await openWindow();
    await settle();
    expect(names(c.data[KEY] as AppState)).toEqual(['mine']);
    localStorage.setItem(KEY, JSON.stringify(saved('here', '2026-11-03T10:00:00Z')));
    const d = fakeChrome({ [KEY]: { ...emptyState('2026-10-01'), updatedAt: undefined } });
    await openWindow();
    await settle();
    expect(names(d.data[KEY] as AppState)).toEqual(['here']);
  });

  it('keeps an edit that only reached localStorage before the page was closed', async () => {
    localStorage.setItem(KEY, JSON.stringify(saved('last edit', '2026-11-03T10:00:00Z')));
    const c = fakeChrome({ [KEY]: saved('before', '2026-11-02T10:00:00Z') });
    await openWindow();
    await settle();
    expect(names(c.data[KEY] as AppState)).toEqual(['last edit']);
  });

  it('carries on normally when only the localStorage copy is damaged', async () => {
    localStorage.setItem(KEY, '{"version":3,"modules":[');
    const c = fakeChrome({ [KEY]: saved('whole', '2026-11-02T10:00:00Z') });
    const app = await openWindow();
    await settle();
    expect(names(app.getState())).toEqual(['whole']);
    expect(app.safety.isSaveBlocked()).toBe(false);
    app.mutate((s) => ({ ...s, modules: [...s.modules, mod('b')] }));
    expect(names(c.data[KEY] as AppState)).toEqual(['whole', 'b']);
  });

  it('writes over nothing while the stored copy cannot be read, and tries again', async () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, JSON.stringify(saved('old', '2026-11-01T10:00:00Z')));
    const c = fakeChrome({ [KEY]: saved('new', '2026-11-02T10:00:00Z') });
    c.brokenReads = 1;
    const app = await openWindow();
    app.mutate((s) => ({ ...s, modules: [...s.modules, mod('added')] }));
    await settle();
    expect(names(c.data[KEY] as AppState)).toEqual(['new']);
    await vi.advanceTimersByTimeAsync(2100);
    expect(names(c.data[KEY] as AppState)).toEqual(['new', 'added']);
  });
});

describe('two windows', () => {
  it.each(['importJSON', 'clearAll', 'resetToSample'] as const)('%s in one is not undone by the other', async (how) => {
    const c = fakeChrome({ [KEY]: saved('mine', '2026-11-02T10:00:00Z') });
    const a = await openWindow();
    await settle();
    const b = await openWindow();
    await settle();
    if (how === 'importJSON') a.actions.importJSON(JSON.stringify(saved('restored', '2026-09-01T10:00:00Z')));
    else a.actions[how]();
    await settle();
    expect(names(b.getState())).toEqual(names(a.getState()));
    b.actions.setWeekly([1, 1, 1, 1, 1, 1, 1]);
    await settle();
    expect(names(c.data[KEY] as AppState)).not.toContain('mine');
  });
});

describe('a laptop clock that was wrong', () => {
  it('put right with two windows open, what is done in one still reaches the other', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime('2027-01-03T10:00:00Z'); // three days ahead
    const c = fakeChrome({ [KEY]: saved('first', '2026-12-30T10:00:00Z') });
    const a = await openWindow();
    const b = await openWindow();
    await settle();
    a.mutate((s) => ({ ...s, modules: [...s.modules, mod('ahead')] }));
    await settle();
    expect(names(b.getState())).toEqual(['first', 'ahead']);
    vi.setSystemTime('2026-12-31T10:00:00Z');
    a.mutate((s) => ({ ...s, modules: [...s.modules, mod('right')] }));
    await settle();
    expect(names(b.getState())).toEqual(['first', 'ahead', 'right']);
    b.mutate((s) => ({ ...s, modules: [...s.modules, mod('other')] }));
    await settle();
    expect(names(c.data[KEY] as AppState)).toEqual(['first', 'ahead', 'right', 'other']);
  });
});

describe('a full disk', () => {
  /** The notice that saving failed, as a component would read it. */
  const failedIn = async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useSaveFailed } = await import('./upgradeSafety');
    return renderHook(() => useSaveFailed()).result;
  };

  it('says so in the extension, and stops saying so once a save works', async () => {
    const c = fakeChrome({ [KEY]: { ...emptyState(), version: SCHEMA_VERSION } });
    const app = await openWindow();
    await settle();
    const failed = await failedIn();
    const { act } = await import('@testing-library/react');
    c.full = true;
    await act(async () => { app.actions.setWeekly([1, 1, 1, 1, 1, 1, 1]); await settle(); });
    expect(failed.current).toBe(true);
    c.full = false;
    await act(async () => { app.actions.setWeekly([2, 1, 1, 1, 1, 1, 1]); await settle(); });
    expect(failed.current).toBe(false);
  });

  it('says so on the website', async () => {
    const app = await openWindow();
    const failed = await failedIn();
    const { act } = await import('@testing-library/react');
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    act(() => app.actions.setWeekly([1, 1, 1, 1, 1, 1, 1]));
    expect(failed.current).toBe(true);
    full.mockRestore();
    act(() => app.actions.setWeekly([2, 1, 1, 1, 1, 1, 1]));
    expect(failed.current).toBe(false);
  });
});
