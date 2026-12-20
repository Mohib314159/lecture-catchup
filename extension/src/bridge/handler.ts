/**
 * Bridge between the hosted website and the extension's chrome.storage.
 * Runs as a content script on the website; talks to the page over window.postMessage.
 * All logic lives here (with injectable dependencies) so it can be unit tested.
 */
import type { AppState, ExtensionData, STORAGE_KEYS as StorageKeys } from '@core';

// Literal copy of core's STORAGE_KEYS (no runtime @core import, so tests need no alias); the type check keeps them in sync.
const STORAGE_KEYS = {
  state: 'lc:state',
  echoSections: 'lc:echoSections',
  watch: 'lc:watch',
  moodle: 'lc:moodle',
  echoCourseMap: 'lc:echoCourseMap',
} as const satisfies Partial<typeof StorageKeys>;

export const PAGE_TAG = 'lc-page';
export const EXT_TAG = 'lc-ext';
export const MOODLE_SYNC_URL = 'https://moodle.warwick.ac.uk/my/#lc-sync';

export interface BridgeDeps {
  win: Window;
  doc: Document;
  storage: {
    get(keys: string[]): Promise<Record<string, any>>;
    set(items: Record<string, any>): Promise<void>;
  };
  onChanged: {
    addListener(cb: (changes: Record<string, unknown>, area: string) => void): void;
  };
  open(url: string): void;
}

const WATCHED_KEYS: string[] = [STORAGE_KEYS.echoSections, STORAGE_KEYS.watch, STORAGE_KEYS.moodle, STORAGE_KEYS.echoCourseMap, STORAGE_KEYS.state];

/** Minimal structural check for an AppState coming from the page. */
export function isValidState(s: unknown): s is AppState {
  const x = s as any;
  return (
    !!x &&
    typeof x === 'object' &&
    // Schema versions 1..3 (core SCHEMA_VERSION); the app migrates on load.
    typeof x.version === 'number' &&
    x.version >= 1 &&
    x.version <= 3 &&
    Array.isArray(x.modules) &&
    Array.isArray(x.lectures) &&
    Array.isArray(x.sheets) &&
    Array.isArray(x.sessions) &&
    !!x.availability &&
    typeof x.availability === 'object' &&
    !!x.settings &&
    typeof x.settings === 'object' &&
    typeof x.updatedAt === 'string' &&
    !Number.isNaN(Date.parse(x.updatedAt))
  );
}

const time = (iso: unknown) => (typeof iso === 'string' ? Date.parse(iso) : NaN);

export function installBridge(deps: BridgeDeps): { ready: Promise<boolean> } {
  const { win, doc, storage } = deps;
  let enabled = false;

  const post = (msg: Record<string, unknown>) => win.postMessage({ source: EXT_TAG, ...msg }, win.location.origin);

  async function sendData() {
    const got = await storage.get(WATCHED_KEYS);
    const ext: ExtensionData = {
      echoSections: got[STORAGE_KEYS.echoSections] ?? {},
      watch: got[STORAGE_KEYS.watch] ?? {},
      moodle: got[STORAGE_KEYS.moodle],
      echoCourseMap: got[STORAGE_KEYS.echoCourseMap] ?? {},
    };
    post({ type: 'data', ext, state: got[STORAGE_KEYS.state] ?? null });
  }

  async function writeState(incoming: unknown) {
    if (!isValidState(incoming)) return;
    // A copy dated in the future would win every later "newer" comparison and lock out real saves.
    if (time(incoming.updatedAt) > Date.now() + 5 * 60_000) return;
    const got = await storage.get([STORAGE_KEYS.state]);
    const stored = got[STORAGE_KEYS.state] as AppState | undefined;
    const storedT = time(stored?.updatedAt);
    if (stored && !Number.isNaN(storedT) && time(incoming.updatedAt) <= storedT) return;
    await storage.set({ [STORAGE_KEYS.state]: incoming });
  }

  function onMessage(ev: MessageEvent) {
    if (!enabled) return;
    if (ev.source !== win || ev.origin !== win.location.origin) return;
    const d = ev.data as any;
    if (!d || typeof d !== 'object' || d.source !== PAGE_TAG) return;
    switch (d.type) {
      case 'hello':
        void sendData();
        break;
      case 'state':
        void writeState(d.state);
        break;
      case 'open-moodle-sync':
        deps.open(MOODLE_SYNC_URL);
        break;
    }
  }

  const ready = new Promise<boolean>((resolve) => {
    const enable = () => {
      if (!doc.querySelector('meta[name="catch-up-app"]')) return resolve(false);
      enabled = true;
      win.addEventListener('message', onMessage);
      deps.onChanged.addListener((changes, area) => {
        if (area === 'local' && WATCHED_KEYS.some((k) => k in changes)) void sendData();
      });
      resolve(true);
    };
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', enable, { once: true });
    else enable();
  });
  return { ready };
}
