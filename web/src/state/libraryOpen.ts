/**
 * Library: where a problem sheet opens, and which sheet to work on next in a module.
 * The open-mode preference is per device (localStorage), like the assistant and layout prefs.
 */
import { useSyncExternalStore } from 'react';
import type { ProblemSheet } from '@core';

export type SheetOpenMode = 'workspace' | 'viewer';
const KEY = 'catchup.libraryOpen';

function read(): SheetOpenMode {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as { sheets?: string }).sheets === 'viewer' ? 'viewer' : 'workspace';
  } catch {
    return 'workspace';
  }
}

let current: SheetOpenMode = read();
const listeners = new Set<() => void>();

export function getSheetOpenMode(): SheetOpenMode {
  return current;
}

export function setSheetOpenMode(mode: SheetOpenMode): void {
  current = mode === 'viewer' ? 'viewer' : 'workspace';
  try {
    localStorage.setItem(KEY, JSON.stringify({ sheets: current }));
  } catch {
    /* private mode: keep in memory */
  }
  listeners.forEach((l) => l());
}

export function useSheetOpenMode(): SheetOpenMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}

/** What clicking a Library row does: the sheet workspace (linked problem sheet, workspace mode) or the PDF viewer. */
export function rowTarget(r: { kind: string }, linked: Pick<ProblemSheet, 'id'> | undefined, mode: SheetOpenMode): { to: 'sheet'; sheetId: string } | { to: 'viewer' } {
  return r.kind === 'sheet' && linked && mode === 'workspace' ? { to: 'sheet', sheetId: linked.id } : { to: 'viewer' };
}

/** The module's next open sheet: not done, not sample, lowest afterLecture, then title (natural order). */
export function nextOpenSheet(sheets: ProblemSheet[], moduleId: string | undefined, excludeId?: string): ProblemSheet | undefined {
  if (!moduleId) return undefined;
  return sheets
    .filter((s) => s.moduleId === moduleId && !s.done && !s.sample && s.id !== excludeId)
    .sort((a, b) => (a.afterLecture ?? 0) - (b.afterLecture ?? 0) || a.title.localeCompare(b.title, undefined, { numeric: true }))[0];
}
