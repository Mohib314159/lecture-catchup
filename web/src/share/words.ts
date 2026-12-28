/** The few phrases the pictures share. Hours are rounded the way Today rounds them. */
import { formatMin } from '../lib/format';
import type { Details, RecapFacts } from './types';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** 98 hours, or 4h 20m while it is under ten. The same rounding as formatLeft, spelled out. */
export function hours(min: number): string {
  if (min >= 600) return `${Math.round(min / 60)} hours`;
  return min % 60 < 0.5 || min % 60 > 59.5 ? plural(Math.round(min / 60), 'hour') : formatMin(min);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** '12 January' */
export function dayMonth(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

/** Under the recap: only time saved is worked out, the rest was counted. */
export const countedBy = (f: RecapFacts) => (f.estimate ? 'Counted by Catch-up, time saved is an estimate' : 'Counted by Catch-up');

export const fellTo = (b: { before: number; after: number }) => `${plural(b.before, 'lecture')} behind before, ${b.after || 'none'} now.`;

/** What was switched on for a recap. Here a module's number is how many of its lectures were finished. */
export function recapNotes(d: Details): string[] {
  const who = [d.name, d.university].filter(Boolean).join(', ');
  return [...(who ? [who] : []), ...(d.modules?.length ? [`Lectures: ${d.modules.map((m) => `${m.label}\u00a0${m.left}`).join(', ')}`] : [])];
}
