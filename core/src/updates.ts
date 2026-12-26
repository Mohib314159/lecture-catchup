/**
 * Which version is running, which one is on this computer, and what the Windows updater last said.
 *
 * An extension loaded from a folder keeps running the version it started with when the files change underneath it: new
 * pages then talk to an old background part. So the app compares the two versions and restarts itself, or offers to.
 */

/** chrome.storage.local: written just before a restart, so the new background part opens the app where it was. */
export const RESTART_KEY = 'lc:restart';
const RESTART_FRESH_MS = 60_000;

export interface RestartNote {
  at: number;
  /** The page to come back to, e.g. '#/plan'. */
  hash: string;
  /** The version this restart was for. A second try for the same one is left to the student. */
  version?: string;
}

/** Where to reopen the app, or null when there was no restart just now. */
export function reopenAt(v: unknown, now: number): string | null {
  const n = v as Partial<RestartNote> | undefined;
  if (typeof n?.at !== 'number' || now - n.at > RESTART_FRESH_MS || n.at - now > RESTART_FRESH_MS) return null;
  return typeof n.hash === 'string' && /^#\/[^\s]{0,300}$/.test(n.hash) ? n.hash : '#/today';
}

const VERSION = /^\d{1,5}(?:\.\d{1,5}){1,3}$/;
export const isVersion = (v: unknown): v is string => typeof v === 'string' && VERSION.test(v);

/** update.json, written into the extension's folder by windows/updater/catch-up-update.ps1. */
export interface UpdaterStatus {
  /** When GitHub was last asked and answered (epoch ms). */
  checkedAt?: number;
  /** Downloaded and checked, waiting for the browser to be closed. */
  ready?: string;
  /** What `ready` asks for that this version does not have: it waits for a yes in the updater. */
  asks?: string[];
  failed?: { version: string; message: string };
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Null when it is not one: no updater on this computer, or a file that cannot be read. */
export function readUpdaterStatus(v: unknown): UpdaterStatus | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const x = v as Record<string, unknown>;
  const at = typeof x.checkedAt === 'string' ? Date.parse(x.checkedAt) : NaN;
  const f = x.failed as { version?: unknown; message?: unknown } | null | undefined;
  const asks = (Array.isArray(x.asks) ? x.asks : typeof x.asks === 'string' ? [x.asks] : []).map((a) => text(a, 120)).filter(Boolean).slice(0, 20);
  return {
    ...(Number.isFinite(at) ? { checkedAt: at } : {}),
    ...(isVersion(x.ready) ? { ready: x.ready } : {}),
    ...(isVersion(x.ready) && asks.length ? { asks } : {}),
    ...(f && isVersion(f.version) ? { failed: { version: f.version, message: text(f.message, 300) } } : {}),
  };
}
