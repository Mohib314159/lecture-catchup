import { useEffect, useState } from 'react';
import { STORAGE_KEYS } from '@core/types';
import type { SyncStatus } from '@core/types';
import { combineStatus, describeSource, isStale, type SourceKey } from '@core/syncstate';
import { STORE_EDITION } from '@core';
import { isExtension } from '../../../state/store';
import { useSiteAccess } from '../../../state/siteAccess';
import {
  captureError, clearErrors, downloadDiagnostics, getRecentErrors, getStorageUsage, subscribeErrors,
  type CapturedError, type StorageUsage,
} from '../../../state/diagnostics';
import { Row, Section } from '../parts';

const SOURCES: SourceKey[] = ['moodle', 'echo', 'library'];
const TONE: Record<string, string> = { ok: 'text-good', syncing: 'text-accent', idle: 'text-ink-3', 'signed-out': 'text-warn', offline: 'text-warn', error: 'text-bad' };
const WORD: Record<string, string> = { ok: 'Up to date', syncing: 'Syncing', idle: 'Not synced', 'signed-out': 'Needs sign-in', offline: 'Offline', error: 'Error' };

function useOnline(): boolean {
  const [on, setOn] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const u = () => setOn(navigator.onLine);
    window.addEventListener('online', u);
    window.addEventListener('offline', u);
    return () => { window.removeEventListener('online', u); window.removeEventListener('offline', u); };
  }, []);
  return on;
}

function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>({});
  useEffect(() => {
    if (!isExtension) return;
    const key = STORAGE_KEYS.syncStatus;
    let alive = true;
    void chrome.storage.local.get(key).then((g) => alive && setStatus((g[key] as SyncStatus) ?? {}));
    const onChange = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && key in c) setStatus((c[key].newValue as SyncStatus) ?? {});
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => { alive = false; chrome.storage.onChanged.removeListener(onChange); };
  }, []);
  return status;
}

const mb = (n?: number) => (n === undefined ? 'unknown' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024 ** 3)} GB`);

export default function DiagnosticsSection() {
  const online = useOnline();
  const site = useSiteAccess();
  const connected = (k: SourceKey) => !STORE_EDITION || (k === 'echo' ? site.echo : site.moodle);
  const none = SOURCES.every((k) => !connected(k));
  const status = useSyncStatus();
  const [errors, setErrors] = useState<CapturedError[]>(() => getRecentErrors());
  const [usage, setUsage] = useState<StorageUsage>({});
  const [msg, setMsg] = useState('');
  const [now] = useState(() => Date.now());

  useEffect(() => subscribeErrors(() => setErrors(getRecentErrors())), []);
  useEffect(() => { void getStorageUsage().then(setUsage); }, []);

  const overall = combineStatus(online, status);
  const download = async () => {
    try {
      await downloadDiagnostics();
      setMsg('Saved.');
    } catch (e) {
      captureError(e, 'downloadDiagnostics');
      setMsg(`Could not create the file: ${(e as Error).message}`);
    }
  };

  return (
    <Section title="Diagnostics" hint="What the app knows about its own health, with nothing private in it.">
      <div>
        <div className="label mb-2">Overall</div>
        <div className="flex items-center gap-2 text-sm">
          {!none && <span className={`font-medium ${TONE[overall.state]}`}>{WORD[overall.state]}</span>}
          <span className="text-ink-2">{none ? 'No site connected, so nothing needs to sync.' : overall.message}</span>
        </div>
      </div>

      <div className="space-y-3">
        {SOURCES.map((k) => {
          const s = status[k];
          const d = describeSource(k, s);
          const on = connected(k);
          const stale = s?.state === 'ok' && isStale({ lastOkAt: s.at ? Date.parse(s.at) : undefined }, now);
          return (
            <div key={k} className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm text-ink">{d.label}</div>
                <div className="text-xs text-ink-3 mt-0.5 max-w-md">{on ? d.message : k === 'library' ? 'PDFs are read from Moodle, which is not connected. You can still import your own.' : 'Not connected. You can connect it under Your uni, at the top.'}</div>
                {d.hint && (s?.state === 'error' || s?.state === 'signed-out' || s?.state === 'offline') && (
                  <div className="text-xs text-ink-2 mt-0.5 max-w-md">{d.hint}</div>
                )}
                {stale && <div className="text-xs text-warn mt-0.5">Last sync was over a day ago.</div>}
              </div>
              <span className={`pill shrink-0 ${TONE[d.state]}`}>{on ? WORD[d.state] : 'Not connected'}</span>
            </div>
          );
        })}
      </div>

      <Row label="Storage" help="Space used by this app's data, files and caches.">
        <span className="text-sm text-ink-2">
          {mb(usage.extensionBytes ?? usage.usageBytes)}
          {usage.quotaBytes ? ` of ${mb(usage.quotaBytes)}` : ''}
        </span>
      </Row>

      <div>
        <div className="flex items-center justify-between mb-2">
          <div className="label">Recent errors</div>
          {errors.length > 0 && <button className="btn-ghost" onClick={clearErrors}>Clear</button>}
        </div>
        {errors.length === 0 ? (
          <div className="text-sm text-ink-3">No errors recorded.</div>
        ) : (
          <ul className="space-y-1.5 max-h-56 overflow-auto">
            {[...errors].reverse().slice(0, 20).map((e, i) => (
              <li key={i} className="text-xs text-ink-2 font-mono break-words">
                <span className="text-ink-3">{e.at.slice(11, 19)}</span> {e.context ? `[${e.context}] ` : ''}{e.message}
              </li>
            ))}
          </ul>
        )}
      </div>

      <Row label="Download diagnostics" help="Contains no passwords, cookies, session keys or your notes.">
        <button className="btn" onClick={download}>Download diagnostics</button>
      </Row>
      {msg && <div className="text-xs text-ink-3">{msg}</div>}
    </Section>
  );
}
