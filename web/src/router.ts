/** Tiny hash router: #/today, #/plan, #/backlog, #/insights, #/settings. Default 'today'. */
import { useSyncExternalStore } from 'react';

export type Route = 'today' | 'plan' | 'backlog' | 'insights' | 'settings';
export const ROUTES: Route[] = ['today', 'plan', 'backlog', 'insights', 'settings'];

function read(): Route {
  if (typeof location === 'undefined') return 'today';
  const h = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] as Route;
  return ROUTES.includes(h) ? h : 'today';
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, read, () => 'today' as Route);
}

export function navigate(route: Route) {
  if (read() === route && location.hash) return;
  location.hash = `/${route}`;
}

export function currentRoute(): Route {
  return read();
}
