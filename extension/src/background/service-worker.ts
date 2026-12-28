/**
 * Adapted from echo360-speed-control by WeiChongDevelops, MIT licence, https://github.com/WeiChongDevelops/echo360-speed-control
 * Catch-up additions: tab-url relay, and the workspace manager (app window, study window, helper
 * window, Echo refresh) which lives in ./router.ts and ./workspace.ts and is registered below.
 */
/**
 * Service worker for handling communication between popup and content scripts
 */
import { installWorkspace } from './router';
import { speedStore } from '../lib/speed-store';

// Workspace listeners (app/study/helper windows, navigation, background sites). Registered first,
// at the top level, so MV3 delivers events that woke the worker.
installWorkspace();

interface RuntimeMessage {
  action?: string;
  type?: string;
  speed?: number;
  tabId?: number;
  savedSecondsDelta?: number;
  claimedWallSeconds?: number;
}

// Serializes time-saved aggregation so interleaved read-modify-writes never
// lose an update (ADR-4). Reset on SW restart is harmless: a fresh instance
// simply starts an empty chain.
let aggregationChain: Promise<void> = Promise.resolve();

// M6: Migrate legacy speed_<hostname> keys to canonical speed_echo360.
// Runs on both 'install' and 'update' to be idempotent.
// After an update, forget the Echo refresh cooldown so the next app launch re-reads every class list
// with the new reader (old snapshots may lack what the update reads).
chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'update' || d.reason === 'install') void chrome.storage.local.remove('lc:workspaceMeta').catch(() => undefined);
});

chrome.runtime.onInstalled.addListener(async (_details: chrome.runtime.InstalledDetails) => {
  try {
    const all = await speedStore().get(null);

    const legacyKeys = Object.keys(all).filter(
      k => k.startsWith('speed_') && k !== 'speed_echo360'
    );

    const canonicalAlreadyPresent = typeof all['speed_echo360'] === 'number';

    if (canonicalAlreadyPresent) {
      if (legacyKeys.length > 0) {
        console.log(`[Catch-up] Removing ${legacyKeys.length} stale legacy speed key(s).`);
        await speedStore().remove(legacyKeys);
      }
      return;
    }

    if (legacyKeys.length === 0) {
      return;
    }

    const candidates = legacyKeys
      .map(k => ({ key: k, value: typeof all[k] === 'number' ? (all[k] as number) : Number(all[k]) }))
      .filter(c => Number.isFinite(c.value))
      .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));

    if (candidates.length === 0) {
      console.warn('[Catch-up] Found legacy speed keys but none parseable. Skipping migration.');
      return;
    }

    const winner = candidates[0];
    console.log(
      `[Catch-up] Migrating ${legacyKeys.length} legacy speed key(s); ` +
      `selected ${winner.value} from ${winner.key}.`
    );

    await speedStore().set({ 'speed_echo360': winner.value });
    await speedStore().remove(legacyKeys);
  } catch (err) {
    console.warn('[Catch-up] Migration failed:', err);
  }
});

// Relay speed change messages to all connected popups
chrome.runtime.onMessage.addListener((request: RuntimeMessage, sender, sendResponse) => {
  if (request.type === 'lc/tab-url') {
    sendResponse({ url: sender.tab?.url });
    return false;
  }
  // 'lc/open-dashboard' and the other workspace messages are handled in ./router.ts.
  if (request.action === 'speedChanged') {
    // Broadcast to all extension views (including popup)
    chrome.runtime.sendMessage({
      action: 'updateSpeed',
      speed: request.speed,
      tabId: sender.tab?.id
    });
  }
  if (request.action === 'timeSavedDelta') {
    const tabId = sender.tab?.id;
    const frameId = sender.frameId;
    aggregationChain = aggregationChain.then(async () => {
      if (tabId === undefined || frameId === undefined) {
        console.warn('[Catch-up] Dropped time-saved delta without tab or frame metadata; sender is not a content script.');
        return;
      }
      const delta = request.savedSecondsDelta;
      if (typeof delta !== 'number' || !Number.isFinite(delta) || delta <= 0) {
        // The SW is the sole writer of totalTimeSavedSeconds; a NaN write would
        // poison the total permanently (there is no reset UI).
        console.warn(`[Catch-up] Dropped time-saved delta with invalid savedSecondsDelta: ${String(delta)}.`);
        return;
      }
      const key = `timeSavedSource_${tabId}`;
      const sess = await chrome.storage.session.get(key);
      const src = sess[key] as { frameId: number; lastAcceptedAt: number } | undefined;
      const now = Date.now();
      if (src && src.frameId !== frameId && now - src.lastAcceptedAt < 30000) {
        // D4: one accepted producer per tab; takeover only after 30 s of silence.
        console.warn(`[Catch-up] Rejected time-saved delta from tab ${tabId} frame ${frameId}: frame ${src.frameId} is the active source.`);
        return;
      }
      const cur = await chrome.storage.local.get('totalTimeSavedSeconds');
      const total = (typeof cur.totalTimeSavedSeconds === 'number' ? cur.totalTimeSavedSeconds : 0)
                    + delta;
      await chrome.storage.local.set({ totalTimeSavedSeconds: total });
      // Arbitration commits only AFTER the total write succeeds, so a failed
      // aggregation never locks a healthy frame out for 30 s.
      await chrome.storage.session.set({ [key]: { frameId, lastAcceptedAt: now } });
    }).catch(err => {
      // Catch keeps the chain alive for the next delta.
      console.warn('[Catch-up] Time-saved aggregation failed:', err);
    });
    aggregationChain.finally(() => sendResponse({ ok: true }));
    return true; // async sendResponse (QUAL-001)
  }
});
