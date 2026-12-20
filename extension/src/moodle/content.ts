import { STORAGE_KEYS } from '@core';
import { installMoodleProxy } from './proxy';
import { LAST_SYNC_KEY, SYNC_INTERVAL_MS, runSync, showToast } from './sync';

async function main() {
  const forced = location.hash.includes('lc-sync');
  const store = chrome.storage.local;
  if (!forced) {
    const last = (await store.get(LAST_SYNC_KEY))[LAST_SYNC_KEY];
    if (typeof last === 'number' && Date.now() - last < SYNC_INTERVAL_MS) return;
  }
  const r = await runSync({
    doc: document,
    origin: location.origin,
    fetchFn: window.fetch.bind(window),
    storage: store,
    keys: { moodle: STORAGE_KEYS.moodle, diagnostics: STORAGE_KEYS.diagnostics, state: STORAGE_KEYS.state },
  });
  if (forced && r) {
    showToast(document, `Catch-up: imported ${r.courses} courses, ${r.sheets} sheets, ${r.deadlines} deadlines`);
  }
}

// Answer the extension's pings and same-origin fetch requests (works on every Moodle page, not just the importer's).
installMoodleProxy();

main().catch(() => { /* never throw into the page */ });
