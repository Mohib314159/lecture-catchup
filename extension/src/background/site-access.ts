/**
 * Store copy only: the manifest names no site, so nothing runs on Moodle or Echo360 until you connect it. Once a site is
 * allowed, the same page scripts the folder copy has in its manifest are registered for it; taken away, they go again.
 */
import { SITE_ORIGINS, type SiteName } from '../../../core/src/edition';

type Script = chrome.scripting.RegisteredContentScript;
/** content_scripts of extension/manifest.json, filled in by build.mjs. */
declare const __LC_SCRIPTS__: { matches: string[]; js: string[]; run_at?: string; all_frames?: boolean }[] | undefined;
const listed = () => (typeof __LC_SCRIPTS__ === 'undefined' ? [] : __LC_SCRIPTS__);

/** The scripts of one site, with a steady id each. */
export function scriptsFor(site: SiteName, all = listed()): Script[] {
  const mine = new Set(SITE_ORIGINS[site]);
  return all
    .filter((s) => s.matches.some((m) => mine.has(m)))
    .map((s) => ({
      id: `${site}:${s.js.join('+')}`,
      matches: s.matches.filter((m) => mine.has(m)),
      js: s.js,
      runAt: (s.run_at ?? 'document_idle') as Script['runAt'],
      allFrames: s.all_frames === true,
      persistAcrossSessions: true,
    }));
}

async function sync(): Promise<void> {
  const have = new Set((await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id));
  for (const site of Object.keys(SITE_ORIGINS) as SiteName[]) {
    const allowed = await chrome.permissions.contains({ origins: SITE_ORIGINS[site] });
    const want = scriptsFor(site);
    const add = want.filter((s) => !have.has(s.id));
    const drop = want.filter((s) => have.has(s.id)).map((s) => s.id);
    if (allowed && add.length) await chrome.scripting.registerContentScripts(add);
    if (!allowed && drop.length) await chrome.scripting.unregisterContentScripts({ ids: drop });
  }
}

let chain: Promise<void> = Promise.resolve();
/** One at a time: registering the same script twice is an error. */
export function syncSiteScripts(): Promise<void> {
  chain = chain.then(sync, sync);
  return chain;
}

export function installSiteAccess(): void {
  const again = () => void syncSiteScripts().catch((e) => console.warn('[Catch-up] could not set up the page scripts:', e));
  chrome.permissions.onAdded.addListener(again);
  chrome.permissions.onRemoved.addListener(again);
  // An update of the extension forgets registered scripts.
  chrome.runtime.onInstalled.addListener(again);
  chrome.runtime.onStartup.addListener(again);
}
