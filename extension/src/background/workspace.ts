/**
 * Workspace manager: THE app window, the single study window, the minimised helper window and the
 * work popups. All state lives in chrome.storage.session (STORAGE_KEYS.workspace, mirrored to
 * chrome.storage.local for the app), never only in memory: MV3 workers restart at any time.
 *
 * Rule: only windows/tabs in the registry are ever closed, navigated, minimised or moved.
 * The user's own windows and tabs are never touched.
 */
// Relative core imports (not @core) so vitest resolves them without an alias.
import { STORAGE_KEYS, type AppState, type Preferences } from '../../../core/src/types';
import { migrateState, prefsOf } from '../../../core/src/migrate';
import type { ManagedPurpose, ManagedRef, WorkspaceRegistry } from '@core/messages';
import { emptyRegistry, forgetTab, forgetWindow, ownedTabIds, parseRegistry, reconcile, sameRegistry, stillOurs, withNewTabIds, type Snapshot } from './registry';
import { isLoginUrl, samePage } from './validate';
import { planAppReturn } from './app-return';
import { MSG_APP_NAVIGATE } from '../../../core/src/messages';
import { within } from '../../../core/src/limit';
import { STORE_EDITION } from '../../../core/src/edition';

export const APP_PATH = 'app/index.html';
export const appUrl = (): string => chrome.runtime.getURL(APP_PATH);
const KEY = STORAGE_KEYS.workspace;

/* --------------------------------- state readers --------------------------------- */

/** lc:state, migrated; null if absent or unreadable. The worker only reads it, never writes it. */
export async function readState(): Promise<AppState | null> {
  try {
    const got = await chrome.storage.local.get(STORAGE_KEYS.state);
    return got[STORAGE_KEYS.state] ? migrateState(got[STORAGE_KEYS.state]) : null;
  } catch {
    return null;
  }
}

export async function readPrefs(): Promise<Preferences> {
  const s = await readState();
  return prefsOf(s ?? {});
}

/* ----------------------------------- registry ----------------------------------- */

let chain: Promise<unknown> = Promise.resolve();

/** The longest one job may keep the next one waiting. They normally take well under a second. */
export const JOB_LIMIT_MS = 10_000;

/**
 * Run registry operations one at a time (within this worker instance). Never nest calls.
 * A job that never finishes (a browser call that never answers) gives up its turn after JOB_LIMIT_MS; before that
 * limit it blocked every button that opens something until the extension was reloaded.
 */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const before = chain;
  const p = before.then(fn);
  const settled = p.then(() => undefined, () => undefined);
  chain = before.then(() => within(settled, JOB_LIMIT_MS, undefined));
  return p;
}

async function snapshot(): Promise<Snapshot> {
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal', 'popup', 'panel', 'app', 'devtools'] });
  const snap: Snapshot = { tabs: [], windows: [] };
  for (const w of wins) {
    if (w.id === undefined) continue;
    snap.windows.push({ id: w.id, type: w.type });
    for (const t of w.tabs ?? []) if (t.id !== undefined) snap.tabs.push({ id: t.id, windowId: w.id, url: t.url || t.pendingUrl }); // url is '' until the page has started to load
  }
  return snap;
}

/** Tabs the browser gave a new id (see withNewTabIds), old to new. Noted at once, before any job that is waiting looks at the tabs. */
const renamed = new Map<number, number>();

/** What this run of the browser recorded; undefined when nothing was yet (it started, or Catch-up was restarted). */
async function loadSession(): Promise<WorkspaceRegistry | undefined> {
  const kept = (await chrome.storage.session.get(KEY))[KEY];
  return kept ? parseRegistry(kept) : undefined;
}

async function loadRaw(): Promise<WorkspaceRegistry> {
  return (await loadSession().catch(() => undefined)) ?? emptyRegistry();
}

