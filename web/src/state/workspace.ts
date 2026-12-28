/**
 * Workspace navigation API used by every view (Today, Plan, Backlog, Library, Notes).
 * OWNER: desktop/workspace agent. Views call ONLY these functions to open things, so the
 * "enclosed app" behaviour (dedicated study window, managed tabs, return to app) lives in one place.
 *
 * Inside the extension the service worker owns the windows (extension/src/background/router.ts):
 * one app window, one study window for lectures, a minimised helper window for Moodle/Echo360,
 * and reusable work popups for ChatGPT/original files. On the website everything falls back to
 * ordinary new tabs.
 */
import {
  MSG_APP_HELLO,
  MSG_APP_NAVIGATE,
  MSG_ECHO_REFRESH,
  MSG_ECHO_RESUME,
  MSG_OPEN_LECTURE,
  MSG_OPEN_MANAGED,
  MSG_PREPARE_SITES,
  MSG_TRANSCRIPT_FETCH,
  MSG_WINDOW_STATE,
  OPEN_LIMIT_MS,
  STORAGE_KEYS,
  migrateState,
  prefsOf,
  within,
  type AppHelloReply,
  type ManagedPurpose,
  type Preferences,
  type RuntimeMsg,
  type SyncStatus,
  type WorkspaceReply,
} from '@core';
import { getState, isExtension } from './store';
import { ROUTES, navigate, type Route } from '../router';
import { insertTodayBelow } from './viewState';
import { heard, useNewFiles, watchFiles } from './restart';

/** One page can take this long. A read that says nothing for longer is asked about; one that is still going is left alone. */
const ECHO_QUIET_MS = 60_000;

/** Requests that go through several pages before they answer. Everything else answers in well under a second. */
const SLOW_MS: Partial<Record<string, number>> = {
  [MSG_PREPARE_SITES]: 3 * 60_000,
  [MSG_TRANSCRIPT_FETCH]: 3 * 60_000,
  [MSG_ECHO_REFRESH]: 60_000,
};

/**
 * chrome.runtime.sendMessage as a promise that never throws and always ends. It keeps the failure: the runtime error
 * text, or that nothing answered in time. Without the limit, a background part that had stopped answering left every
 * button that needs it doing nothing, with no word about it.
 */
export function sendToWorkerDetailed<T>(msg: RuntimeMsg): Promise<{ res?: T; error?: string }> {
  const askedAt = Date.now();
  const sent = new Promise<{ res?: T; error?: string }>((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res: T | undefined) => {
        const err = chrome.runtime.lastError?.message;
        heard(true, msg.type, askedAt); // an error is an answer too: the browser starts the background part again by itself
        resolve(err ? { error: err } : res === undefined ? { error: 'No answer from the extension' } : { res });
      });
    } catch (e) {
      resolve({ error: e instanceof Error ? e.message : 'Could not reach the extension' });
    }
  });
  return within(sent, SLOW_MS[msg.type] ?? OPEN_LIMIT_MS, null).then((r) => {
    if (r) return r;
    heard(false, msg.type);
    return { error: 'No answer from the extension' };
  });
}

/** The same, for when only the answer matters: undefined when there was none. */
export function sendToWorker<T>(msg: RuntimeMsg): Promise<T | undefined> {
  return sendToWorkerDetailed<T>(msg).then((r) => r.res);
}

/** http(s) only, and no user:pass@ prefix (a classic way to disguise the real host). */
const isWebUrl = (url: string) => {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch {
    return false;
  }
};

/** Plain new tab: the fallback when the immersive path is unavailable. */
function openPlain(url: string): void {
  if (!isWebUrl(url)) return;
  if (isExtension && chrome.tabs?.create) void chrome.tabs.create({ url, active: true }).catch(() => window.open(url, '_blank', 'noopener,noreferrer'));
  else window.open(url, '_blank', 'noopener,noreferrer');
}

/** The public demo has no extension to pass the moment on, so its own lecture page takes it from the address. */
let addressAt = (url: string, _sec?: number): string => url;
export const withMomentInAddress = (): void => void (addressAt = (url, sec) => (sec === undefined ? url : `${url}#t=${Math.floor(sec)}`));

/** Open a lecture's recording in the study window (fallback: new tab). `seekSec` jumps to that moment. */
export function openLecture(lectureId: string, seekSec?: number): void {
  const l = getState().lectures.find((x) => x.id === lectureId);
  if (!l?.url) return;
  const url = l.url;
  if (!isExtension) {
    openPlain(addressAt(url, seekSec));
    return;
  }
  const seek = seekSec !== undefined ? { seekSec: Math.max(0, seekSec) } : {};
  void sendToWorker<WorkspaceReply>({ type: MSG_OPEN_LECTURE, lectureId, url, ...(l.positionSec ? { resumeSec: l.positionSec } : {}), ...seek }).then((r) => {
    // Rejected (e.g. a manual lecture linked to a non-Echo360 page) or no worker: open it plainly.
    if (!r?.ok) openPlain(url);
  });
}

