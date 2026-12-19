/**
 * Academic inbox state API. OWNER: inbox agent.
 *   useInbox()        every derived item (including dismissed ones, so they can be restored)
 *   useInboxCount()   number of items still unread (for the sidebar badge)
 *   markSeen / markAllSeen / dismiss / undismiss / addToPlan
 *   useSyncTimes()    last successful sync per source
 * Seen/dismissed live in AppState.inbox and change only through mutate().
 */
import { useEffect, useMemo, useState } from 'react';
import {
  deadlineRisks,
  STORAGE_KEYS,
  toISODate,
  today,
  type DeadlineRisk,
  type MoodleEvent,
  type SourceStatus,
  type SyncStatus,
} from '@core';
import { deriveInbox, findExistingSheet, unreadCount, type InboxItem } from '@core/inbox';
import { actions, getState, isExtension, mutate, useAppState, useExtensionData } from './store';
import { useLibrary } from './library';

type RisksFn = (s: ReturnType<typeof getState>, today: string, events?: MoodleEvent[]) => DeadlineRisk[];

function useDerived(tick: boolean): InboxItem[] {
  const state = useAppState((s) => s);
  const ext = useExtensionData();
  const library = useLibrary();
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60000));
  useEffect(() => {
    if (!tick) return;
    const t = setInterval(() => setMinute(Math.floor(Date.now() / 60000)), 60000);
    return () => clearInterval(t);
  }, [tick]);
  const day = today();
  const events = ext?.moodle?.events;
  const risks = useMemo(() => {
    try {
      return (deadlineRisks as RisksFn)(state, day, events);
    } catch {
      return [];
    }
  }, [state, day, events]);
  return useMemo(
    () => deriveInbox({ state, ext, library, risks, now: new Date(minute * 60000) }),
    [state, ext, library, risks, minute],
  );
}

export function useInbox(): InboxItem[] {
  return useDerived(true);
}

export function useInboxCount(): number {
  return unreadCount(useDerived(false));
}

/* ------------------------------------------------------------------ */
/* Mutations                                                           */
/* ------------------------------------------------------------------ */

const nowISO = () => new Date().toISOString();

function withInbox(fn: (seen: Record<string, string>, dismissed: Record<string, string>) => [Record<string, string>, Record<string, string>] | null) {
  mutate((s) => {
    const cur = s.inbox ?? { seen: {}, dismissed: {} };
    const next = fn(cur.seen, cur.dismissed);
    return next ? { ...s, inbox: { seen: next[0], dismissed: next[1] } } : s;
  });
}

export function markSeen(item: InboxItem): void {
  withInbox((seen, dismissed) => (item.stateKey in seen ? null : [{ ...seen, [item.stateKey]: nowISO() }, dismissed]));
}

/** Marks every item that is currently unread. Dismissed items stay dismissed. */
export function markAllSeen(items: InboxItem[]): void {
  const todo = items.filter((i) => i.status === 'new' || i.status === 'unread');
  if (!todo.length) return;
  const at = nowISO();
  withInbox((seen, dismissed) => {
    const add: Record<string, string> = {};
    for (const i of todo) add[i.stateKey] = at;
    return [{ ...seen, ...add }, dismissed];
  });
}

export function dismiss(item: InboxItem): void {
  withInbox((seen, dismissed) => [
    { ...seen, [item.stateKey]: seen[item.stateKey] ?? nowISO() },
    { ...dismissed, [item.stateKey]: nowISO() },
  ]);
}

export function undismiss(item: InboxItem): void {
  withInbox((seen, dismissed) => {
    const keys = [item.stateKey, ...item.aliases];
    if (!keys.some((k) => k in dismissed)) return null;
    const d = { ...dismissed };
    for (const k of keys) delete d[k];
    return [seen, d];
  });
}

/** Default estimate for a sheet added from the inbox; the user can edit it in Backlog. */
export const DEFAULT_SHEET_MIN = 120;

/**
 * Add a sheet-like resource or an assignment to the plan. Never duplicates: an existing sheet matched
 * by resource id, url or title is returned instead. Returns the sheet id, or null if no module is known.
 */
export function addToPlan(item: InboxItem): string | null {
  const existing = findExistingSheet(getState().sheets, {
    resourceId: item.resourceId,
    url: item.url,
    title: item.title,
    moduleId: item.moduleId,
  });
  if (existing) {
    markSeen(item);
    return existing.id;
  }
  if (!item.moduleId) return null;
  const hasDue = item.kind === 'deadline' && item.date && item.dueStatus !== 'missing';
  const id = actions.addSheet({
    moduleId: item.moduleId,
    title: item.title,
    estMin: DEFAULT_SHEET_MIN,
    url: item.url,
    resourceId: item.resourceId,
    resourceLink: item.resourceId ? 'auto' : undefined,
    dueDate: hasDue ? toISODate(new Date(item.date as string)) : undefined,
    source: 'moodle',
  });
  markSeen(item);
  return id;
}

/* ------------------------------------------------------------------ */
/* Last synced per source                                              */
/* ------------------------------------------------------------------ */

export interface SyncTimes {
  moodle?: SourceStatus;
  echo?: SourceStatus;
  library?: SourceStatus;
}

/**
 * Last sync per source. Inside the extension this reads chrome.storage.local (STORAGE_KEYS.syncStatus);
 * elsewhere, or when no status was written, it falls back to the scrape times of the data itself.
 */
export function useSyncTimes(): SyncTimes {
  const ext = useExtensionData();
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
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);
  return useMemo(() => {
    const echoAt = Object.values(ext?.echoSections ?? {})
      .map((s) => s.scrapedAt)
      .sort()
      .pop();
    return {
      moodle: status.moodle ?? (ext?.moodle ? { state: 'ok', at: ext.moodle.scrapedAt } : undefined),
      echo: status.echo ?? (echoAt ? { state: 'ok', at: echoAt } : undefined),
      library: status.library,
    };
  }, [status, ext]);
}