/** The browser has just started, so the copy on disk is about windows that are gone. */
let browserStarted = false;
let noteStart: () => void = () => undefined;
const startNoted = new Promise<void>((r) => (noteStart = r));
/** How long to wait for the browser to say that it has just started. */
export const START_WAIT_MS = 1_000;
/** What was taken from disk, in case the browser says so later than that. */
let fromDisk: WorkspaceRegistry | undefined;

/**
 * The session copy goes when Catch-up is restarted or updated, but its windows stay open. The copy on disk still names
 * them. It is used once, by the first job, and only for what is certainly ours (see stillOurs).
 */
async function loadDisk(): Promise<WorkspaceRegistry> {
  const kept = withNewTabIds(parseRegistry((await chrome.storage.local.get(KEY))[KEY]), renamed);
  if (!ownedTabIds(kept).size) return emptyRegistry();
  await within(startNoted, START_WAIT_MS, undefined);
  const ours = stillOurs(kept, await snapshot());
  if (browserStarted) return emptyRegistry();
  return (fromDisk = ours);
}

function onBrowserStart(): void {
  browserStarted = true;
  noteStart();
  // Saves the registry of this run, over the one on disk.
  void withRegistry(async (reg) => {
    if (!fromDisk) return;
    for (const id of ownedTabIds(fromDisk)) replace(reg, forgetTab(reg, id));
    if (fromDisk.helper) replace(reg, forgetWindow(reg, fromDisk.helper.windowId));
    fromDisk = undefined;
  }).catch(() => undefined);
}

async function save(reg: WorkspaceRegistry): Promise<void> {
  reg.updatedAt = new Date().toISOString();
  await chrome.storage.session.set({ [KEY]: reg });
  await chrome.storage.local.set({ [KEY]: reg });
}

function replace(target: WorkspaceRegistry, next: WorkspaceRegistry): void {
  for (const k of Object.keys(target) as (keyof WorkspaceRegistry)[]) delete target[k];
  Object.assign(target, next);
}

/**
 * Load the registry, reconcile it against the live windows/tabs, let `fn` change it in place,
 * and save it if anything changed.
 */
export function withRegistry<T>(fn: (reg: WorkspaceRegistry) => Promise<T>): Promise<T> {
  return serial(async () => {
    const began = Date.now();
    const known = await loadSession().catch(emptyRegistry);
    const before = known ?? (await loadDisk().catch(emptyRegistry));
    const snap = await snapshot();
    const reg = reconcile(withNewTabIds(before, renamed), snap, appUrl());
    try {
      return await fn(reg);
    } finally {
      // A job that lost its turn must not write over what later ones recorded.
      if (Date.now() - began < JOB_LIMIT_MS && (!known || !sameRegistry(before, reg))) await save(reg).catch(() => undefined);
    }
  });
}

/** Read-only view of the registry (no lock, no reconcile). */
export const peekRegistry = loadRaw;

/* ------------------------------------ windows ------------------------------------ */

type ShowState = 'maximized' | 'fullscreen';

async function focusWindow(windowId: number, restore: ShowState = 'maximized'): Promise<void> {
  const w = await chrome.windows.get(windowId);
  const upd: chrome.windows.UpdateInfo = { focused: true };
  // Only restore a minimised window; a size the user chose (snapped, resized) is kept.
  if (w.state === 'minimized') upd.state = restore;
  await chrome.windows.update(windowId, upd);
}

async function ensureFullscreen(windowId: number): Promise<void> {
  const w = await chrome.windows.get(windowId).catch(() => undefined);
  if (!w || w.state === 'fullscreen') return;
  try {
    await chrome.windows.update(windowId, { state: 'fullscreen', focused: true });
  } catch {
    // Some platforms refuse fullscreen straight from minimised: go through normal first.
    await chrome.windows.update(windowId, { state: 'normal' }).catch(() => undefined);
    await chrome.windows.update(windowId, { state: 'fullscreen', focused: true }).catch(() => undefined);
  }
}

export async function minimizeWindow(windowId: number): Promise<void> {
  try {
    await chrome.windows.update(windowId, { state: 'minimized' });
  } catch {
    // Some platforms refuse minimising straight from fullscreen.
    await chrome.windows.update(windowId, { state: 'normal' }).catch(() => undefined);
    await chrome.windows.update(windowId, { state: 'minimized' }).catch(() => undefined);
  }
}

