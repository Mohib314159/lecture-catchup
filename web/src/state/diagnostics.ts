/**
 * Safe diagnostics. Everything leaving this module passes through redactForExport.
 *
 *   captureError(err, context?)   records a redacted entry (50-entry ring: memory + localStorage)
 *   getRecentErrors()             newest last
 *   installErrorCapture()         window 'error' + 'unhandledrejection' listeners; returns a disposer
 *   collectDiagnostics()          redacted JSON snapshot (versions, counts, sync status, storage, errors)
 *   downloadDiagnostics()         saves the snapshot as a .json file
 */
import { SCHEMA_VERSION, STORAGE_KEYS } from '@core/types';
import { redactForExport, redactString } from '@core/redact';
import { getState, isExtension } from './store';

export interface CapturedError {
  at: string;
  message: string;
  context?: string;
  stack?: string;
}

const LS_KEY = 'lc:recentErrors';
const MAX = 50;
let ring: CapturedError[] | null = null;
const listeners = new Set<() => void>();

function load(): CapturedError[] {
  if (ring) return ring;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    const parsed = raw ? JSON.parse(raw) : [];
    ring = Array.isArray(parsed) ? parsed.slice(-MAX) : [];
  } catch {
    ring = [];
  }
  return ring;
}

export function getRecentErrors(): CapturedError[] {
  return [...load()];
}

export function subscribeErrors(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function clearErrors(): void {
  ring = [];
  try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function captureError(err: unknown, context?: string): void {
  const e = err instanceof Error ? err : null;
  const entry: CapturedError = {
    at: new Date().toISOString(),
    message: redactString(e ? e.message : typeof err === 'string' ? err : safeJson(err)).slice(0, 500),
    context: context ? redactString(context).slice(0, 200) : undefined,
    stack: e?.stack ? redactString(e.stack).slice(0, 1500) : undefined,
  };
  const cur = load();
  cur.push(entry);
  if (cur.length > MAX) cur.splice(0, cur.length - MAX);
  try { localStorage.setItem(LS_KEY, JSON.stringify(cur)); } catch { /* storage full or unavailable */ }
  listeners.forEach((l) => l());
}

function safeJson(v: unknown): string {
  try { return JSON.stringify(v) ?? String(v); } catch { return String(v); }
}

export function installErrorCapture(): () => void {
  if (typeof window === 'undefined') return () => {};
  const onError = (ev: ErrorEvent) => captureError(ev.error ?? ev.message, 'window.error');
  const onRej = (ev: PromiseRejectionEvent) => captureError(ev.reason, 'unhandledrejection');
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRej);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRej);
  };
}

export interface StorageUsage {
  usageBytes?: number;
  quotaBytes?: number;
  extensionBytes?: number;
}

export async function getStorageUsage(): Promise<StorageUsage> {
  const out: StorageUsage = {};
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) { out.usageBytes = est.usage; out.quotaBytes = est.quota; }
  } catch { /* ignore */ }
  try {
    if (isExtension && chrome.storage?.local?.getBytesInUse) out.extensionBytes = await chrome.storage.local.getBytesInUse(null as unknown as string);
  } catch { /* ignore */ }
  return out;
}

async function readLocal(key: string): Promise<unknown> {
  try {
    if (isExtension) return (await chrome.storage.local.get(key))[key];
  } catch { /* ignore */ }
  return undefined;
}

export async function collectDiagnostics(): Promise<Record<string, unknown>> {
  let appVersion: string | undefined;
  try { appVersion = isExtension ? chrome.runtime.getManifest().version : undefined; } catch { /* ignore */ }
  const s = getState() as unknown as Record<string, unknown>;
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(s)) if (Array.isArray(v)) counts[k] = v.length;
  const snapshot = {
    generatedAt: new Date().toISOString(),
    app: { version: appVersion ?? 'web', extension: isExtension },
    schemaVersion: SCHEMA_VERSION,
    dataVersion: s.version,
    counts,
    syncStatus: await readLocal(STORAGE_KEYS.syncStatus),
    diagnostics: await readLocal(STORAGE_KEYS.diagnostics),
    storage: await getStorageUsage(),
    online: typeof navigator !== 'undefined' ? navigator.onLine : undefined,
    recentErrors: getRecentErrors(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
  };
  return redactForExport(snapshot);
}

export async function downloadDiagnostics(): Promise<void> {
  const data = await collectDiagnostics();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `catch-up-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
