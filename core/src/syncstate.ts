/**
 * Explicit sync / auth / offline state machine for ONE source (moodle, echo, library).
 *
 * Pure: no clocks, no randomness, no storage. Callers pass `now` (epoch ms) in every event.
 *
 *   MachineStatus            SourceStatus plus attempts, lastOkAt, nextRetryAt, retryable, hint.
 *   initialStatus()          idle, never synced.
 *   reduceSource(s, ev)      events: start | progress | success | signedOut | offline | unreachable | error | retry | reset
 *   backoffMs(attempt, seed) exponential (5s base, x2, 15 min cap) with seeded +-20% jitter.
 *   isStale(s, now, maxAge)  true when never synced OK or lastOkAt older than maxAge.
 *   canRetryNow(s, now)      true when no backoff pending, or it has elapsed.
 *   messageFor(source, ...)  plain, actionable text, no secrets.
 *   combineStatus(online, statuses)  one overall: ok | syncing | signed-out | offline | error | idle.
 *   describeSource(...)      label + message + action hint for the UI.
 *
 * Transitions: start -> syncing; progress -> syncing (keeps progress); success -> ok (clears attempts,
 * sets lastOkAt); signedOut -> signed-out (no auto retry; needs the user); offline -> offline
 * (retry when back online); error -> error (attempts+1, backoff if retryable); retry -> syncing
 * (refused while the backoff is pending unless `force`); reset -> initial.
 */
import { STORE_EDITION } from './edition';
import type { SourceStatus, SyncState, SyncStatus } from './types';

export type SourceKey = 'moodle' | 'echo' | 'library';

export interface MachineStatus extends SourceStatus {
  attempts: number;
  lastOkAt?: number;
  nextRetryAt?: number;
  retryable?: boolean;
  /** What the user can do about it. */
  hint?: string;
}

export type SourceEvent =
  | { type: 'start'; now: number }
  | { type: 'progress'; now: number; done: number; total: number }
  | { type: 'success'; now: number }
  | { type: 'signedOut'; now: number; detail?: string }
  | { type: 'offline'; now: number }
  /** This computer is online, but nothing answers at that address: a reset connection, a VPN, a filter, an outage. */
  | { type: 'unreachable'; now: number; seed?: number }
  | { type: 'error'; now: number; detail: string; retryable?: boolean; seed?: number }
  | { type: 'retry'; now: number; force?: boolean }
  | { type: 'reset' };

export const BACKOFF_BASE_MS = 5_000;
export const BACKOFF_CAP_MS = 15 * 60_000;
export const DEFAULT_MAX_AGE_MS = 24 * 3_600_000;

const LABELS: Record<SourceKey, string> = { moodle: 'Moodle', echo: 'Echo360', library: 'Library' };
export const sourceLabel = (k: SourceKey): string => LABELS[k];

export function initialStatus(): MachineStatus {
  return { state: 'idle', attempts: 0 };
}