async function setTabUrl(tabId: number, url: string, opts: { active?: boolean } = {}): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  const cur = tab.url || tab.pendingUrl;
  if (cur === url) {
    if (opts.active) await chrome.tabs.update(tabId, { active: true });
    return;
  }
  await chrome.tabs.update(tabId, { url, ...(opts.active ? { active: true } : {}) });
}

function firstTab(w: chrome.windows.Window | undefined): ManagedRef {
  const tabId = w?.tabs?.[0]?.id;
  if (w?.id === undefined || tabId === undefined) throw new Error('window was not created');
  return { windowId: w.id, tabId };
}

/**
 * Focus THE app window and tab (restoring it only if minimised), or create it when it is gone.
 * Optionally show `hash`: the app page is asked to navigate IN PLACE (MSG_APP_NAVIGATE), so it never
 * reloads; the tab URL is only changed (fragment only) when the page does not answer.
 */
export async function ensureApp(reg: WorkspaceRegistry, hash?: string): Promise<ManagedRef> {
  if (reg.app) {
    try {
      const [win, tab] = await Promise.all([chrome.windows.get(reg.app.windowId), chrome.tabs.get(reg.app.tabId)]);
      const plan = planAppReturn({ appAlive: true, windowState: win.state, hash, tabUrl: tab.url || tab.pendingUrl, appBase: appUrl() });
      const upd: chrome.windows.UpdateInfo = { focused: true };
      if (plan.restore) upd.state = 'maximized';
      await chrome.windows.update(reg.app.windowId, upd);
      if (!tab.active) await chrome.tabs.update(reg.app.tabId, { active: true });
      if (plan.routeInPlace && hash !== undefined) {
        const answered = await routeAppInPlace(reg.app.tabId, hash);
        if (!answered && plan.fallbackUrl) await setTabUrl(reg.app.tabId, plan.fallbackUrl);
      }
      return reg.app;
    } catch {
      delete reg.app; // vanished between reconcile and now: create a new one below
    }
  }
  const w = await chrome.windows.create({ url: appUrl() + (hash ?? ''), type: 'popup', state: 'maximized', focused: true });
  reg.app = firstTab(w);
  return reg.app;
}

/** Ask the app page to show `hash` without reloading. False when nothing answered (page not loaded yet / older build). */
async function routeAppInPlace(tabId: number, hash: string): Promise<boolean> {
  try {
    // The page may be asleep; ensureApp then sets its address instead.
    const res = (await within(chrome.tabs.sendMessage(tabId, { type: MSG_APP_NAVIGATE, hash }), 2500, undefined)) as { ok?: boolean } | undefined;
    return res?.ok === true;
  } catch {
    return false;
  }
}

/** Open the app window; if a popup cannot be created, fall back to a normal tab. */
export function openApp(hash?: string): Promise<{ ok: boolean; fallback?: 'tab' }> {
  return withRegistry(async (reg) => {
    try {
      await ensureApp(reg, hash);
      return { ok: true };
    } catch {
      await chrome.tabs.create({ url: appUrl() + (hash ?? ''), active: true });
      return { ok: true, fallback: 'tab' as const };
    }
  });
}

