/**
 * Coming back to a screen leaves it as it was.
 *
 * Every history entry gets a number (kept in history.state). When you leave an entry, the scroll
 * position and whatever the mounted views registered with useViewState are kept under that number
 * (sessionStorage, so a reload keeps them; gone with the window). Returning to the entry (the Back
 * button, Alt+Left, the browser's own back) restores them. A new navigation, e.g. from the sidebar,
 * is a new entry, so it starts fresh at the top.
 *
 * The sheet workspace also remembers which screen launched it, for its "Back to ..." button.
 * Imported by router.ts, so these listeners run before React redraws the screen being left.
 */
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

interface Entry {
  n: number;
  /** Route of the entry behind this one, when it was reached from inside the app. */
  from?: string;
  /** On a sheet: the screen that launched it, and how many entries back it is. */
  origin?: string;
  depth?: number;
}

interface Snapshot {
  y: number;
  v: Record<string, unknown>;
}

const KEY = 'lc:view';
const KEEP = 30;
const inBrowser = typeof window !== 'undefined';

const routeNow = () => location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || 'today';
const stampOf = (): Entry | undefined => {
  const e = (history.state as { lc?: Entry } | null)?.lc;
  return e && typeof e.n === 'number' ? e : undefined;
};
const stamp = (e: Entry) => history.replaceState({ ...(history.state as object | null), lc: e }, '');

let snaps: Record<number, Snapshot> = {};
let entry: Entry = { n: 0 };
let route = 'today';
let replacing = false;
let restoreY: number | null = null;
const getters = new Map<string, () => unknown>();

function persist() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(snaps));
  } catch {
    /* private mode: keep in memory */
  }
}

/** Keep the screen as it is now. */
function capture() {
  const v: Record<string, unknown> = {};
  getters.forEach((get, name) => (v[name] = get()));
  snaps[entry.n] = { y: window.scrollY, v };
  delete snaps[entry.n - KEEP];
  persist();
}

function forgetFrom(n: number) {
  for (const k of Object.keys(snaps)) if (Number(k) >= n) delete snaps[Number(k)];
}

/** The URL moved (popstate and hashchange both call this; the second call finds nothing to do). */
function sync() {
  const known = stampOf();
  const next = routeNow();
  if (known && known.n === entry.n) {
    route = next;
    return;
  }
  if (replacing) {
    replacing = false;
    stamp(entry);
    route = next;
    return;
  }
  capture();
  if (known) {
    entry = known;
    restoreY = snaps[known.n]?.y ?? null;
  } else {
    const onSheet = next === 'sheet';
    entry = {
      n: entry.n + 1,
      from: route,
      ...(onSheet ? (route === 'sheet' ? { origin: entry.origin, depth: entry.depth && entry.depth + 1 } : { origin: route, depth: 1 }) : {}),
    };
    forgetFrom(entry.n);
    restoreY = null;
    stamp(entry);
  }
  route = next;
}

/** Read the current entry after a page load. Exported for tests. */
export function bootViewState() {
  replacing = false;
  restoreY = null;
  getters.clear();
  route = routeNow();
  const known = stampOf();
  if (known) {
    try {
      snaps = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<number, Snapshot>;
    } catch {
      snaps = {};
    }
    entry = known;
    restoreY = snaps[known.n]?.y ?? null;
  } else {
    snaps = {};
    entry = { n: 0 };
    stamp(entry);
  }
}

if (inBrowser) {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  bootViewState();
  window.addEventListener('popstate', sync);
  window.addEventListener('hashchange', sync);
  window.addEventListener('pagehide', capture);
}

/** Change the hash without adding a history entry (sheet to sheet keeps its origin). */
export function replaceHash(hash: string) {
  replacing = true;
  location.replace(hash);
}

/** The screen the open sheet goes back to. A sheet opened directly goes back to Today. */
export function sheetOrigin(): string {
  const o = entry.origin;
  return o && o !== 'sheet' && o !== 'welcome' ? o : 'today';
}

export function leaveSheetScreen(): void {
  if (entry.origin && entry.depth && entry.origin !== 'welcome') history.go(-entry.depth);
  else location.replace('#/today');
}

/** Close a full-screen item (a library PDF): back to wherever it was opened from, else `fallback`. */
export function closeToPrevious(fallback: () => void): void {
  if (entry.from) history.back();
  else fallback();
}

/**
 * A sheet asked for from outside the app window (the lecture player) goes back to Today: put a Today
 * entry underneath, so Back, Alt+Left and the browser's back all agree. Call before navigating.
 */
export function insertTodayBelow(): void {
  if (route === 'sheet' || route === 'today') return;
  capture();
  entry = { n: entry.n + 1, from: route };
  forgetFrom(entry.n);
  history.pushState({ lc: entry }, '', '#/today');
  route = 'today';
}

/** The scroll position to restore on the screen just returned to, once. Null: start at the top. */
export function takeScrollRestore(): number | null {
  const y = restoreY;
  restoreY = null;
  return y;
}

/** Scroll to `y` as soon as the screen is tall enough, unless the user gets there first. */
export function scrollWhenReady(y: number, waitMs = 2000): () => void {
  let frame = 0;
  const started = performance.now();
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
  const stop = () => {
    cancelAnimationFrame(frame);
    events.forEach((e) => window.removeEventListener(e, stop));
  };
  const step = () => {
    const ready = document.documentElement.scrollHeight - window.innerHeight >= y;
    if (!ready && performance.now() - started < waitMs) {
      frame = requestAnimationFrame(step);
      return;
    }
    window.scrollTo(0, y);
    stop();
  };
  // Not on this tick: a keypress that caused the navigation (Alt+Left) must not count as the user's.
  frame = requestAnimationFrame(() => {
    events.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    step();
  });
  return stop;
}

/** useState that comes back when you return to this screen. The value must survive JSON. */
export function useViewState<T>(name: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const saved = snaps[entry.n]?.v;
    if (saved && name in saved) return saved[name] as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  const ref = useRef(value);
  ref.current = value;
  const get = useCallback(() => ref.current, []);
  useEffect(() => {
    // Used once: a part that is closed and opened again later starts fresh, not from the old copy.
    delete snaps[entry.n]?.v[name];
    getters.set(name, get);
    return () => {
      if (getters.get(name) === get) getters.delete(name);
    };
  }, [name, get]);
  return [value, setValue];
}