/** Open a problem sheet in the in-app sheet workspace (and bring this window to the front). */
export function openSheet(sheetId: string): void {
  navigate('sheet', sheetId);
  if (isExtension && typeof document !== 'undefined' && !document.hasFocus() && chrome.windows?.getCurrent) {
    chrome.windows.getCurrent((w) => {
      void chrome.runtime.lastError;
      if (w?.id !== undefined) void chrome.windows.update(w.id, { focused: true }).catch(() => undefined);
    });
  }
}

/** Open a URL (Moodle page, original file, ChatGPT) in a managed tab instead of spamming new tabs. */
export function openExternal(url: string, purpose: ManagedPurpose = 'original'): void {
  if (!isExtension) {
    openPlain(url);
    return;
  }
  void sendToWorker<WorkspaceReply>({ type: MSG_OPEN_MANAGED, url, purpose }).then((r) => {
    // Hosts outside Moodle/Echo360/ChatGPT are not managed: the user clicked it, so open it plainly.
    if (!r?.ok) openPlain(url);
  });
}

/** Open a task from the plan (lecture -> study window, sheet -> workspace). */
export function openTask(task: { kind: 'lecture' | 'sheet'; refId: string }): void {
  if (task.kind === 'lecture') openLecture(task.refId);
  else openSheet(task.refId);
}

/* -------------------------------- window state -------------------------------- */

/** True while this page's window (or document) is fullscreen. */
export async function isFullscreen(): Promise<boolean> {
  if (isExtension && chrome.windows?.getCurrent) {
    const w = await new Promise<chrome.windows.Window | undefined>((res) =>
      chrome.windows.getCurrent((x) => {
        void chrome.runtime.lastError;
        res(x);
      }),
    );
    if (w) return w.state === 'fullscreen';
  }
  return typeof document !== 'undefined' && !!document.fullscreenElement;
}

/**
 * Toggle fullscreen for the app window. In the extension the service worker changes the window
 * state; otherwise (or if that fails) the page asks for document fullscreen (needs a click).
 */
export async function toggleFullscreen(): Promise<void> {
  const full = await isFullscreen();
  if (isExtension) {
    const r = await sendToWorker<WorkspaceReply>({ type: MSG_WINDOW_STATE, state: full ? 'maximized' : 'fullscreen' });
    if (r?.ok) return;
  }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    /* refused without a user gesture: nothing else to do */
  }
}

/* -------------------------------- in-place navigation -------------------------------- */

/** Parse '#/sheet/<id>?x=1' into router arguments; null for anything that is not an app route. */
export function routeFromHash(hash: unknown): { route: Route; param?: string; query?: Record<string, string> } | null {
  if (typeof hash !== 'string' || hash.length > 300 || !hash.startsWith('#/')) return null;
  const [path, qs] = hash.slice(2).split('?');
  const [name, ...rest] = path.split('/');
  if (!ROUTES.includes(name as Route)) return null;
  let param: string | undefined;
  if (rest.length) {
    const raw = rest.join('/');
    try {
      param = decodeURIComponent(raw);
    } catch {
      param = raw;
    }
  }
  const query = qs ? Object.fromEntries(new URLSearchParams(qs)) : undefined;
  return { route: name as Route, ...(param ? { param } : {}), ...(query && Object.keys(query).length ? { query } : {}) };
}

/**
 * The service worker brings this window forward and asks it to show a route (MSG_APP_NAVIGATE,
 * e.g. Next task -> sheet). We just change the hash: the page never reloads, so nothing re-boots
 * and no loading flash appears. Returns a cleanup function.
 */
export function listenForAppNavigation(): () => void {
  if (!isExtension || !chrome.runtime?.onMessage) return () => undefined;
  const onMessage = (msg: unknown, sender: chrome.runtime.MessageSender, sendResponse: (r: unknown) => void) => {
    const m = msg as { type?: unknown; hash?: unknown } | undefined;
    if (!m || m.type !== MSG_APP_NAVIGATE) return undefined;
    if (sender.id !== undefined && sender.id !== chrome.runtime.id) return undefined; // our own worker only
    const r = routeFromHash(m.hash);
    if (!r) {
      sendResponse({ ok: false });
      return false;
    }
    if (r.route === 'sheet') insertTodayBelow();
    navigate(r.route, r.param, r.query);
    sendResponse({ ok: true });
    return false;
  };
  chrome.runtime.onMessage.addListener(onMessage);
  return () => chrome.runtime.onMessage.removeListener(onMessage);
}

/* -------------------------------- startup effects -------------------------------- */

