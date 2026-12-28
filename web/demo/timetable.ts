/** A made-up timetable: when each of the demo's lectures was recorded, and the calendar those times come from. */
import { addDays, weekday } from '../../core/src/dates';
import { calendarFromIcs } from '../../core/src/ics';
import type { AppState, CalendarFeed, Lecture } from '../../core/src/types';

/** Codes in the usual shape, DM for demo. */
const TIMES: Record<string, { code: string; days: number[]; at: number; room: string }> = {
  'demo-m1': { code: 'DM201', days: [1, 2, 4], at: 10, room: 'Room 1' },
  'demo-m2': { code: 'DM202', days: [1, 3, 5], at: 11, room: 'Room 2' },
  'demo-m3': { code: 'DM203', days: [2, 4, 5], at: 12, room: 'Room 1' },
  'demo-m4': { code: 'DM204', days: [1, 3, 4], at: 14, room: 'Room 3' },
  'demo-m5': { code: 'DM205', days: [2, 3, 5], at: 15, room: 'Room 2' },
};
const SEMINARS = [
  { code: 'DM201', day: 3, at: 16 },
  { code: 'DM202', day: 1, at: 16 },
];
const DAY_NAMES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const two = (n: number) => String(n).padStart(2, '0');

/** The last 30 slots of each module that are over by now, in order: three lectures a week for ten weeks. */
export function recordedDates(lectures: Lecture[], now: Date, day: string): Lecture[] {
  const slots = new Map<string, string[]>();
  for (const [id, t] of Object.entries(TIMES)) {
    const need = lectures.filter((l) => l.moduleId === id).length;
    const found: string[] = [];
    for (let d = day; found.length < need; d = addDays(d, -1)) {
      const at = `${d}T${two(t.at)}:00:00`;
      if (t.days.includes(weekday(d)) && new Date(at).getTime() + 3600_000 <= now.getTime()) found.unshift(at);
    }
    slots.set(id, found);
  }
  return lectures.map((l) => ({ ...l, recordedAt: slots.get(l.moduleId)?.[l.index - 1] }));
}

export function startCalendar(names: Pick<AppState, 'modules'>, day: string): CalendarFeed {
  const event = (code: string, what: string, room: string, days: number[], hour: number) => {
    let first = addDays(day, -7);
    while (!days.includes(weekday(first))) first = addDays(first, 1);
    const date = first.replaceAll('-', '');
    return ['BEGIN:VEVENT', `UID:${code}-${what}`, `SUMMARY:${code} ${what}`, `LOCATION:${room}`, `DTSTART:${date}T${two(hour)}0000`, `DTEND:${date}T${two(hour + 1)}0000`, `RRULE:FREQ=WEEKLY;BYDAY=${days.map((d) => DAY_NAMES[d]).join(',')}`, 'END:VEVENT'];
  };
  const events = [
    ...names.modules.map((m) => TIMES[m.id]).flatMap((t) => event(t.code, 'Lecture', t.room, t.days, t.at)),
    ...SEMINARS.flatMap((s) => event(s.code, 'Seminar', 'Room 4', [s.day], s.at)),
  ];
  return calendarFromIcs(['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n'), { id: 'demo-timetable', name: 'Made-up timetable', today: day, days: 70 }).feed;
}

export const codeOf = (moduleId: string) => TIMES[moduleId]?.code;
