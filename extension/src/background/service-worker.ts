/**
 * Adapted from echo360-speed-control by WeiChongDevelops, MIT licence, https://github.com/WeiChongDevelops/echo360-speed-control
 * Catch-up additions: dashboard opening and tab-url relay.
 */
/**
 * Service worker for handling communication between popup and content scripts
 */

interface RuntimeMessage {
  action?: string;
  type?: string;
  speed?: number;
  tabId?: number;
  savedSecondsDelta?: number;
  claimedWallSeconds?: number;
}

const DASHBOARD_URL = chrome.runtime.getURL('app/index.html');

/** Focus an existing dashboard tab, or open a new one. */
async function openDashboard(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: DASHBOARD_URL + '*' });
  const existing = tabs[0];
  if (existing && existing.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined) await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: DASHBOARD_URL });
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') void openDashboard();
});

// Serializes time-saved aggregation so interleaved read-modify-writes never
// lose an update (ADR-4). Reset on SW restart is harmless: a fresh instance
// simply starts an empty chain.
let aggregationChain: Promise<void> = Promise.resolve();

// M6: Migrate legacy speed_<hostname> keys to canonical speed_echo360.
// Runs on both 'install' and 'update' to be idempotent.
chrome.runtime.onInstalled.addListener(async (_details: chrome.runtime.InstalledDetails) => {
  try {
    const all = await chrome.storage.sync.get(null);

    const legacyKeys = Object.keys(all).filter(
      k => k.startsWith('speed_') && k !== 'speed_echo360'
    );

    const canonicalAlreadyPresent = typeof all['speed_echo360'] === 'number';

    if (canonicalAlreadyPresent) {
      if (legacyKeys.length > 0) {
        console.log(`[Catch-up] Removing ${legacyKeys.length} stale legacy speed key(s).`);
        await chrome.storage.sync.remove(legacyKeys);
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

    await chrome.storage.sync.set({ 'speed_echo360': winner.value });
    await chrome.storage.sync.remove(legacyKeys);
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
  if (request.type === 'lc/open-dashboard') {
    openDashboard().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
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
