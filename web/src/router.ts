/**
 * Tiny hash router: #/today, #/plan, #/backlog, #/insights, #/settings, #/library, #/notes,
 * #/inbox, #/search, #/revisit, #/welcome, the sheet workspace #/sheet/<sheetId>, exam priorities
 * #/exam/<moduleId>, one lecture's transcript #/transcript/<lectureId> the damage report #/damage
 * and the ways out of it #/cooked, the recap of a week, month or term #/recap. Default 'today'.
 * Anything after the route name is the route's param (e.g. the sheet id), readable with useRouteParam().
 */
import { useSyncExternalStore } from 'react';
import { replaceHash } from './state/viewState';

export type Route =
  | 'today'
  | 'plan'
  | 'backlog'
  | 'insights'
  | 'settings'
  | 'library'
  | 'notes'
  | 'inbox'
  | 'search'
  | 'sheet'
  | 'revisit'
  | 'exam'
  | 'transcript'
  | 'welcome'
  | 'damage'
  | 'cooked'
  | 'recap';
export const ROUTES: Route[] = ['today', 'plan', 'backlog', 'insights', 'settings', 'library', 'notes', 'inbox', 'search', 'sheet', 'revisit', 'exam', 'transcript', 'welcome', 'damage', 'cooked', 'recap'];

function parts(): string[] {
  if (typeof location === 'undefined') return [];
  return location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
}

function read(): Route {
  const h = parts()[0] as Route;
  return ROUTES.includes(h) ? h : 'today';
}

function readParam(): string | undefined {
  const p = parts().slice(1).join('/');
  if (!p) return undefined;
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

/** Query string after '?' in the hash, e.g. #/search?q=normal%20subgroup */
function readQuery(): string {
  if (typeof location === 'undefined') return '';
  const i = location.hash.indexOf('?');
  return i < 0 ? '' : location.hash.slice(i + 1);
}

// One listener for the whole app. With one each, the browser lets React render between them, so a screen that is
// about to close could see the next screen's address as its own.
const listeners = new Set<() => void>();
const notify = () => [...listeners].forEach((cb) => cb());

function subscribe(cb: () => void) {
  if (!listeners.size) window.addEventListener('hashchange', notify);
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
    if (!listeners.size) window.removeEventListener('hashchange', notify);
  };
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, read, () => 'today' as Route);
}

export function useRouteParam(): string | undefined {
  return useSyncExternalStore(subscribe, readParam, () => undefined);
}

export function useRouteQuery(): URLSearchParams {
  const q = useSyncExternalStore(subscribe, readQuery, () => '');
  return new URLSearchParams(q);
}

export function navigate(route: Route, param?: string, query?: Record<string, string>) {
  const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
  const target = `/${route}${param ? `/${encodeURIComponent(param)}` : ''}${qs}`;
  if (location.hash === `#${target}`) return;
  // Sheet to sheet does not stack: Back still returns to the screen the first one was opened from.
  if (route === 'sheet' && read() === 'sheet') replaceHash(`#${target}`);
  else location.hash = target;
}

export function currentRoute(): Route {
  return read();
}
