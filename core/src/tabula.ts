/**
 * Your own timetable from Tabula, Warwick's timetable site, in the form its API documents:
 * https://warwick.ac.uk/services/idg/services-support/web/tabula/api/timetabling/member-events/
 * Of each event only the module, the type of class, the time and the place are read. Who teaches it, their addresses,
 * comments and everything else in the reply are dropped here and never stored.
 */
import { addDays } from './dates';
import { feedOf, wallToInstant, type Occurrence, type ZoneOpts } from './ics';
import type { CalendarFeed, ISODate } from './types';

export const TABULA_FEED_ID = 'tabula';
export const TABULA_ORIGINS = ['https://tabula.warwick.ac.uk/*'];
export const TABULA_PAGE = 'https://tabula.warwick.ac.uk/profiles/timetable';
/** Half a year ahead, or to the end of the academic year if that is sooner: next year's timetable is a separate one. */
const DAYS = 182;
const MAX_EVENTS = 5000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const tabulaDate = (d: ISODate) => `${d.slice(8, 10)}-${MONTHS[Number(d.slice(5, 7)) - 1]}-${d.slice(0, 4)}`;

/** The days asked for. Tabula's academic years start on 1 August. */
export function tabulaRange(today: ISODate): { from: ISODate; to: ISODate; year: string } {
  const y = Number(today.slice(0, 4)) - (today.slice(5, 7) < '08' ? 1 : 0);
  const end = `${y + 1}-07-31`;
  const far = addDays(today, DAYS - 1);
  const yy = (n: number) => String(n % 100).padStart(2, '0');
  return { from: today, to: far < end ? far : end, year: `${yy(y)}/${yy(y + 1)}` };
}

/** `me` is whoever is signed in, so nobody's university number is needed or sent. */
export function tabulaUrl(today: ISODate): string {
  const r = tabulaRange(today);
  const q = new URLSearchParams({ academicYear: r.year, start: tabulaDate(r.from), end: tabulaDate(r.to) });
  return `https://tabula.warwick.ac.uk/api/v1/member/me/timetable/events?${q}`;
}

const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '');

/** `startDateTime` has its time zone; the older `start` is a time in Warwick. */
function instant(zoned: unknown, local: unknown): number {
  const z = /^(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d))/.exec(text(zoned));
  if (z) return Date.parse(z[1]);
  const l = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(text(local));
  if (!l) return NaN;
  const [y, mo, d, h, mi] = l.slice(1).map(Number);
  return wallToInstant({ y, mo, d, h, mi, s: 0 }, 'Europe/London');
}

/** Throws when the reply is not a timetable. */
export function calendarFromTabula(reply: unknown, o: { today: ISODate; importedAt?: string } & ZoneOpts): CalendarFeed {
  const events = (reply as { success?: unknown; events?: unknown } | null)?.events;
  if ((reply as { success?: unknown } | null)?.success !== true || !Array.isArray(events)) throw new Error('Not a Tabula timetable.');
  const { from, to } = tabulaRange(o.today);
  const occurrences: Occurrence[] = [];
  for (const e of events.slice(0, MAX_EVENTS) as Record<string, unknown>[]) {
    if (!e || typeof e !== 'object') continue;
    const start = instant(e.startDateTime, e.start);
    const end = instant(e.endDateTime, e.end);
    if (!(end > start) || end - start > 86_400_000) continue;
    const place = text((e.location as { name?: unknown } | null)?.name).trim();
    occurrences.push({
      uid: text(e.uid),
      // The university's own word for the type decides; the name ("CS118L") only hints at it.
      summary: `${text(e.context) || text(e.name)} ${text(e.eventType)}`.trim(),
      detail: `${text(e.name)} ${text(e.title)}`.trim(),
      ...(place ? { location: place } : {}),
      allDay: false,
      start,
      end,
    });
  }
  // A reply that has events, none of which can be read, means that Tabula changed. That is not an empty timetable.
  if (events.length && !occurrences.length) throw new Error('Not a Tabula timetable.');
  const midnight = (d: ISODate) => wallToInstant({ y: +d.slice(0, 4), mo: +d.slice(5, 7), d: +d.slice(8), h: 0, mi: 0, s: 0 }, o.zone);
  const first = midnight(from);
  const after = midnight(addDays(to, 1));
  const kept = occurrences.filter((x) => x.end > first && x.start < after);
  return feedOf(kept, { ...o, id: TABULA_FEED_ID, name: 'Tabula', from, to });
}
