/** The daily check starts once Moodle may be read: at once in the folder copy, later in the store copy. */
import { beforeEach, expect, it, vi } from 'vitest';

const site = vi.hoisted(() => ({ moodle: false, tell: [] as (() => void)[] }));
const sync = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./store', () => ({ isExtension: true, getState: () => ({ isSample: true }), mutate: () => undefined }));
vi.mock('./siteAccess', () => ({ siteAllowed: () => site.moodle, onSiteAccess: (cb: () => void) => (site.tell.push(cb), () => void site.tell.splice(site.tell.indexOf(cb), 1)) }));
vi.mock('./library', () => ({ whenLibraryLoaded: async () => undefined, getLibraryStatus: () => ({ moodle: { state: 'ok' } }), getLibrary: () => [], syncLibraryQuietly: sync }));
import { _resetDiscovery, readDiscovery, startDiscoveryEffects } from './discovery';

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  _resetDiscovery();
  sync.mockClear();
  site.moodle = false;
  site.tell.length = 0;
});

it('checks at once when Moodle is allowed from the start', async () => {
  site.moodle = true;
  startDiscoveryEffects();
  await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
});

it('waits without calling it a failure, and checks as soon as Moodle is allowed', async () => {
  const stop = startDiscoveryEffects();
  await Promise.resolve();
  expect(sync).not.toHaveBeenCalled();
  expect(readDiscovery().lastResult).toBeUndefined();
  site.moodle = true;
  site.tell.forEach((t) => t());
  await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
  stop?.();
  expect(site.tell).toHaveLength(0);
});
