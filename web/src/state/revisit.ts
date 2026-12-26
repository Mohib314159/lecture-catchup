/** Revisit preferences, per device (localStorage) like the assistant and library prefs. */
import { useSyncExternalStore } from 'react';
import { REVISIT_AFTER_DAYS } from '@core';
import { actions, getState } from './store';

export interface RevisitSettings {
  enabled: boolean;
  afterDays: number;
}

const KEY = 'catchup.revisit';

function parse(raw: unknown): RevisitSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<RevisitSettings>;
  const days = Math.round(Number(r.afterDays ?? REVISIT_AFTER_DAYS));
  return {
    enabled: r.enabled !== false,
    afterDays: Number.isFinite(days) ? Math.min(60, Math.max(1, days)) : REVISIT_AFTER_DAYS,
  };
}

function read(): RevisitSettings {
  try {
    return parse(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return parse({});
  }
}

let current = read();
const listeners = new Set<() => void>();

export function setRevisitSettings(patch: Partial<RevisitSettings>): void {
  current = parse({ ...current, ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* private mode: keep in memory */
  }
  // The plan goes by the same delay, and by nothing once Revisit is off.
  if (getState().settings.countRevisit) countRevisitInPlan(current.enabled);
  listeners.forEach((l) => l());
}

/** Let questions due for another look take time in the plan. Kept with the plan's own settings, so every device plans the same. */
export function countRevisitInPlan(on: boolean): void {
  const to = on ? current.afterDays : undefined;
  if (getState().settings.countRevisit !== to) actions.setSettings({ countRevisit: to });
}

export function useRevisitSettings(): RevisitSettings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
