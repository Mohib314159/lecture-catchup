/**
 * Daily material discovery: runs the existing Moodle library sync once per local day (and on
 * "Check now"), remembers which resource ids have been seen, and links newly released solutions.
 * New items reach the inbox through core/inbox (nothing is added to the plan here).
 *
 * Stored under 'lc:discovery': times, the last result and seen resource ids. No URLs or content.
 */
import { useSyncExternalStore } from 'react';
import { toISODate, type AppState, type ISODateTime } from '@core';
import { matchSolution, withSolutionChoice, type LibraryItem } from '@core/library';
import { onSiteAccess, siteAllowed } from './siteAccess';
import { getLibrary, getLibraryStatus, syncLibraryQuietly, whenLibraryLoaded } from './library';
import { getState, isExtension, mutate } from './store';

export const DISCOVERY_KEY = 'lc:discovery';

export type SkipReason = 'no-extension' | 'offline' | 'signed-out' | 'error';

export type DiscoveryResult = { at: ISODateTime; status: 'ok'; added: number; updated: number } | { at: ISODateTime; status: 'skipped'; reason: SkipReason };

/** Version of a seen resource: cached file hash and whether that copy is known to be out of date. */
interface Seen {
  hash?: string;
  stale?: boolean;
}

export interface DiscoveryStore {
  /** Last successful check. A skipped one does not count, so it is retried on the next launch. */
  lastCheckedAt?: ISODateTime;
  lastResult?: DiscoveryResult;
  /** Undefined until the first successful check seeds it. */
  seen?: Record<string, Seen>;
}

/**
 * Which of `items` are new or updated compared with `seen`. Without `seen` (first run) everything is
 * seeded and nothing counts. Ids are never forgotten, so a resource that returns is not new again.
 */
export function compareSeen(seen: Record<string, Seen> | undefined, items: LibraryItem[]) {
  const next: Record<string, Seen> = { ...seen };
  const added: string[] = [];
  const updated: string[] = [];
  for (const r of items) {
    if (r.removed || r.id.startsWith('local:')) continue;
    const prev = seen?.[r.id];
    const hash = r.cached?.hash ?? prev?.hash;
    const stale = !!r.cached?.stale;
    if (!prev) {
      if (seen && !r.hidden) added.push(r.id);
    } else if (!prev.stale && !r.hidden && (stale || (!!prev.hash && hash !== prev.hash))) {
      // A copy that was already stale and is now downloaded again was counted when it went stale.
      updated.push(r.id);
    }
    next[r.id] = { ...(hash ? { hash } : {}), ...(stale ? { stale: true } : {}) };
  }
  return { added, updated, seen: next };
}

/**
 * Link released solutions to their sheets when the match is certain. A choice made by the user is never
 * replaced. Same reference when nothing changes. Linking does not reveal the solutions.
 */
export function linkSolutions(state: AppState, items: LibraryItem[]): AppState {
  if (state.isSample) return state;
  let changed = false;
  const sheets = state.sheets.map((s) => {
    // A link without a source predates `solutionLink`: treat it as the user's.
    if (s.solutionLink === 'manual' || (s.solutionResourceId && !s.solutionLink)) return s;
    const m = matchSolution(state, items, s.id);
    if (m.confidence !== 'high' || !m.item || m.item.id === s.solutionResourceId) return s;
    changed = true;
    return { ...withSolutionChoice(s, m.item.id), solutionLink: 'auto' as const };
  });
  return changed ? { ...state, sheets } : state;
}

export function isDue(store: DiscoveryStore, now: Date): boolean {
  return !store.lastCheckedAt || toISODate(new Date(store.lastCheckedAt)) !== toISODate(now);
}

