/**
 * Pure model of the managed windows/tabs registry (WorkspaceRegistry in core/src/messages.ts).
 * The chrome.storage side lives in workspace.ts; everything here is unit tested.
 */
import type { ManagedPurpose, ManagedRef, WorkspaceRegistry } from '@core/messages';

export function emptyRegistry(): WorkspaceRegistry {
  return { v: 1, tabs: {}, refresh: [] };
}

const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0;
const asRef = (x: unknown): ManagedRef | undefined => {
  const r = x as Partial<ManagedRef> | undefined;
  return r && isInt(r.windowId) && isInt(r.tabId) ? { windowId: r.windowId, tabId: r.tabId } : undefined;
};

/** Validate a stored registry (storage is untrusted); unknown or damaged parts are dropped. */
export function parseRegistry(raw: unknown): WorkspaceRegistry {
  const out = emptyRegistry();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, any>;
  const app = asRef(r.app);
  if (app) out.app = app;
  const study = asRef(r.study);
  if (study) out.study = typeof r.study.lectureId === 'string' ? { ...study, lectureId: r.study.lectureId } : study;
  if (r.helper && isInt(r.helper.windowId)) {
    out.helper = { windowId: r.helper.windowId };
    if (isInt(r.helper.placeholderTabId)) out.helper.placeholderTabId = r.helper.placeholderTabId;
  }
  if (r.tabs && typeof r.tabs === 'object') {
    for (const p of ['moodle', 'echo', 'original', 'chatgpt'] as ManagedPurpose[]) {
      const ref = asRef(r.tabs[p]);
      if (ref) out.tabs[p] = ref;
    }
  }
  if (Array.isArray(r.refresh)) out.refresh = r.refresh.map(asRef).filter((x: ManagedRef | undefined): x is ManagedRef => !!x);
  if (typeof r.updatedAt === 'string') out.updatedAt = r.updatedAt;
  return out;
}

export interface LiveTab {
  id: number;
  windowId: number;
  url?: string;
}
export interface LiveWindow {
  id: number;
  type?: string;
}
export interface Snapshot {
  tabs: LiveTab[];
  windows: LiveWindow[];
}

/** Window types that can host THE app window: popups we create, and Edge/Chrome `--app=` windows. */
export const APP_WINDOW_TYPES = ['popup', 'app'];

/**
 * Drop every reference whose tab/window no longer exists (or whose tab moved to another window:
 * a tab the user dragged out is theirs now). Then adopt an existing app page that sits in a
 * popup/app window if no app window is registered (worker restarted, or launched with --app=).
 * Pure: returns a new registry, never mutates the input.
 */
export function reconcile(reg: WorkspaceRegistry, snap: Snapshot, appUrl: string): WorkspaceRegistry {
  const tabs = new Map(snap.tabs.map((t) => [t.id, t]));
  const wins = new Map(snap.windows.map((w) => [w.id, w]));
  const alive = (r: ManagedRef | undefined) => {
    if (!r) return false;
    const t = tabs.get(r.tabId);
    return !!t && t.windowId === r.windowId && wins.has(r.windowId);
  };
  const isAppPage = (url: string | undefined) => !!url && url.startsWith(appUrl);

  const out: WorkspaceRegistry = { v: 1, tabs: {}, refresh: [] };
  if (alive(reg.app) && isAppPage(tabs.get(reg.app!.tabId)?.url) && APP_WINDOW_TYPES.includes(wins.get(reg.app!.windowId)?.type ?? '')) {
    out.app = { ...reg.app! };
  }
  if (alive(reg.study)) out.study = { ...reg.study! };
  if (reg.helper && wins.has(reg.helper.windowId)) {
    out.helper = { windowId: reg.helper.windowId };
    const ph = reg.helper.placeholderTabId;
    if (ph !== undefined && tabs.get(ph)?.windowId === reg.helper.windowId) out.helper.placeholderTabId = ph;
  }
  for (const [p, ref] of Object.entries(reg.tabs) as [ManagedPurpose, ManagedRef][]) {
    if (!alive(ref)) continue;
    // Helper purposes must still be inside the helper window.
    if ((p === 'moodle' || p === 'echo') && ref.windowId !== out.helper?.windowId) continue;
    out.tabs[p] = { ...ref };
  }
  out.refresh = reg.refresh.filter(alive).map((r) => ({ ...r }));

  if (!out.app) {
    // Adopt an app page that is alone in a popup/app window and not already used for something else.
    const used = new Set<number>([out.study?.windowId, out.helper?.windowId, ...Object.values(out.tabs).map((r) => r?.windowId)].filter(isInt));
    const candidate = snap.tabs.find((t) => isAppPage(t.url) && APP_WINDOW_TYPES.includes(wins.get(t.windowId)?.type ?? '') && !used.has(t.windowId));
    if (candidate) out.app = { windowId: candidate.windowId, tabId: candidate.id };
  }
  if (reg.updatedAt) out.updatedAt = reg.updatedAt;
  return out;
}

/** Every tab id in the registry (these are ours; everything else is the user's). */
export function ownedTabIds(reg: WorkspaceRegistry): Set<number> {
  const ids = [reg.app?.tabId, reg.study?.tabId, reg.helper?.placeholderTabId, ...Object.values(reg.tabs).map((r) => r?.tabId), ...reg.refresh.map((r) => r.tabId)];
  return new Set(ids.filter(isInt));
}

/** Forget a closed tab (and the window, if it was a registered window). */
export function forgetTab(reg: WorkspaceRegistry, tabId: number): WorkspaceRegistry {
  const out: WorkspaceRegistry = { ...reg, tabs: { ...reg.tabs }, refresh: reg.refresh.filter((r) => r.tabId !== tabId) };
  if (out.app?.tabId === tabId) delete out.app;
  if (out.study?.tabId === tabId) delete out.study;
  if (out.helper?.placeholderTabId === tabId) out.helper = { windowId: out.helper.windowId };
  for (const [p, ref] of Object.entries(out.tabs) as [ManagedPurpose, ManagedRef][]) if (ref.tabId === tabId) delete out.tabs[p];
  return out;
}

export function forgetWindow(reg: WorkspaceRegistry, windowId: number): WorkspaceRegistry {
  const out: WorkspaceRegistry = { ...reg, tabs: { ...reg.tabs }, refresh: reg.refresh.filter((r) => r.windowId !== windowId) };
  if (out.app?.windowId === windowId) delete out.app;
  if (out.study?.windowId === windowId) delete out.study;
  if (out.helper?.windowId === windowId) delete out.helper;
  for (const [p, ref] of Object.entries(out.tabs) as [ManagedPurpose, ManagedRef][]) if (ref.windowId === windowId) delete out.tabs[p];
  return out;
}

export function sameRegistry(a: WorkspaceRegistry, b: WorkspaceRegistry): boolean {
  const strip = (r: WorkspaceRegistry) => JSON.stringify({ ...r, updatedAt: undefined });
  return strip(a) === strip(b);
}