/** Load a lecture in THE study window (reused), maximised or fullscreen. Falls back to a normal tab. */
export async function openStudy(reg: WorkspaceRegistry, url: string, lectureId: string | undefined): Promise<{ ok: boolean; fallback?: 'tab' }> {
  const prefs = await readPrefs();
  // Until the app has saved the new default once, treat full screen as on (the default since 0.2.5).
  const show: ShowState = prefs.desktop.studyFullscreen || !prefs.fullscreenDefaultApplied ? 'fullscreen' : 'maximized';
  if (reg.study) {
    try {
      const tab = await chrome.tabs.get(reg.study.tabId);
      if (!samePage(tab.url || tab.pendingUrl, url)) await chrome.tabs.update(reg.study.tabId, { url, active: true });
      await focusWindow(reg.study.windowId, show);
      // Full screen every time a lecture is opened, even if the window was taken out of it.
      if (show === 'fullscreen') await ensureFullscreen(reg.study.windowId);
      reg.study = { ...reg.study, ...(lectureId ? { lectureId } : {}) };
      return { ok: true };
    } catch {
      delete reg.study; // vanished between reconcile and now: create a new one below
    }
  }
  try {
    const w = await chrome.windows.create({ url, type: 'popup', state: show, focused: true });
    reg.study = { ...firstTab(w), ...(lectureId ? { lectureId } : {}) };
    return { ok: true };
  } catch {
    await chrome.tabs.create({ url, active: true });
    return { ok: true, fallback: 'tab' };
  }
}

/* --------------------------------- helper window --------------------------------- */

async function createHelperWindow(urls: string[]): Promise<chrome.windows.Window> {
  const list = urls.length ? urls : ['about:blank'];
  if (STORE_EDITION) {
    // Never a window that nobody can see: it is there because Sign in was pressed, and closes when that is done.
    const shown = await chrome.windows.create({ url: list, type: 'popup', focused: true, ...WORK_SIZE });
    if (shown?.id === undefined) throw new Error('sign-in window was not created');
    return shown;
  }
  let w: chrome.windows.Window | undefined;
  try {
    w = await chrome.windows.create({ url: list, type: 'normal', state: 'minimized', focused: false });
  } catch {
    w = await chrome.windows.create({ url: list, type: 'normal', focused: false });
  }
  if (w?.id === undefined) throw new Error('helper window was not created');
  if (w.state !== 'minimized') await minimizeWindow(w.id);
  keepMinimized(w.id);
  return w;
}

/**
 * Some Chromium builds report a window created minimised and unfocused as such, then show and
 * focus it anyway ~0.4 s later (seen in headless Chromium). Check twice shortly after and minimise
 * it again, unless we were asked to show it (Sign in) in the meantime.
 */
const shownOnPurpose = new Set<number>();

function keepMinimized(windowId: number): void {
  shownOnPurpose.delete(windowId);
  for (const ms of [600, 2000]) {
    setTimeout(() => {
      if (shownOnPurpose.has(windowId)) return; // the user asked to see it (Sign in)
      void chrome.windows.get(windowId).then((w) => {
        if (w.state !== 'minimized') return minimizeWindow(windowId);
      }).catch(() => undefined);
    }, ms);
  }
}

/** Make sure the helper window exists (an about:blank placeholder keeps it open if it has no tabs yet). */
export async function ensureHelperWindow(reg: WorkspaceRegistry): Promise<number> {
  if (reg.helper) return reg.helper.windowId;
  const w = await createHelperWindow([]);
  reg.helper = { windowId: w.id!, placeholderTabId: w.tabs?.[0]?.id };
  return w.id!;
}

async function dropPlaceholder(reg: WorkspaceRegistry): Promise<void> {
  const ph = reg.helper?.placeholderTabId;
  if (ph === undefined || !reg.helper) return;
  reg.helper = { windowId: reg.helper.windowId };
  await chrome.tabs.remove(ph).catch(() => undefined);
}

/** The managed helper tab for moodle/echo (created inactive in the helper window if missing). */
export async function ensureHelperTab(reg: WorkspaceRegistry, purpose: 'moodle' | 'echo', url: string, navigate: boolean): Promise<ManagedRef> {
  const existing = reg.tabs[purpose];
  if (existing) {
    if (navigate) await setTabUrl(existing.tabId, url);
    return existing;
  }
  let ref: ManagedRef;
  if (reg.helper) {
    const t = await chrome.tabs.create({ windowId: reg.helper.windowId, url, active: false });
    ref = { windowId: reg.helper.windowId, tabId: t.id! };
    await dropPlaceholder(reg);
  } else {
    const w = await createHelperWindow([url]);
    reg.helper = { windowId: w.id! };
    ref = firstTab(w);
  }
  reg.tabs[purpose] = ref;
  return ref;
}

