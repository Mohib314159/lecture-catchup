/**
 * THE ChatGPT window: one reusable chatgpt.com popup, tracked in the workspace registry as
 * reg.tabs.chatgpt (the same slot the older "Copy and open ChatGPT" button uses), so there is only
 * ever one. Two messages reach it:
 *  - MSG_ASSISTANT_WINDOW (app pages): open/focus, optionally showing a given chatgpt.com
 *    conversation URL, or report the URL the managed tab is on ('status').
 *  - MSG_ASSISTANT_HANDOFF (app pages and our Echo360 content script): open/focus after the sender
 *    has put the prompt or a frame on the clipboard. placement 'side' docks a compact window at the
 *    top right of the sender's window (above a full-screen lecture).
 *
 * Rules: the worker only opens chatgpt.com URLs and reads the URL of the tab it owns. It never reads
 * page content, cookies or storage, never injects scripts and never sends anything for the user.
 * The user's own windows are never moved; THE app window is resized only to dock beside it, and is
 * put back (maximised) when the ChatGPT window closes.
 */
// Relative core imports (not @core) so vitest resolves them without an alias.
import type { AssistantHandoffReply, AssistantWindowReply, ManagedRef, WorkspaceRegistry } from '../../../core/src/messages';
import { parseHttps } from './validate';
import { peekRegistry, withRegistry } from './workspace';

export const CHATGPT_HOME = 'https://chatgpt.com/';
const HOST = 'chatgpt.com';
const DOCK_KEY = 'lc:assistantDock';

/* ------------------------------------- pure ------------------------------------- */

const SEG = '[A-Za-z0-9_-]{1,120}';
const CONVERSATION_RE = new RegExp(`^/(?:g/${SEG}/)?c/${SEG}/?$`);
const ALLOWED_PATH_RE = new RegExp(`^/(?:$|c/${SEG}/?$|g/${SEG}/?$|g/${SEG}/c/${SEG}/?$)`);

/** A URL the window may be pointed at: https://chatgpt.com/ (new chat) or a chat/GPT page on chatgpt.com. Query and hash are dropped. */
export function chatGptTarget(raw: unknown): string | undefined {
  const u = parseHttps(raw);
  if (!u || u.hostname.toLowerCase() !== HOST || !ALLOWED_PATH_RE.test(u.pathname)) return undefined;
  return `https://${HOST}${u.pathname}`;
}

/** The conversation URL (https://chatgpt.com/c/<id>) of a tab URL, else undefined. */
export function conversationUrl(raw: unknown): string | undefined {
  const u = parseHttps(raw);
  if (!u || u.hostname.toLowerCase() !== HOST || !CONVERSATION_RE.test(u.pathname)) return undefined;
  return `https://${HOST}${u.pathname.replace(/\/$/, '')}`;
}

/** Same chatgpt.com page, ignoring query, hash and a trailing slash. */
function sameChatPage(a: string | undefined, b: string): boolean {
  const x = parseHttps(a);
  const y = parseHttps(b);
  return !!x && !!y && x.hostname === y.hostname && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '');
}

export interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type DockMode = 'side' | 'float' | 'compact';

export interface DockPlan {
  chat: Bounds;
  /** New bounds for THE app window when it shares the screen (only when allowed). */
  app?: Bounds;
}

const MIN_APP_W = 560;

/**
 * Where the ChatGPT window goes relative to the anchor (the sender's window).
 *  - side: share the anchor's area; the app keeps the left part (only when `resizeApp` and wide enough).
 *  - float: same right-hand strip, the anchor is left alone.
 *  - compact: a small window (<= 440 x 720) at the top right inside the anchor, e.g. over a full-screen lecture.
 */
export function dockPlan(anchor: Bounds & { state?: string }, mode: DockMode, resizeApp: boolean): DockPlan {
  const W = Math.max(320, Math.round(anchor.width));
  const H = Math.max(320, Math.round(anchor.height));
  const left = Math.round(anchor.left);
  const top = Math.round(anchor.top);
  if (mode === 'compact') {
    const width = Math.min(440, W - 32);
    const height = Math.min(720, H - 32);
    return { chat: { left: left + W - width - 16, top: top + 16, width, height } };
  }
  const chatW = Math.max(420, Math.min(680, Math.round(W * 0.38)));
  const chat = { left: left + W - chatW, top, width: Math.min(chatW, W), height: H };
  const canShare = mode === 'side' && resizeApp && anchor.state !== 'fullscreen' && W - chatW >= MIN_APP_W;
  return canShare ? { chat, app: { left, top, width: W - chatW, height: H } } : { chat };
}

/* ------------------------------------ chrome ------------------------------------ */

interface DockRecord {
  appWindowId: number;
  chatWindowId: number;
  /** The app window's state before we resized it. */
  appState: string;
  /** Its bounds before we resized it. */
  area?: Bounds;
}

