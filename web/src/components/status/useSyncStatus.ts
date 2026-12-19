/**
 * Live Moodle/Echo360/Library sync status (STORAGE_KEYS.syncStatus), written by the service worker
 * (sign-in checks, Echo refresh progress) and the Moodle library sync. Empty on the website.
 */
import { useEffect, useState } from 'react';
import { STORAGE_KEYS, type SyncStatus } from '@core';
import { isExtension } from '../../state/store';

function asStatus(raw: unknown): SyncStatus {
  return raw && typeof raw === 'object' ? (raw as SyncStatus) : {};
}

export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>({});
  useEffect(() => {
    if (!isExtension || !chrome.storage?.local) return;
    let alive = true;
    const key = STORAGE_KEYS.syncStatus;
    void chrome.storage.local.get(key).then((g) => alive && setStatus(asStatus(g[key])));
    const onChanged = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && key in c) setStatus(asStatus(c[key].newValue));
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, []);
  return status;
}
