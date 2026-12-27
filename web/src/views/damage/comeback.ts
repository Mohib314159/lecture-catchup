/**
 * The way back, from what the app wrote down as it happened: the day each lecture was recorded and the day it was
 * finished. Nothing is guessed, filled in or smoothed. Lectures ticked in bulk or imported as done say nothing about
 * when they were watched, so they are in none of the numbers. If one date is missing there is no comeback to show.
 */
import { diffDays, toISODate, type AppState, type CompletionSource, type ISODate } from '@core';
import type { ComebackFacts } from '../../share/types';
import { dayMonth } from '../../share/words';

export interface Comeback {
  from: { date: ISODate; left: number };
  now: number;
  /** Lectures finished after that evening. New ones came out meanwhile, so this can be more than the fall. */
  watched: number;
  /** Every day since then on which a lecture came out or was finished, with what was left that evening. Ends today. */
  points: { date: ISODate; left: number }[];
}

const REAL: CompletionSource[] = ['coverage', 'final-window', 'overlay', 'app'];
/** Two real days at least this far apart, or it is only a good day. */
const APART = 7;

const dayOf = (at?: string): ISODate | null => {
  const d = at ? new Date(at) : null;
  return d && !Number.isNaN(d.getTime()) ? toISODate(d) : null;
};

export function comebackOf(state: AppState, today: ISODate): Comeback | null {
  const active = new Set(state.modules.filter((m) => !m.archived).map((m) => m.id));
  const lectures: { out: ISODate; done: ISODate | null }[] = [];
  let now = 0;
  for (const l of state.lectures) {
    if (!active.has(l.moduleId) || l.sample) continue;
    if (l.done && !REAL.includes(l.completion?.source as CompletionSource)) continue;
    const out = dayOf(l.recordedAt);
    const done = l.done ? dayOf(l.doneAt) : null;
    if (!out || (l.done && !done)) return null;
    if (!l.done) now++;
    lectures.push({ out, done });
  }
  const left = (day: ISODate) => lectures.filter((l) => l.out <= day && (!l.done || l.done > day)).length;

  // The app was there on the days it saw something finished. Before the first of them it knows nothing.
  const seen = [...new Set(lectures.flatMap((l) => (l.done && l.done <= today ? [l.done] : [])))].sort();
  const last = seen[seen.length - 1];
  let from: Comeback['from'] | null = null;
  for (const date of seen) {
    const n = left(date);
    if (diffDays(date, last) >= APART && (!from || n > from.left)) from = { date, left: n };
  }
  if (!from || now >= from.left) return null;
  const start = from.date;
  const days = [...new Set(lectures.flatMap((l) => [l.out, l.done ?? l.out]))].filter((d) => d >= start && d < today).sort();
  const watched = lectures.filter((l) => l.done && l.done > start && l.done <= today).length;
  return { from, now, watched, points: [...days.map((date) => ({ date, left: left(date) })), { date: today, left: now }] };
}

export const comebackFacts = (c: Comeback): Omit<ComebackFacts, 'details'> => ({
  then: { day: dayMonth(c.from.date), left: c.from.left },
  now: c.now,
  watched: c.watched,
  points: c.points.map((p) => ({ x: diffDays(c.from.date, p.date), day: dayMonth(p.date), left: p.left })),
});