async function readDock(): Promise<DockRecord | undefined> {
  try {
    const got = await chrome.storage.session.get(DOCK_KEY);
    const r = got[DOCK_KEY] as Partial<DockRecord> | undefined;
    return r && typeof r.appWindowId === 'number' && typeof r.chatWindowId === 'number' ? (r as DockRecord) : undefined;
  } catch {
    return undefined;
  }
}

const PLACEMENT_KEY = 'lc:assistantPlacement';

async function readPlacement(): Promise<string | undefined> {
  try {
    const v = (await chrome.storage.session.get(PLACEMENT_KEY))[PLACEMENT_KEY];
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

async function setPlacement(p: 'compact' | 'docked'): Promise<void> {
  await chrome.storage.session.set({ [PLACEMENT_KEY]: p }).catch(() => undefined);
}

const boundsOf = (w: chrome.windows.Window): (Bounds & { state?: string }) | undefined =>
  typeof w.left === 'number' && typeof w.top === 'number' && typeof w.width === 'number' && typeof w.height === 'number'
    ? { left: w.left, top: w.top, width: w.width, height: w.height, state: w.state }
    : undefined;

function firstTab(w: chrome.windows.Window | undefined): ManagedRef {
  const tabId = w?.tabs?.[0]?.id;
  if (w?.id === undefined || tabId === undefined) throw new Error('window was not created');
  return { windowId: w.id, tabId };
}

export interface OpenOptions {
  /** Validated chatgpt.com URL to show; undefined keeps the current page (or opens a new chat). */
  url?: string;
  dock: DockMode;
  /** The window the request came from (the app window, or the lecture window). */
  senderWindowId?: number;
}

/** Focus the existing managed window (navigating only when asked), or create it docked to the sender's window. */
export function openChatWindow(opts: OpenOptions): Promise<AssistantWindowReply> {
  return withRegistry(async (reg) => {
    const existing = reg.tabs.chatgpt;
    if (existing) {
      try {
        const tab = await chrome.tabs.get(existing.tabId);
        const cur = tab.url || tab.pendingUrl;
        if (opts.url && !sameChatPage(cur, opts.url)) await chrome.tabs.update(existing.tabId, { url: opts.url, active: true });
        else if (!tab.active) await chrome.tabs.update(existing.tabId, { active: true });
        const w = await chrome.windows.get(existing.windowId);
        const upd: chrome.windows.UpdateInfo = { focused: true };
        if (w.state === 'minimized') upd.state = 'normal';
        // A compact request (from a full-screen lecture) moves the window on top of that lecture; the
        // next request from the app docks it beside the app again. Otherwise a size the user chose stays.
        const wasCompact = (await readPlacement()) === 'compact';
        let share: { appWindowId: number; bounds: Bounds; state?: string; area?: Bounds } | undefined;
        if (opts.dock === 'compact' || wasCompact) {
          const anchored = await planFor(reg, opts, opts.dock !== 'compact');
          if (anchored) {
            Object.assign(upd, anchored.plan.chat, { state: 'normal' });
            if (anchored.plan.app && reg.app) share = { appWindowId: reg.app.windowId, bounds: anchored.plan.app, state: anchored.state, area: anchored.area };
          }
          await setPlacement(opts.dock === 'compact' ? 'compact' : 'docked');
        }
        if (share) {
          await shareScreen(share.appWindowId, share.bounds);
          await rememberDock({ appWindowId: share.appWindowId, chatWindowId: existing.windowId, appState: share.state ?? 'maximized', area: share.area });
        }
        await chrome.windows.update(existing.windowId, upd);
        return { ok: true, open: true, url: conversationUrl(opts.url ?? cur) };
      } catch {
        delete reg.tabs.chatgpt; // vanished between reconcile and now: create a new one below
      }
    }
    const url = opts.url ?? CHATGPT_HOME;
    const anchored = await planFor(reg, opts, true);
    const plan = anchored?.plan;
    try {
      if (plan?.app && reg.app) await shareScreen(reg.app.windowId, plan.app);
      const w = await chrome.windows.create({ url, type: 'popup', focused: true, ...(plan?.chat ?? { width: 1100, height: 900 }) });
      reg.tabs.chatgpt = firstTab(w);
      await setPlacement(opts.dock === 'compact' ? 'compact' : 'docked');
      if (plan?.app && reg.app) await rememberDock({ appWindowId: reg.app.windowId, chatWindowId: reg.tabs.chatgpt.windowId, appState: anchored?.state ?? 'maximized', area: anchored?.area });
      return { ok: true, open: true };
    } catch {
      try {
        await chrome.tabs.create({ url, active: true });
        return { ok: true, open: false, reason: 'tab' };
      } catch {
        return { ok: false, open: false, reason: 'error' };
      }
    }
  });
}

/** Work out the dock plan against the sender's window. Only THE app window may be resized (side mode). */
async function planFor(reg: WorkspaceRegistry, opts: OpenOptions, allowResize: boolean): Promise<{ plan: DockPlan; state?: string; area: Bounds } | undefined> {
  const anchorId = opts.senderWindowId ?? reg.app?.windowId;
  if (anchorId === undefined) return undefined;
  const w = await chrome.windows.get(anchorId).catch(() => undefined);
  const b = w && boundsOf(w);
  if (!b) return undefined;
  // An app window we already narrowed is planned from its original area, or each re-dock would shrink it again.
  const rec = opts.dock === 'compact' ? undefined : await readDock();
  const orig = rec?.appWindowId === anchorId && rec.area ? { ...rec.area, state: rec.appState } : b;
  const area = { left: orig.left, top: orig.top, width: orig.width, height: orig.height };
  return { plan: dockPlan(orig, opts.dock, allowResize && reg.app?.windowId === anchorId), state: orig.state, area };
}

async function shareScreen(appWindowId: number, bounds: Bounds): Promise<void> {
  // Bounds only apply to a normal-state window; going through 'normal' first keeps maximised windows from ignoring them.
  await chrome.windows.update(appWindowId, { state: 'normal' }).catch(() => undefined);
  await chrome.windows.update(appWindowId, { ...bounds }).catch(() => undefined);
}

async function rememberDock(rec: DockRecord): Promise<void> {
  await chrome.storage.session.set({ [DOCK_KEY]: rec }).catch(() => undefined);
}

/** URL of the managed ChatGPT tab (only if it is on chatgpt.com), without opening anything. */
export async function chatWindowStatus(): Promise<AssistantWindowReply> {
  const reg = await peekRegistry();
  const ref = reg.tabs.chatgpt;
  if (!ref) return { ok: true, open: false };
  try {
    const tab = await chrome.tabs.get(ref.tabId);
    if (tab.windowId !== ref.windowId) return { ok: true, open: false };
    return { ok: true, open: true, url: conversationUrl(tab.url || tab.pendingUrl) };
  } catch {
    return { ok: true, open: false };
  }
}

/* ------------------------------------ messages ------------------------------------ */

type Msg = Record<string, unknown>;
type Sender = chrome.runtime.MessageSender;

/** MSG_ASSISTANT_WINDOW (extension pages only; checked by the router). */
export async function onAssistantWindow(msg: Msg, sender: Sender): Promise<AssistantWindowReply> {
  if (msg.action === 'status') return chatWindowStatus();
  if (msg.action !== 'open') return { ok: false, open: false, reason: 'bad-payload' };
  let url: string | undefined;
  if (msg.url !== undefined) {
    url = chatGptTarget(msg.url);
    if (!url) return { ok: false, open: false, reason: 'not-allowed' };
  }
  const dock: DockMode = msg.dock === 'float' ? 'float' : 'side';
  return openChatWindow({ url, dock, senderWindowId: sender.tab?.windowId });
}

/** MSG_ASSISTANT_HANDOFF (extension pages and our Echo360 content script; checked by the router). */
export async function onAssistantHandoff(msg: Msg, sender: Sender): Promise<AssistantHandoffReply> {
  const sourceOk = msg.source === 'panel' || msg.source === 'lecture';
  const placementOk = msg.placement === undefined || msg.placement === 'default' || msg.placement === 'side';
  const clipboardOk = msg.clipboard === 'text' || msg.clipboard === 'image' || msg.clipboard === 'image+text';
  if (!sourceOk || !placementOk || !clipboardOk) return { ok: false, reason: 'error' };
  try {
    const r = await openChatWindow({ dock: msg.placement === 'side' ? 'compact' : 'side', senderWindowId: sender.tab?.windowId });
    return r.ok ? { ok: true } : { ok: false, reason: 'no-window' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/** When the ChatGPT window closes, give THE app window its previous (maximised) size back. Top-level listener. */
export function installAssistantWindow(): void {
  chrome.windows.onRemoved.addListener((windowId) => {
    void (async () => {
      const rec = await readDock();
      if (!rec || rec.chatWindowId !== windowId) return;
      await chrome.storage.session.remove(DOCK_KEY).catch(() => undefined);
      const app = await chrome.windows.get(rec.appWindowId).catch(() => undefined);
      if (!app || app.state === 'minimized' || app.state === 'fullscreen') return;
      if (rec.appState === 'maximized' || rec.appState === 'fullscreen') await chrome.windows.update(rec.appWindowId, { state: 'maximized' }).catch(() => undefined);
      else if (rec.area) await chrome.windows.update(rec.appWindowId, { ...rec.area }).catch(() => undefined);
    })().catch(() => undefined);
  });
}
