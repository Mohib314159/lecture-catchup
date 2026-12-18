import type { ISODate } from './types';

/** Local-date helpers. All dates are 'YYYY-MM-DD' in local time; never use UTC parsing for them. */
export function toISODate(d: Date): ISODate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseISODate(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: ISODate, n: number): ISODate {
  const d = parseISODate(s);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** Whole days from a to b (b - a). */
export function diffDays(a: ISODate, b: ISODate): number {
  const ms = parseISODate(b).getTime() - parseISODate(a).getTime();
  return Math.round(ms / 86_400_000);
}

export function weekday(s: ISODate): number {
  return parseISODate(s).getDay();
}

export function today(): ISODate {
  return toISODate(new Date());
}

export function targetDateOf(startDate: ISODate, targetWeeks: number): ISODate {
  return addDays(startDate, Math.max(1, Math.round(targetWeeks * 7)) - 1);
}
