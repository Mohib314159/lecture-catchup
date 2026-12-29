/** Imported calendars and the study time they take. Every change recomputes availability.busy, never adds to it. */
import type { AppState, CalendarFeed } from '@core';
import { recomputeBusy } from '@core/ics';
import { getState, mutate } from './store';

/** New calendar list, with availability.busy replaced for every date any old or new calendar covers. */
export function withCalendars(s: AppState, next: CalendarFeed[], window = s.calendarWindow, fromHome = s.prefs?.workFromHome === true): AppState {
  const ranges = [...(s.calendars ?? []), ...next].filter((c) => c.from && c.to);
  const keep: Record<string, number> = {};
  for (const [d, m] of Object.entries(s.availability.busy ?? {})) if (!ranges.some((c) => d >= c.from! && d <= c.to!)) keep[d] = m;
  const busy = { ...keep, ...recomputeBusy(next, window, undefined, fromHome) };
  const out: AppState = { ...s, calendars: next, availability: { ...s.availability, busy } };
  if (window) out.calendarWindow = window;
  return out;
}

/** Working from home: lectures stop taking study time (you watch the recordings); other classes still do. */
export function setWorkFromHome(on: boolean): void {
  mutate((s) => {
    const next = withCalendars(s, s.calendars ?? [], s.calendarWindow, on);
    return { ...next, prefs: { ...next.prefs, workFromHome: on } as AppState['prefs'] };
  });
}

export type CalendarSnapshot = Pick<AppState, 'calendars' | 'calendarWindow'> & { busy: AppState['availability']['busy'] };

/** For Undo: the calendars and the busy time they gave. */
export function snapshotCalendars(): CalendarSnapshot {
  const s = getState();
  return { calendars: s.calendars, calendarWindow: s.calendarWindow, busy: s.availability.busy };
}

export function restoreCalendars(prev: CalendarSnapshot): void {
  mutate((s) => {
    const out: AppState = { ...s, calendars: prev.calendars, availability: { ...s.availability, busy: prev.busy } };
    if (prev.calendarWindow) out.calendarWindow = prev.calendarWindow;
    else delete out.calendarWindow;
    return out;
  });
}
