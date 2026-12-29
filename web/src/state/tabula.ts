/**
 * Your Warwick timetable, read from Tabula. Connect asks the browser for that one site; the request then goes out with
 * the sign-in this browser already has, for your own timetable only (`me`). No password, link or cookie is read or kept:
 * what is stored is the same busy time and classes an imported .ics file gives (core/src/tabula.ts).
 * It is asked for when you press the button, and at most once a day after that. Nothing is opened unless you press.
 */
import { useSyncExternalStore } from 'react';
import { calendarFromTabula, STORE_EDITION, TABULA_FEED_ID, TABULA_ORIGINS, TABULA_PAGE, tabulaUrl, today as todayFn, type AppState, type CalendarFeed, type ISODate } from '@core';
import { restoreCalendars, snapshotCalendars, withCalendars } from './calendars';
import { getState, mutate } from './store';
import { openExternal } from './workspace';
import { toast } from '../lib/toast';

/** Why the timetable was not read. The classes already here stay, whatever it is. */
export type TabulaProblem = 'signed-out' | 'offline' | 'down' | 'unreadable' | 'empty';
export interface TabulaView {
  busy: boolean;
  problem?: TabulaProblem;
  /** Tabula was opened to sign in, and it still says no. */
  stillNo?: boolean;
}

const TRIED_KEY = 'lc:tabulaTried';
const LIMIT_MS = 20_000;
const MAX_CHARS = 8_000_000;
/** How many times coming back from the Tabula tab tries again by itself. */
const RETRIES = 3;

/** The store copy does not ask for Tabula yet, and the public demo has no extension to ask with. */
export const canReadTabula = (): boolean => !STORE_EDITION && typeof chrome !== 'undefined' && !!chrome.permissions?.request;

export async function fetchTimetable(today: ISODate, fetchFn: typeof fetch = (i, o) => fetch(i, o)): Promise<CalendarFeed | TabulaProblem> {
  let body: string;
  try {
    // A signed-out request is sent on to the sign-in page. It is not followed there.
    const r = await fetchFn(tabulaUrl(today), {
      credentials: 'include',
      redirect: 'manual',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(LIMIT_MS),
    });
    if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403) return 'signed-out';
    if (!r.ok) return 'down';
    body = await r.text();
  } catch {
    return typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'down';
  }
  if (/^\s*</.test(body)) return 'signed-out'; // a web page: the sign-in form
  try {
    if (body.length > MAX_CHARS) return 'unreadable';
    const feed = calendarFromTabula(JSON.parse(body), { today });
    return feed.eventCount ? feed : 'empty';
  } catch {
    return 'unreadable';
  }
}

let view: TabulaView = { busy: false };
/** Tabula was opened to sign in, and how many tries are left for coming back from it. */
let opened = false;
let waiting = 0;
const listeners = new Set<() => void>();
function set(next: TabulaView): void {
  view = next;
  listeners.forEach((l) => l());
}
export const useTabula = (): TabulaView =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => view,
  );

export const tabulaFeed = (s: Pick<AppState, 'calendars'>): CalendarFeed | undefined => s.calendars?.find((c) => c.id === TABULA_FEED_ID);

export function classCount(feed: CalendarFeed): string {
  const n = feed.classes?.length ?? 0;
  return `${n} ${n === 1 ? 'class' : 'classes'}`;
}

async function read(quiet: boolean): Promise<void> {
  if (view.busy) return;
  const today = todayFn();
  try {
    localStorage.setItem(TRIED_KEY, today);
  } catch {
    /* only saves a request */
  }
  set({ ...view, busy: true });
  const got = await fetchTimetable(today);
  if (typeof got === 'string') {
    set({ busy: false, problem: got, ...(got === 'signed-out' && opened ? { stillNo: true } : {}) });
    return;
  }
  opened = false;
  waiting = 0;
  const prev = snapshotCalendars();
  mutate((s) => withCalendars(s, [...(s.calendars ?? []).filter((c) => c.id !== TABULA_FEED_ID), got]));
  set({ busy: false });
  if (!quiet) toast(`Tabula: ${classCount(got)} read`, { label: 'Undo', run: () => restoreCalendars(prev) }, 6000);
}

/** From a click only: the browser asks whether Catch-up may use tabula.warwick.ac.uk. Later it is already allowed, and says yes at once. */
export async function connectTabula(): Promise<void> {
  const ok = await chrome.permissions.request({ origins: TABULA_ORIGINS }).catch(() => false);
  if (ok) await read(false);
}

/** Opens Tabula in a tab to sign in. Coming back to Catch-up tries again. */
export function signInToTabula(): void {
  opened = true;
  waiting = RETRIES;
  openExternal(TABULA_PAGE);
}

export async function disconnectTabula(): Promise<void> {
  const prev = snapshotCalendars();
  opened = false;
  waiting = 0;
  mutate((s) => withCalendars(s, (s.calendars ?? []).filter((c) => c.id !== TABULA_FEED_ID)));
  set({ busy: false });
  toast('Tabula disconnected. Its classes no longer count.', { label: 'Undo', run: () => restoreCalendars(prev) }, 6000);
  await chrome.permissions.remove({ origins: TABULA_ORIGINS }).catch(() => false);
}

/** Once a day, if it is connected and still allowed. */
async function daily(): Promise<void> {
  if (!tabulaFeed(getState()) || localStorage.getItem(TRIED_KEY) === todayFn()) return;
  if (await chrome.permissions.contains({ origins: TABULA_ORIGINS }).catch(() => false)) await read(true);
}

export function startTabulaEffects(): (() => void) | undefined {
  if (!canReadTabula()) return;
  const back = () => {
    if (document.visibilityState !== 'visible') return;
    if (waiting > 0 && !view.busy) {
      waiting--;
      void read(false);
    } else void daily();
  };
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', back);
  void daily();
  return () => {
    window.removeEventListener('focus', back);
    document.removeEventListener('visibilitychange', back);
  };
}

/** Test helper. */
export function _resetTabula(): void {
  opened = false;
  waiting = 0;
  set({ busy: false });
}