/** Add several helper tabs at once (one window create when there is no helper yet). Returns tab ids by purpose. */
export async function addHelperTabs(reg: WorkspaceRegistry, want: { purpose: 'moodle' | 'echo'; url: string }[]): Promise<void> {
  const missing = want.filter((x) => !reg.tabs[x.purpose]);
  if (!missing.length) return;
  if (!reg.helper) {
    const w = await createHelperWindow(missing.map((m) => m.url));
    reg.helper = { windowId: w.id! };
    missing.forEach((m, i) => {
      const id = w.tabs?.[i]?.id;
      if (id !== undefined) reg.tabs[m.purpose] = { windowId: w.id!, tabId: id };
    });
    return;
  }
  for (const m of missing) await ensureHelperTab(reg, m.purpose, m.url, false);
}

/**
 * The managed Moodle helper tab, pointed at `url` for a session warm-up. Reuses the tab; reloads it
 * only while the helper window is minimised (a page the user is reading is never reloaded) or when it
 * is not on Moodle any more. `hidden` says whether the helper window is currently minimised.
 */
export function openMoodleHelper(url: string): Promise<ManagedRef & { hidden: boolean }> {
  return withRegistry(async (reg) => {
    const existing = reg.tabs.moodle;
    if (existing) {
      const win = await chrome.windows.get(existing.windowId).catch(() => undefined);
      const tab = await chrome.tabs.get(existing.tabId).catch(() => undefined);
      if (win && tab) {
        const hidden = win.state === 'minimized';
        const onMoodle = !!tab.url && new URL(tab.url).hostname === new URL(url).hostname && !isLoginUrl(tab.url);
        if (hidden || !onMoodle) await chrome.tabs.update(existing.tabId, { url });
        if (STORE_EDITION) {
          await showHelperForUser(existing); // Sign in was pressed again: the same window, in front
          return { ...existing, hidden: true };
        }
        return { ...existing, hidden };
      }
      delete reg.tabs.moodle;
    }
    const ref = await ensureHelperTab(reg, 'moodle', url, false);
    return { ...ref, hidden: true };
  });
}

/** Show the helper tab to the user (focused, normal window) so they can sign in themselves. */
export async function showHelperForUser(ref: ManagedRef): Promise<void> {
  shownOnPurpose.add(ref.windowId);
  await chrome.tabs.update(ref.tabId, { active: true }).catch(() => undefined);
  const w = await chrome.windows.get(ref.windowId).catch(() => undefined);
  if (!w) return;
  await chrome.windows
    .update(ref.windowId, { focused: true, ...(w.state === 'minimized' || w.state === 'fullscreen' ? { state: 'normal' as const } : {}) })
    .catch(() => undefined);
}

/** Put a helper window we showed for sign-in back to minimised. */
export async function hideHelper(ref: ManagedRef): Promise<void> {
  shownOnPurpose.delete(ref.windowId);
  if (STORE_EDITION) return void (await chrome.windows.remove(ref.windowId).catch(() => undefined));
  await minimizeWindow(ref.windowId).catch(() => undefined);
}

/** Open a temporary inactive tab in the helper window (Echo refresh). */
export function openRefreshTab(url: string): Promise<ManagedRef> {
  return withRegistry(async (reg) => {
    const windowId = await ensureHelperWindow(reg);
    const t = await chrome.tabs.create({ windowId, url, active: false });
    const ref = { windowId, tabId: t.id! };
    reg.refresh.push(ref);
    return ref;
  });
}

/** Close a refresh tab, but only if it is still ours (a tab the user dragged out is left alone). */
export function closeRefreshTab(ref: ManagedRef): Promise<void> {
  return withRegistry(async (reg) => {
    if (!reg.refresh.some((r) => r.tabId === ref.tabId && r.windowId === ref.windowId)) return;
    reg.refresh = reg.refresh.filter((r) => r.tabId !== ref.tabId);
    await chrome.tabs.remove(ref.tabId).catch(() => undefined);
  });
}