/** Small deterministic PRNG in [0,1). */
function rand(seed: number): number {
  let t = (seed + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** attempt is 1-based (the first failure is attempt 1). */
export function backoffMs(attempt: number, seed = 0): number {
  const n = Math.max(1, Math.floor(attempt));
  const raw = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (n - 1));
  const jitter = 0.8 + rand(seed + n * 7919) * 0.4;
  return Math.min(BACKOFF_CAP_MS, Math.round(raw * jitter));
}

export function messageFor(source: SourceKey, state: SyncState, detail?: string): { message: string; hint?: string } {
  const name = LABELS[source];
  switch (state) {
    case 'signed-out':
      return {
        message: `${name} needs you to sign in. Open ${name} once in this browser, then press Sync now.`,
        hint: `Sign in to ${name}, then press Sync now.`,
      };
    case 'offline':
      return { message: `You are offline, so ${name} was not updated. It will retry when you are back online.`, hint: 'Check your connection.' };
    case 'error':
      return {
        message: `${name} sync failed${detail ? `: ${detail}` : ''}. Your saved data is untouched.`,
        hint: 'Press Retry. If it keeps failing, download diagnostics from Settings.',
      };
    case 'syncing':
      return { message: `Syncing ${name}...` };
    case 'ok':
      return { message: `${name} is up to date.` };
    default:
      // The store copy reads a class only from its own page.
      if (STORE_EDITION && source === 'echo') return { message: 'No class added yet. Open one on Echo360 and press the Catch-up button on that page.' };
      return { message: `${name} has not synced yet. Press Sync now.`, hint: 'Press Sync now.' };
  }
}

export function reduceSource(prev: MachineStatus, ev: SourceEvent, source: SourceKey = 'moodle'): MachineStatus {
  const { unreachable: _, ...s } = prev; // only true until the next thing happens
  const at = (n: number) => new Date(n).toISOString();
  switch (ev.type) {
    case 'start':
      return { ...s, state: 'syncing', at: at(ev.now), progress: undefined, nextRetryAt: undefined, hint: undefined, ...messageFor(source, 'syncing') };
    case 'progress':
      return { ...s, state: 'syncing', at: at(ev.now), progress: { done: ev.done, total: ev.total }, ...messageFor(source, 'syncing') };
    case 'success':
      return {
        state: 'ok', at: at(ev.now), attempts: 0, lastOkAt: ev.now, retryable: undefined, nextRetryAt: undefined, progress: undefined,
        ...messageFor(source, 'ok'),
      };
    case 'signedOut': {
      const m = messageFor(source, 'signed-out');
      return { ...s, state: 'signed-out', at: at(ev.now), progress: undefined, nextRetryAt: undefined, retryable: false, message: ev.detail ?? m.message, hint: m.hint };
    }
    case 'offline': {
      const m = messageFor(source, 'offline');
      return { ...s, state: 'offline', at: at(ev.now), progress: undefined, nextRetryAt: undefined, retryable: true, ...m };
    }
    case 'unreachable': {
      const attempts = s.attempts + 1;
      return {
        ...s, state: 'error', at: at(ev.now), attempts, progress: undefined, retryable: true, unreachable: true,
        nextRetryAt: ev.now + backoffMs(attempts, ev.seed ?? 0),
        message: `${LABELS[source]} can't be reached from this computer right now. Your saved data is untouched, and it is tried again by itself.`,
        hint: "It is the connection, not your sign-in. If other sites work, try another network or turn a VPN off.",
      };
    }
    case 'error': {
      const attempts = s.attempts + 1;
      const retryable = ev.retryable ?? true;
      const m = messageFor(source, 'error', ev.detail);
      return {
        ...s, state: 'error', at: at(ev.now), attempts, progress: undefined, retryable,
        nextRetryAt: retryable ? ev.now + backoffMs(attempts, ev.seed ?? 0) : undefined,
        ...m,
        hint: retryable ? m.hint : 'This will not fix itself. Download diagnostics from Settings and check for an extension update.',
      };
    }
    case 'retry':
      if (!ev.force && s.nextRetryAt !== undefined && ev.now < s.nextRetryAt) return prev;
      if (s.state === 'syncing') return prev;
      return reduceSource(s, { type: 'start', now: ev.now }, source);
    case 'reset':
      return initialStatus();
  }
}

export function canRetryNow(s: MachineStatus, now: number): boolean {
  if (s.state === 'syncing' || s.state === 'signed-out') return false;
  if (s.state === 'error' && s.retryable === false) return false;
  return s.nextRetryAt === undefined || now >= s.nextRetryAt;
}

export function isStale(s: Pick<MachineStatus, 'lastOkAt'>, now: number, maxAgeMs = DEFAULT_MAX_AGE_MS): boolean {
  return s.lastOkAt === undefined || now - s.lastOkAt > maxAgeMs;
}

export type OverallState = 'ok' | 'syncing' | 'signed-out' | 'offline' | 'error' | 'idle';

export interface OverallStatus {
  state: OverallState;
  message: string;
  /** Sources that need attention, worst first. */
  affected: SourceKey[];
}

/** Priority: offline > signed-out > error > syncing > idle > ok. Unknown/missing sources are ignored. */
export function combineStatus(online: boolean, statuses: Partial<Record<SourceKey, Pick<SourceStatus, 'state'> | undefined>>): OverallStatus {
  const keys = (Object.keys(statuses) as SourceKey[]).filter((k) => statuses[k]);
  const pick = (st: SyncState) => keys.filter((k) => statuses[k]!.state === st);
  if (!online) return { state: 'offline', message: 'You are offline. Showing your saved data; syncing resumes when you reconnect.', affected: keys };
  const so = pick('signed-out');
  if (so.length) return { state: 'signed-out', message: `${so.map(sourceLabel).join(' and ')} needs you to sign in. Open it once in this browser, then press Sync now.`, affected: so };
  const off = pick('offline');
  if (off.length) return { state: 'offline', message: 'Some sources could not be reached. They will retry automatically.', affected: off };
  const er = pick('error');
  if (er.length) return { state: 'error', message: `${er.map(sourceLabel).join(' and ')} failed to sync. Press Retry.`, affected: er };
  const sy = pick('syncing');
  if (sy.length) return { state: 'syncing', message: 'Syncing...', affected: sy };
  if (keys.length === 0 || keys.every((k) => statuses[k]!.state === 'idle')) return { state: 'idle', message: 'Nothing has synced yet.', affected: [] };
  return { state: 'ok', message: 'Everything is up to date.', affected: [] };
}

export function describeSource(source: SourceKey, s: Partial<MachineStatus> | undefined): { label: string; state: SyncState; message: string; hint?: string } {
  const state: SyncState = s?.state ?? 'idle';
  const base = messageFor(source, state);
  return { label: sourceLabel(source), state, message: s?.message || base.message, hint: s?.hint ?? base.hint };
}

export function statusFromStore(raw: unknown): SyncStatus {
  return raw && typeof raw === 'object' ? (raw as SyncStatus) : {};
}

/**
 * The one way to write lc:syncStatus: replace ONLY `key`, keep every other source's entry.
 * `cur` is whatever was just read from storage (anything non-object counts as empty); the result
 * is a new object. Callers should read and write under one lock ("catchup-sync-status").
 */
export function mergeSourceStatus(cur: unknown, key: SourceKey, next: SourceStatus): SyncStatus {
  return { ...statusFromStore(cur), [key]: next };
}

export const SYNC_STATUS_LOCK = 'catchup-sync-status';
