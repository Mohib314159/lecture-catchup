/**
 * Pure decisions for bringing THE app window forward (overlay Back, completion-card auto-return,
 * Next task -> sheet, shortcut, launcher). The rules that make returning seamless:
 *  - an existing app window is focused, never re-created; it is only restored if minimised
 *    (any other size/state the user chose is kept);
 *  - a route change is applied IN PLACE by messaging the app page (MSG_APP_NAVIGATE), so the page
 *    never reloads and its state survives; changing the tab URL is only the fallback when the page
 *    does not answer, and then only the fragment differs;
 *  - the study window is left exactly as it is (the focused app window simply covers it), so going
 *    back to the lecture needs no restore animation and the tab keeps its position.
 */

export interface AppReturnInput {
  /** The registry's app window still exists and its tab is still the app page. */
  appAlive: boolean;
  /** chrome.windows state of the app window, when known. */
  windowState?: string;
  /** Requested route, e.g. '#/sheet/s-1'. Undefined: keep whatever the app is showing. */
  hash?: string;
  /** The app tab's current URL, when known. */
  tabUrl?: string;
  /** chrome-extension://<id>/app/index.html */
  appBase: string;
}

export interface AppReturnPlan {
  /** Create a new app window (only when none exists). */
  create: boolean;
  /** URL for a newly created window (or the tab fallback). */
  url: string;
  /** Existing window is minimised: restore it. */
  restore: boolean;
  /** Ask the app page to show `hash` in place. */
  routeInPlace: boolean;
  /** Only used when the page does not answer routeInPlace: a fragment-only URL change (no reload). */
  fallbackUrl?: string;
}

export function hashOf(url: string | undefined): string {
  if (!url) return '';
  const i = url.indexOf('#');
  return i < 0 ? '' : url.slice(i);
}

export function planAppReturn(i: AppReturnInput): AppReturnPlan {
  const url = i.appBase + (i.hash ?? '');
  if (!i.appAlive) return { create: true, url, restore: false, routeInPlace: false };
  const wants = i.hash !== undefined && i.hash !== '' && hashOf(i.tabUrl) !== i.hash;
  return {
    create: false,
    url,
    restore: i.windowState === 'minimized',
    routeInPlace: wants,
    ...(wants ? { fallbackUrl: url } : {}),
  };
}