/** After an Echo refresh: close the helper window if all it holds is our placeholder. */
export function tidyHelper(): Promise<void> {
  return withRegistry(async (reg) => {
    if (!reg.helper || reg.refresh.length || reg.tabs.moodle || reg.tabs.echo) return;
    const tabs = await chrome.tabs.query({ windowId: reg.helper.windowId });
    const owned = ownedTabIds(reg);
    if (tabs.every((t) => t.id !== undefined && owned.has(t.id))) {
      const id = reg.helper.windowId;
      delete reg.helper;
      await chrome.windows.remove(id).catch(() => undefined);
    }
  });
}

/** Close refresh tabs left behind by a worker that stopped mid-refresh (run at worker start). */
export function closeOrphanRefreshTabs(): Promise<void> {
  return withRegistry(async (reg) => {
    if (!reg.refresh.length) return;
    const stale = reg.refresh;
    reg.refresh = [];
    for (const r of stale) await chrome.tabs.remove(r.tabId).catch(() => undefined);
  });
}

/* --------------------------------- managed tabs --------------------------------- */

const WORK_SIZE = { width: 1100, height: 900 };

/** One reusable tab per purpose: Moodle/Echo360 in the helper window (shown), ChatGPT/original in work popups. */
export function openManaged(purpose: ManagedPurpose, url: string, tooLate: () => boolean = () => false): Promise<{ ok: boolean; fallback?: 'tab'; reason?: string }> {
  return withRegistry(async (reg) => {
    if (tooLate()) return { ok: false, reason: 'too-late' };
    // Something you asked to see (a Moodle resource, an inbox item, a sign-in page) opens in the
    // view window, never in the background helper tab: session checks, syncs and Echo360 launches
    // navigate that tab and would replace your page (e.g. with the Moodle dashboard).
    const slot: ManagedPurpose = purpose === 'moodle' || purpose === 'echo' ? 'original' : purpose;
    const ref = reg.tabs[slot];
    if (ref) {
      try {
        await setTabUrl(ref.tabId, url, { active: true });
        const w = await chrome.windows.get(ref.windowId);
        await chrome.windows.update(ref.windowId, { focused: true, ...(w.state === 'minimized' ? { state: 'normal' as const } : {}) });
        return { ok: true };
      } catch {
        delete reg.tabs[slot];
      }
    }
    try {
      const w = await chrome.windows.create({ url, type: 'popup', focused: true, ...WORK_SIZE });
      reg.tabs[slot] = firstTab(w);
      return { ok: true };
    } catch {
      await chrome.tabs.create({ url, active: true });
      return { ok: true, fallback: 'tab' as const };
    }
  });
}

/* ------------------------------------ cleanup ------------------------------------ */

/** Keep the registry in step with closed tabs/windows. Ignores tabs that are not ours (cheap check first). */
export function installRegistryCleanup(): void {
  chrome.runtime.onStartup.addListener(onBrowserStart);
  chrome.tabs.onReplaced?.addListener((now, before) => {
    renamed.set(before, now);
    void (async () => {
      if (ownedTabIds(await loadRaw()).has(before)) await withRegistry(async () => undefined); // saves the new id
    })().catch(() => undefined);
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    void (async () => {
      const reg = await loadRaw();
      if (!ownedTabIds(reg).has(tabId)) return;
      await withRegistry(async (r) => replace(r, forgetTab(r, tabId)));
    })().catch(() => undefined);
  });
  chrome.windows.onRemoved.addListener((windowId) => {
    void (async () => {
      const reg = await loadRaw();
      const wins = [reg.app?.windowId, reg.study?.windowId, reg.helper?.windowId, ...Object.values(reg.tabs).map((r) => r?.windowId)];
      if (!wins.includes(windowId)) return;
      await withRegistry(async (r) => replace(r, forgetWindow(r, windowId)));
    })().catch(() => undefined);
  });
}
