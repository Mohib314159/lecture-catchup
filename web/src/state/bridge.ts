/**
 * Page side of the website <-> extension bridge (see extension/src/bridge).
 * Talks to the extension's content script over window.postMessage. When the extension is absent
 * nothing happens and the status stays 'absent'.
 */
import { useSyncExternalStore } from 'react';
import { SCHEMA_VERSION, type AppState, type ExtensionData } from '@core';

export type BridgeStatus = 'connected' | 'absent';
export type BridgeOnData = (ext: ExtensionData, state: AppState | null) => void;

const PAGE_TAG = 'lc-page';
const EXT_TAG = 'lc-ext';
const ABSENT_AFTER_MS = 1500;
const REHELLO_MS = 10_000;
const PUSH_DEBOUNCE_MS = 500;

let status: BridgeStatus = 'absent';
let started = false;
let listener: ((e: MessageEvent) => void) | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];
let rehello: ReturnType<typeof setInterval> | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pending: AppState | null = null;
/** updatedAt of the last state that came from, or went to, the extension. Never pushed again. */
let lastSynced: string | undefined;
const subs = new Set<() => void>();

function setStatus(s: BridgeStatus) {
  if (status === s) return;
  status = s;
  subs.forEach((f) => f());
}

function post(msg: Record<string, unknown>) {
  window.postMessage({ source: PAGE_TAG, ...msg }, location.origin);
}

function isObj(x: unknown): x is Record<string, any> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

function validState(s: unknown): s is AppState {
  return isObj(s) && typeof s.version === 'number' && s.version <= SCHEMA_VERSION && Array.isArray(s.modules) && Array.isArray(s.lectures) && Array.isArray(s.sheets);
}

export function startBridge(onData: BridgeOnData): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  listener = (e: MessageEvent) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (!isObj(d) || d.source !== EXT_TAG || d.type !== 'data') return;
    if (!isObj(d.ext) || !isObj(d.ext.echoSections) || !isObj(d.ext.watch)) return;
    const st = d.state === null || d.state === undefined ? null : validState(d.state) ? (d.state as AppState) : null;
    if (st?.updatedAt) lastSynced = st.updatedAt;
    setStatus('connected');
    onData(d.ext as ExtensionData, st);
  };
  window.addEventListener('message', listener);

  post({ type: 'hello' });
  timers.push(setTimeout(() => status !== 'connected' && setStatus('absent'), ABSENT_AFTER_MS));
  rehello = setInterval(() => {
    if (status === 'connected') return;
    post({ type: 'hello' });
  }, REHELLO_MS);
}

/** Send local state to the extension (debounced). Skips states that came from it. */
export function pushState(state: AppState): void {
  if (!started || status !== 'connected') return;
  if (!state.updatedAt || state.updatedAt === lastSynced) return;
  pending = state;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const s = pending;
    pending = null;
    if (!s || status !== 'connected' || s.updatedAt === lastSynced) return;
    lastSynced = s.updatedAt;
    post({ type: 'state', state: s });
  }, PUSH_DEBOUNCE_MS);
}

/** Ask the extension to open Moodle and sync. */
export function openMoodleSync(): void {
  post({ type: 'open-moodle-sync' });
}

/**
 * True if `incoming` is strictly newer than `local` (missing local counts as older). A local date that has not come
 * yet was written while the clock was ahead, so anything dated since it was put right is newer.
 */
export function isNewer(incoming?: string, local?: string): boolean {
  const a = incoming ? Date.parse(incoming) : NaN;
  if (Number.isNaN(a)) return false;
  const b = local ? Date.parse(local) : NaN;
  return Number.isNaN(b) || a > b || (b > Date.now() && a <= Date.now());
}

export function getBridgeStatus(): BridgeStatus {
  return status;
}

export function useBridgeStatus(): BridgeStatus {
  return useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => status,
    () => 'absent' as BridgeStatus,
  );
}

/** Test helper: reset module state. */
export function _resetBridge(): void {
  if (listener) window.removeEventListener('message', listener);
  listener = null;
  timers.forEach(clearTimeout);
  timers = [];
  if (rehello) clearInterval(rehello);
  rehello = null;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  pending = null;
  lastSynced = undefined;
  started = false;
  status = 'absent';
}
