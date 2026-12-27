/**
 * Which sites Catch-up may use. The folder copy has them from the start. The store copy (core/src/edition.ts) asks the
 * browser for one when you press its Connect button, and does nothing on that site before then.
 */
import { useSyncExternalStore } from 'react';
import { MSG_SITE_ACCESS, SITE_ORIGINS, STORE_EDITION, type SiteName } from '@core';
import { sendToWorker } from './workspace';

const NAMES = Object.keys(SITE_ORIGINS) as SiteName[];
let allowed: Readonly<Record<SiteName, boolean>> = { moodle: !STORE_EDITION, echo: !STORE_EDITION };
const listeners = new Set<() => void>();

export const siteAllowed = (site: SiteName): boolean => allowed[site];

async function read(): Promise<void> {
  if (!STORE_EDITION || typeof chrome === 'undefined' || !chrome.permissions) return;
  const got = await Promise.all(NAMES.map((n) => chrome.permissions.contains({ origins: SITE_ORIGINS[n] }).catch(() => false)));
  const next = Object.fromEntries(NAMES.map((n, i) => [n, got[i]])) as Record<SiteName, boolean>;
  if (NAMES.every((n) => next[n] === allowed[n])) return;
  allowed = next;
  listeners.forEach((l) => l());
}

let watching = false;
/** Told when a site is allowed, or not any more. */
export function onSiteAccess(cb: () => void): () => void {
  if (!watching && STORE_EDITION && typeof chrome !== 'undefined' && chrome.permissions) {
    watching = true;
    chrome.permissions.onAdded.addListener(() => void read());
    chrome.permissions.onRemoved.addListener(() => void read());
    void read();
  }
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export const useSiteAccess = (): Readonly<Record<SiteName, boolean>> => useSyncExternalStore(onSiteAccess, () => allowed);

/** Only from a click: the browser shows its own question. True once the site is allowed and its page scripts are in place. */
export async function askForSite(site: SiteName): Promise<boolean> {
  if (!STORE_EDITION) return true;
  const ok = await chrome.permissions.request({ origins: SITE_ORIGINS[site] }).catch(() => false);
  if (!ok) return false;
  await read();
  await sendToWorker({ type: MSG_SITE_ACCESS });
  return true;
}