export function readDiscovery(): DiscoveryStore {
  try {
    const v = JSON.parse(localStorage.getItem(DISCOVERY_KEY) ?? '{}') as DiscoveryStore;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export interface DiscoveryDeps {
  connected: boolean;
  online: () => boolean;
  now: () => Date;
  /** Runs the library sync and says how it went. 'busy' = another window is doing it. */
  sync: () => Promise<'ok' | 'busy' | SkipReason>;
  items: () => LibraryItem[];
}

const realDeps: DiscoveryDeps = {
  get connected() {
    return isExtension && siteAllowed('moodle');
  },
  online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  now: () => new Date(),
  async sync() {
    await whenLibraryLoaded();
    const before = getLibraryStatus().lastSyncedAt;
    await syncLibraryQuietly();
    const after = getLibraryStatus();
    if (after.lastSyncedAt !== before) return 'ok';
    const s = after.moodle.state;
    if (s === 'signed-out' || s === 'offline') return s;
    return s === 'error' ? 'error' : 'busy';
  },
  items: () => getLibrary({ includeHidden: true }),
};

interface View {
  checking: boolean;
  store: DiscoveryStore;
}
let view: View | null = null;
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();

function current(): View {
  return (view ??= { checking: false, store: readDiscovery() });
}

function publish(patch: Partial<View>) {
  view = { ...current(), ...patch };
  listeners.forEach((l) => l());
}

function save(store: DiscoveryStore) {
  try {
    localStorage.setItem(DISCOVERY_KEY, JSON.stringify(store));
  } catch {
    /* quota: kept in memory */
  }
  publish({ store });
}

/** Check for new material. Without `manual` it does nothing if today's check already succeeded. */
export function runDiscovery(opts: { manual?: boolean } = {}, deps: DiscoveryDeps = realDeps): Promise<void> {
  if (running) return running;
  if (!opts.manual && !isDue(readDiscovery(), deps.now())) return Promise.resolve();
  const skip = (reason: SkipReason) => save({ ...readDiscovery(), lastResult: { at: deps.now().toISOString(), status: 'skipped', reason } });
  const work = async () => {
    if (!deps.connected) return skip('no-extension');
    if (!deps.online()) return skip('offline');
    publish({ checking: true });
    const outcome = await deps.sync().catch(() => 'error' as const);
    if (outcome === 'busy') return;
    if (outcome !== 'ok') return skip(outcome);
    const items = deps.items();
    const stored = readDiscovery();
    const diff = compareSeen(stored.seen, items);
    if (linkSolutions(getState(), items) !== getState()) mutate((s) => linkSolutions(s, items));
    const at = deps.now().toISOString();
    save({ lastCheckedAt: at, seen: diff.seen, lastResult: { at, status: 'ok', added: diff.added.length, updated: diff.updated.length } });
  };
  running = work().finally(() => {
    running = null;
    publish({ checking: false });
  });
  return running;
}

const SKIP_TEXT: Record<SkipReason, string> = {
  'no-extension': 'the extension is not connected',
  offline: 'you are offline',
  'signed-out': 'not signed in to Moodle',
  error: 'Moodle did not respond',
};

/** 'Checked today 09:12 · 2 new' / "Couldn't check: not signed in to Moodle". */
export function discoveryText(v: View, now = new Date(), syncedAt?: string): string {
  if (v.checking) return 'Checking for new material…';
  let r = v.store.lastResult;
  // Moodle may have been read since by something else: signing in, or another window.
  if (syncedAt && r?.status !== 'ok' && Date.parse(syncedAt) > (r ? Date.parse(r.at) : 0)) r = { at: syncedAt, status: 'ok', added: 0, updated: 0 };
  if (!r) return 'Not checked for new material yet';
  if (r.status === 'skipped') return `Couldn't check: ${SKIP_TEXT[r.reason]}`;
  const d = new Date(r.at);
  const when =
    toISODate(d) === toISODate(now)
      ? `today ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
      : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const found = [r.added ? `${r.added} new` : '', r.updated ? `${r.updated} updated` : ''].filter(Boolean).join(' · ');
  return `Checked ${when} · ${found || 'nothing new'}`;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useDiscovery(): View {
  return useSyncExternalStore(subscribe, current, current);
}

/** The first launch of the day checks for new material. */
export function startDiscoveryEffects(): (() => void) | undefined {
  if (!isExtension) return;
  const check = () => void (siteAllowed('moodle') && runDiscovery());
  // The store copy only hears a moment later whether Moodle is allowed, and it may be allowed at any time.
  const off = onSiteAccess(check);
  check();
  return off;
}

/** Test helper. */
export function _resetDiscovery(): void {
  view = null;
  running = null;
}
