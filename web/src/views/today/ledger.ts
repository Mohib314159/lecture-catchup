/**
 * Today's completions, kept per day in localStorage.
 *
 * The plan only schedules remaining work, so a task ticked off disappears from the
 * rebuilt plan. The ledger remembers what was finished today (with its planned minutes)
 * so the row stays on the list, dimmed, and the day's progress ring adds up.
 * Partial blocks (part 1/3 of a sheet) are also how progress is bumped without
 * marking the whole item done.
 */
import { useSyncExternalStore } from 'react';
import type { ISODate, TaskKind } from '@core';

export interface LedgerEntry {
  kind: TaskKind;
  refId: string;
  moduleId: string;
  title: string;
  minutes: number;
  /** Fraction of the item this block covered. */
  fraction: number;
  isPartial: boolean;
  /** True if completing this block marked the whole item done. */
  completedItem: boolean;
  /** Progress / watched fraction of the item before this block was ticked. */
  prev: number;
  /** Progress this block set it to, and how much of the whole item that added (absent on entries from before). */
  set?: number;
  share?: number;
  late?: boolean;
  url?: string;
  at: number;
}

interface Stored {
  date: ISODate;
  entries: LedgerEntry[];
}

const KEY = 'lc:today-ledger';
const listeners = new Set<() => void>();
let store: Stored = load();

function load(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Stored;
      if (p && typeof p.date === 'string' && Array.isArray(p.entries)) return p;
    }
  } catch {
    /* ignore */
  }
  return { date: '', entries: [] };
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

const EMPTY: LedgerEntry[] = [];

export const ledger = {
  entries(date: ISODate): LedgerEntry[] {
    return store.date === date ? store.entries : EMPTY;
  },
  add(date: ISODate, e: LedgerEntry) {
    const base = store.date === date ? store.entries : [];
    store = { date, entries: [...base, e] };
    save();
  },
  remove(date: ISODate, at: number) {
    if (store.date !== date) return;
    store = { date, entries: store.entries.filter((e) => e.at !== at) };
    save();
  },
};

// Another window ticked something: show it here too, and never save over it.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    store = load();
    listeners.forEach((l) => l());
  });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLedger(date: ISODate): LedgerEntry[] {
  return useSyncExternalStore(subscribe, () => ledger.entries(date), () => ledger.entries(date));
}
