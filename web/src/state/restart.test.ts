// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPEN_LIMIT_MS, RESTART_KEY } from '@core';

vi.mock('./store', () => ({ getState: () => ({ lectures: [{ id: 'l1', url: 'https://echo360.org.uk/lesson/x/classroom' }] }), isExtension: true }));

let store: Record<string, unknown>;
let answer: ((msg: unknown, reply: (r: unknown) => void) => void) | null;
let files: Record<string, unknown>;
let tabs: { url: string }[];
const opened: string[] = [];
const reload = vi.fn();

async function load() {
  vi.resetModules();
  return { restart: await import('./restart'), workspace: await import('./workspace') };
}

beforeEach(() => {
  store = {};
  answer = (_m, reply) => reply({ ok: true });
  files = { 'manifest.json': { version: '0.13.3' } };
  tabs = [{ url: 'chrome-extension://me/app/index.html' }];
  opened.length = 0;
  reload.mockReset();
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'me',
      getManifest: () => ({ version: '0.13.3' }),
      getURL: (p: string) => `chrome-extension://me/${p}`,
      sendMessage: (m: unknown, reply: (r: unknown) => void) => answer?.(m, reply),
      reload,
    },
    storage: { local: { get: async (k: string) => ({ [k]: store[k] }), set: async (v: Record<string, unknown>) => void Object.assign(store, v) } },
    tabs: { query: async () => tabs, create: async (o: { url: string }) => void opened.push(o.url) },
  });
  vi.stubGlobal('fetch', async (u: string) => {
    const f = files[u.replace('chrome-extension://me/', '')];
    return f === undefined ? new Response('', { status: 404 }) : new Response(typeof f === 'string' ? f : JSON.stringify(f));
  });
  location.hash = '#/plan';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('when the background part stops answering', () => {
  it('opens the lecture anyway and says what is wrong', async () => {
    const { restart, workspace } = await load();
    vi.useFakeTimers();
    answer = null;
    workspace.openLecture('l1');
    await vi.advanceTimersByTimeAsync(OPEN_LIMIT_MS + 10);
    expect(opened).toEqual(['https://echo360.org.uk/lesson/x/classroom']);
    expect(restart.running().stuck).toBe(true);
    // Another part answering at that moment says nothing about opening lectures.
    answer = (_m, reply) => reply({ ok: true });
    await workspace.sendToWorker({ type: 'lc/echo-refresh' });
    expect(restart.running().stuck).toBe(true);
    // A lecture opens again: nothing left to say.
    workspace.openLecture('l1');
    await vi.advanceTimersByTimeAsync(10);
    expect(restart.running().stuck).toBe(false);
  });

  it('stops saying it once anything asked a while later is answered', async () => {
    const { restart } = await load();
    vi.useFakeTimers();
    const asked = Date.now();
    restart.heard(false, 'lc/open-lecture');
    await vi.advanceTimersByTimeAsync(9_000);
    restart.heard(true, 'lc/echo-refresh', asked);
    expect(restart.running().stuck).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    restart.heard(true, 'lc/echo-refresh');
    expect(restart.running().stuck).toBe(false);
  });

  it('restarts to the same page', async () => {
    const { restart } = await load();
    await restart.restartCatchUp();
    expect(reload).toHaveBeenCalledOnce();
    expect(store[RESTART_KEY]).toMatchObject({ hash: '#/plan' });
  });
});

describe('new files on this computer', () => {
  it('are used as the app opens, once', async () => {
    const { restart } = await load();
    files['manifest.json'] = { version: '0.14.0' };
    expect(await restart.useNewFiles()).toBe(true);
    expect(store[RESTART_KEY]).toMatchObject({ version: '0.14.0' });
    // Still the old version after that restart: leave it to the student instead of going round.
    expect(await restart.useNewFiles()).toBe(false);
    expect(restart.running().onDisk).toBe('0.14.0');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('wait while a lecture is open', async () => {
    const { restart } = await load();
    files['manifest.json'] = { version: '0.14.0' };
    tabs.push({ url: 'https://echo360.org.uk/lesson/x/classroom' });
    expect(await restart.useNewFiles()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(restart.running().onDisk).toBe('0.14.0');
  });

  it('are left alone when they are the same, half written or gone', async () => {
    const { restart } = await load();
    for (const m of [{ version: '0.13.3' }, '{"version": "0.1', undefined, { version: '<x>' }]) {
      files['manifest.json'] = m;
      expect(await restart.useNewFiles()).toBe(false);
      expect(restart.running().onDisk).toBeUndefined();
    }
    expect(reload).not.toHaveBeenCalled();
  });
});