const MOODLE_DEBOUNCE_MS = 5_000;
let launched = false;

async function storedPrefs(): Promise<Preferences> {
  try {
    const got = await chrome.storage.local.get(STORAGE_KEYS.state);
    if (got[STORAGE_KEYS.state]) return prefsOf(migrateState(got[STORAGE_KEYS.state]));
  } catch {
    /* fall back to the in-memory copy */
  }
  return prefsOf(getState());
}

/** Echo links of a Moodle snapshot (courses[].echoLinks), as a set. */
export function echoLinksOf(moodle: unknown): Set<string> {
  const out = new Set<string>();
  const courses = (moodle as { courses?: unknown } | undefined)?.courses;
  if (!Array.isArray(courses)) return out;
  for (const c of courses) {
    const links = (c as { echoLinks?: unknown } | undefined)?.echoLinks;
    if (Array.isArray(links)) for (const l of links) if (typeof l === 'string') out.add(l);
  }
  return out;
}

/** Links in `next` that were not in `prev` (a Moodle sync found new Echo360 sections). */
export function newEchoLinks(prev: unknown, next: unknown): string[] {
  const before = echoLinksOf(prev);
  return [...echoLinksOf(next)].filter((l) => !before.has(l));
}

/**
 * Startup work for the app window. Runs once per page load (never on hash changes) and does
 * nothing on the website:
 *  1. MSG_APP_HELLO so the service worker adopts this window (a Windows launcher tab is replaced
 *     by the app window and closed);
 *  2. if prefs.desktop.prepareSitesOnLaunch: prepare Moodle/Echo360, then refresh every Echo360
 *     course page (the worker throttles both to once per 30 min);
 *  3. when a Moodle sync finds new EchoVideo links, refresh just those sections.
 * Returns a cleanup function.
 */
export function startWorkspaceEffects(): (() => void) | void {
  if (!isExtension || !chrome.storage?.onChanged) return;
  let alive = true;
  const stopNav = listenForAppNavigation();
  const stopFiles = watchFiles();

  if (!launched) {
    launched = true;
    const launch = new URLSearchParams(location.search).get('launch') === 'startup' ? 'startup' : undefined;
    void (async () => {
      if (await useNewFiles()) return; // restarting: the new version opens the app again
      const hello = await sendToWorker<AppHelloReply>({ type: MSG_APP_HELLO, ...(launch ? { launch } : {}) });
      if (hello?.closing) return; // this launcher tab is being replaced by the app window
      const prefs = await storedPrefs();
      if (!prefs.desktop.prepareSitesOnLaunch) return;
      await sendToWorker<WorkspaceReply>({ type: MSG_PREPARE_SITES });
      await sendToWorker<WorkspaceReply>({ type: MSG_ECHO_REFRESH });
    })();
  }

  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = async () => {
    timer = undefined;
    const urls = [...pending];
    pending = new Set();
    if (!alive || !urls.length) return;
    if (!(await storedPrefs()).desktop.prepareSitesOnLaunch) return;
    await sendToWorker<WorkspaceReply>({ type: MSG_ECHO_REFRESH, sectionUrls: urls });
  };
  const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !changes[STORAGE_KEYS.moodle]) return;
    const fresh = newEchoLinks(changes[STORAGE_KEYS.moodle].oldValue, changes[STORAGE_KEYS.moodle].newValue);
    if (!fresh.length) return;
    fresh.forEach((u) => pending.add(u));
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), MOODLE_DEBOUNCE_MS);
  };
  chrome.storage.onChanged.addListener(onChanged);

  // "Reading Echo360 0 of 5" that has not moved for a while: the browser may have stopped the background part halfway.
  const checkEcho = async () => {
    const echo = ((await chrome.storage.local.get(STORAGE_KEYS.syncStatus))[STORAGE_KEYS.syncStatus] as SyncStatus | undefined)?.echo;
    if (alive && echo?.state === 'syncing' && !(Date.now() - Date.parse(echo.at ?? '') < ECHO_QUIET_MS)) await sendToWorker({ type: MSG_ECHO_RESUME });
    // Echo360 could not be reached: ask again now and then, less often each time. No page opens until it answers.
    if (alive && echo?.unreachable && Date.now() >= (echo.nextRetryAt ?? 0)) await sendToWorker({ type: MSG_ECHO_REFRESH });
  };
  void checkEcho().catch(() => undefined);
  const echoTimer = setInterval(() => void checkEcho().catch(() => undefined), 30_000);

  return () => {
    alive = false;
    clearInterval(echoTimer);
    stopNav();
    stopFiles();
    if (timer) clearTimeout(timer);
    chrome.storage.onChanged.removeListener(onChanged);
  };
}

/** Test helper: allow startWorkspaceEffects to run its launch sequence again. */
export function _resetWorkspace(): void {
  launched = false;
}
