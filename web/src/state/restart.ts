/**
 * Keeps the app and its background part together.
 * - New files on this computer while the old version is still running: restart to use them.
 * - The background part has stopped answering: say so, and offer the restart that fixes it (reloading the page does not).
 * A restart is chrome.runtime.reload(): saved data stays, and the background part opens the app at the same page again.
 */
import { useSyncExternalStore } from 'react';
import { isVersion, readUpdaterStatus, RESTART_KEY, STORE_EDITION, type RestartNote, type UpdaterStatus } from '@core';
import { isExtension } from './store';

declare const __APP_VERSION__: string;

export interface Running {
  /** The version that is running. */
  version: string;
  /** A newer or different one whose files are already in the folder. */
  onDisk?: string;
  /** What the Windows updater last said; null when this copy has none. */
  updater: UpdaterStatus | null;
  /** The background part did not answer a request in time. */
  stuck: boolean;
  /** Installed from a store, which updates it by itself. */
  store: boolean;
}

const manifest = () => (isExtension && typeof chrome !== 'undefined' && chrome.runtime?.getManifest ? chrome.runtime.getManifest() : undefined);

let now: Running = {
  version: manifest()?.version ?? (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : ''),
  updater: null,
  stuck: false,
  store: STORE_EDITION || !!manifest()?.update_url,
};
/** The version on screen, on the website too. */
export const runningVersion = () => now.version;
const listeners = new Set<() => void>();
function set(change: Partial<Running>) {
  const next = { ...now, ...change };
  if (JSON.stringify(next) === JSON.stringify(now)) return;
  now = next;
  listeners.forEach((f) => f());
}

export const running = (): Running => now;
export const useRunning = (): Running =>
  useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    running,
    running,
  );

/** Kinds of request that got no answer, and when that was noticed. */
const silent = new Map<string, number>();
/** By then a job that never finished has given up its turn, so an answer to anything means it is working again. */
const CLEAR_MS = 10_000;

/**
 * Told by every request to the background part: whether it answered in time, what was asked and when. One that got
 * no answer is settled by an answer to the same kind of request. An answer to another kind only counts when it was
 * asked a while later: a background check answering at that moment used to wipe the notice as soon as it showed,
 * while lectures still did not open.
 */
export function heard(answered: boolean, kind = '', askedAt = Date.now()): void {
  if (!answered) silent.set(kind, Date.now());
  else for (const [k, at] of silent) if (k === kind || askedAt - at >= CLEAR_MS) silent.delete(k);
  set({ stuck: silent.size > 0 });
}

async function readFile(name: string): Promise<unknown> {
  try {
    const r = await fetch(chrome.runtime.getURL(name), { cache: 'no-store' });
    return r.ok ? await r.json() : undefined;
  } catch {
    return undefined; // not there, or half written
  }
}

/** Look at the files in the extension's folder. Cheap: two small local files. */
export async function checkFiles(): Promise<Running> {
  if (!isExtension || now.store) return now;
  const [disk, status] = await Promise.all([readFile('manifest.json'), readFile('update.json')]);
  const v = (disk as { version?: unknown } | undefined)?.version;
  set({ onDisk: isVersion(v) && v !== now.version ? v : undefined, updater: readUpdaterStatus(status) });
  return now;
}

/** Restart the whole extension and come back to this page. */
export async function restartCatchUp(): Promise<void> {
  const note: RestartNote = { at: Date.now(), hash: location.hash || '#/today', ...(now.onDisk ? { version: now.onDisk } : {}) };
  await chrome.storage.local.set({ [RESTART_KEY]: note });
  chrome.runtime.reload();
}

const LESSON = /^https:\/\/([\w-]+\.)*echo360\.(org\.uk|org\.au|org|com)\/(lesson|media)\//;

/** Is a lecture open? Its page has to be refreshed after a restart, so nothing restarts by itself then. */
async function lectureOpen(): Promise<boolean> {
  const tabs = await chrome.tabs.query({});
  return tabs.some((t) => LESSON.test(t.url || t.pendingUrl || ''));
}

/**
 * As the app opens: if newer files are waiting, start using them straight away. Nothing has been typed yet, so nothing
 * can be lost. True when a restart is on its way. Each version is only tried once like this.
 */
export async function useNewFiles(): Promise<boolean> {
  try {
    const { onDisk } = await checkFiles();
    if (!onDisk) return false;
    const last = (await chrome.storage.local.get(RESTART_KEY))[RESTART_KEY] as RestartNote | undefined;
    if (last?.version === onDisk || (await lectureOpen())) return false;
    await restartCatchUp();
    return true;
  } catch {
    return false;
  }
}

/** Look again whenever you come back to the window. Returns a cleanup function. */
export function watchFiles(): () => void {
  if (!isExtension) return () => undefined;
  const look = () => {
    if (document.visibilityState === 'visible') void checkFiles();
  };
  document.addEventListener('visibilitychange', look);
  window.addEventListener('focus', look);
  return () => {
    document.removeEventListener('visibilitychange', look);
    window.removeEventListener('focus', look);
  };
}
