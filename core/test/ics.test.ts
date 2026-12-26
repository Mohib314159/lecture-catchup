/** ICS import: realistic Warwick-timetable-style samples, time zones, repeats and busy-minute merging. */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'Europe/London';

import { describe, it, expect } from 'vitest';
import {
  busyBlocks,
  busyMinutes,
  calendarDays,
  calendarFromIcs,
  classesOn,
  expandIcs,
  parseDuration,
  parseIcs,
  recomputeBusy,
  recordingOf,
  resolveZone,
} from '../src/ics';
import type { AppState, WeeklyMinutes } from '../src/types';

const cal = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Tabula//University of Warwick IT Services//EN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:My timetable',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/London',
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:+0000',
    'TZOFFSETTO:+0100',
    'DTSTART:19810329T010000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'TZNAME:BST',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0000',
    'DTSTART:19961027T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'TZNAME:GMT',
    'END:STANDARD',
    'END:VTIMEZONE',
    ...events,
    'END:VCALENDAR',
  ].join('\r\n');

const ev = (...lines: string[]) => ['BEGIN:VEVENT', 'DTSTAMP:20261001T120000Z', ...lines, 'END:VEVENT'].join('\r\n');

const busyFor = (text: string, from: string, to: string, window?: [number, number]) => {
  const { occurrences } = expandIcs(parseIcs(text), from, to);
  return busyMinutes([busyBlocks(occurrences, from, to)], window);
};

describe('parsing', () => {
  it('unfolds lines, unescapes text and ignores VALARM properties', () => {
    const text = cal(
      ev(
        'UID:ma3g1-lec@tabula',
        'SUMMARY:MA3G1 Lecture\\, Theory of PDEs \\; room',
        '  MS.02',
        'DTSTART;TZID=Europe/London:20261006T100000',
        'DTEND;TZID=Europe/London:20261006T110000',
        'BEGIN:VALARM',
        'TRIGGER:-PT15M',
        'DURATION:PT5H',
        'ACTION:DISPLAY',
        'END:VALARM',
      ),
    );
    const p = parseIcs(text);
    expect(p.events).toHaveLength(1);
    expect(p.events[0].summary).toBe('MA3G1 Lecture, Theory of PDEs ; room MS.02');
    expect(p.events[0].durationMs).toBeUndefined();
    expect(busyFor(text, '2026-10-06', '2026-10-06')).toEqual({ '2026-10-06': 60 });
  });

  it('durations and zones', () => {
    expect(parseDuration('PT1H30M')).toBe(90 * 60_000);
    expect(parseDuration('P1D')).toBe(86_400_000);
    expect(parseDuration('P1W')).toBe(7 * 86_400_000);
    expect(parseDuration('PT')).toBeNull();
    expect(resolveZone('Europe/London')).toBe('Europe/London');
    expect(resolveZone('"GMT Standard Time"')).toBe('Europe/London');
    expect(resolveZone('/mozilla.org/20050126_1/Europe/London')).toBe('Europe/London');
    expect(resolveZone('Nowhere Standard Time')).toBeUndefined();
  });

  it('never throws on junk; unreadable events are counted', () => {
    expect(parseIcs('garbage').events).toEqual([]);
    const p = parseIcs(cal(ev('UID:x', 'SUMMARY:No start')));
    expect(p.invalid).toBe(1);
    expect(() => calendarFromIcs('not a calendar', { id: 'c', name: 'x', today: '2026-12-19' })).toThrow(/iCalendar/);
  });
});

describe('time zones and value types', () => {
  it('TZID times stay at the same wall time across the October clock change', () => {
    const text = cal(
      ev(
        'UID:ma3g1@tabula',
        'SUMMARY:MA3G1 Lecture',
        'DTSTART;TZID=Europe/London:20261020T090000',
        'DTEND;TZID=Europe/London:20261020T100000',
        'RRULE:FREQ=WEEKLY;COUNT=3',
      ),
    );
    const { occurrences } = expandIcs(parseIcs(text), '2026-10-01', '2026-11-30');
    const hours = occurrences.map((o) => new Date(o.start).getHours());
    expect(hours).toEqual([9, 9, 9]); // 20 Oct (BST), 27 Oct and 3 Nov (GMT)
    expect(occurrences.map((o) => new Date(o.start).toISOString())).toEqual([
      '2026-10-20T08:00:00.000Z',
      '2026-10-27T09:00:00.000Z',
      '2026-11-03T09:00:00.000Z',
    ]);
  });

  it('UTC (Z) times convert to the local date and time', () => {
    const text = cal(ev('UID:z', 'DTSTART:20261020T090000Z', 'DTEND:20261020T100000Z'));
    const b = busyBlocks(expandIcs(parseIcs(text), '2026-10-20', '2026-10-20').occurrences, '2026-10-20', '2026-10-20');
    expect(b['2026-10-20']).toEqual([[600, 660]]); // 10:00-11:00 BST
  });

  it('floating times and other zones', () => {
    const text = cal(
      ev('UID:f', 'DTSTART:20261201T140000', 'DURATION:PT1H30M'),
      ev('UID:ny', 'DTSTART;TZID=America/New_York:20261202T090000', 'DTEND;TZID=America/New_York:20261202T100000'),
    );
    const b = busyBlocks(expandIcs(parseIcs(text), '2026-12-01', '2026-12-02').occurrences, '2026-12-01', '2026-12-02');
    expect(b['2026-12-01']).toEqual([[840, 930]]);
    expect(b['2026-12-02']).toEqual([[840, 900]]); // 09:00 New York = 14:00 London
  });

  it('all-day events block the whole study window; transparent and cancelled events are skipped', () => {
    const text = cal(
      ev('UID:a', 'SUMMARY:Open day (busy)', 'DTSTART;VALUE=DATE:20261203', 'DTEND;VALUE=DATE:20261205'),
      ev('UID:b', 'SUMMARY:Birthday', 'DTSTART;VALUE=DATE:20261207', 'TRANSP:TRANSPARENT'),
      ev('UID:c', 'SUMMARY:Cancelled seminar', 'DTSTART;TZID=Europe/London:20261208T100000', 'DTEND;TZID=Europe/London:20261208T110000', 'STATUS:CANCELLED'),
      ev('UID:d', 'SUMMARY:Outlook free', 'DTSTART:20261209T100000Z', 'DTEND:20261209T110000Z', 'X-MICROSOFT-CDO-BUSYSTATUS:FREE'),
    );
    expect(busyFor(text, '2026-12-01', '2026-12-10')).toEqual({ '2026-12-03': 840, '2026-12-04': 840 });
  });
});

describe('repeats', () => {
  it('weekly Warwick-style lectures with reading-week EXDATE and UNTIL', () => {
    const text = cal(
      ev(
        'UID:ma3h5@tabula',
        'SUMMARY:MA3H5 Manifolds Lecture',
        'DTSTART;TZID=Europe/London:20261006T100000',
        'DTEND;TZID=Europe/London:20261006T110000',
        'RRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261211T235959Z',
        'EXDATE;TZID=Europe/London:20261110T100000,20261112T100000',
      ),
    );
    const busy = busyFor(text, '2026-10-01', '2026-12-31');
    const dates = Object.keys(busy);
    expect(dates).toHaveLength(2 * 10 - 2); // 10 weeks of Tue+Thu minus reading week
    expect(dates).not.toContain('2026-11-10');
    expect(dates).not.toContain('2026-11-12');
    expect(dates[0]).toBe('2026-10-06');
    expect(dates.at(-1)).toBe('2026-12-10');
    expect(Object.values(busy).every((m) => m === 60)).toBe(true);
  });

  it('COUNT, INTERVAL and DAILY with BYDAY', () => {
    const text = cal(
      ev('UID:fortnight', 'DTSTART;TZID=Europe/London:20261005T120000', 'DTEND;TZID=Europe/London:20261005T130000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=4'),
      ev('UID:gym', 'DTSTART;TZID=Europe/London:20261201T070000', 'DTEND;TZID=Europe/London:20261201T090000', 'RRULE:FREQ=DAILY;COUNT=10;BYDAY=MO,TU,WE,TH,FR'),
    );
    const { occurrences } = expandIcs(parseIcs(text), '2026-10-01', '2026-12-31');
    const fortnight = occurrences.filter((o) => o.uid === 'fortnight').map((o) => new Date(o.start).getDate());
    expect(fortnight).toEqual([5, 19, 2, 16]); // 5 Oct, 19 Oct, 2 Nov, 16 Nov
    const gym = occurrences.filter((o) => o.uid === 'gym');
    expect(gym.every((o) => ![0, 6].includes(new Date(o.start).getDay()))).toBe(true);
    // Only 08:00-09:00 of the 07:00-09:00 gym slot is inside the default study window.
    const busy = busyMinutes([busyBlocks(gym, '2026-12-01', '2026-12-31')]);
    expect(Object.values(busy).every((m) => m === 60)).toBe(true);
  });

  it('a moved instance (RECURRENCE-ID) replaces the original; a cancelled one removes it', () => {
    const text = cal(
      ev('UID:sem@tabula', 'DTSTART;TZID=Europe/London:20261007T140000', 'DTEND;TZID=Europe/London:20261007T150000', 'RRULE:FREQ=WEEKLY;COUNT=4'),
      ev('UID:sem@tabula', 'RECURRENCE-ID;TZID=Europe/London:20261014T140000', 'DTSTART;TZID=Europe/London:20261015T160000', 'DTEND;TZID=Europe/London:20261015T170000'),
      ev('UID:sem@tabula', 'RECURRENCE-ID;TZID=Europe/London:20261021T140000', 'DTSTART;TZID=Europe/London:20261021T140000', 'DTEND;TZID=Europe/London:20261021T150000', 'STATUS:CANCELLED'),
    );
    const busy = busyFor(text, '2026-10-01', '2026-10-31');
    expect(Object.keys(busy)).toEqual(['2026-10-07', '2026-10-15', '2026-10-28']);
  });

  it('weekly Sunday 09:00 keeps its wall time across the March clock change', () => {
    const text = cal(ev('UID:s', 'DTSTART;TZID=Europe/London:20270321T090000', 'DTEND;TZID=Europe/London:20270321T100000', 'RRULE:FREQ=WEEKLY;COUNT=3'));
    const b = busyBlocks(expandIcs(parseIcs(text), '2027-03-20', '2027-04-10').occurrences, '2027-03-20', '2027-04-10');
    expect(b).toEqual({ '2027-03-21': [[540, 600]], '2027-03-28': [[540, 600]], '2027-04-04': [[540, 600]] });
  });

  it('unsupported repeat rules keep only the first occurrence and are counted', () => {
    const text = cal(ev('UID:m', 'DTSTART;TZID=Europe/London:20261201T100000', 'DTEND;TZID=Europe/London:20261201T110000', 'RRULE:FREQ=MONTHLY;BYDAY=1TU'));
    const r = expandIcs(parseIcs(text), '2026-12-01', '2027-03-01');
    expect(r.occurrences).toHaveLength(1);
    expect(r.unsupported).toBe(1);
  });
});

describe('busy minutes', () => {
  it('merges overlaps (within and across calendars) so time is never double-counted', () => {
    const a = cal(
      ev('UID:1', 'DTSTART;TZID=Europe/London:20261201T090000', 'DTEND;TZID=Europe/London:20261201T110000'),
      ev('UID:2', 'DTSTART;TZID=Europe/London:20261201T100000', 'DTEND;TZID=Europe/London:20261201T120000'),
    );
    const b = cal(ev('UID:3', 'DTSTART;TZID=Europe/London:20261201T113000', 'DTEND;TZID=Europe/London:20261201T130000'));
    const blocks = (t: string) => busyBlocks(expandIcs(parseIcs(t), '2026-12-01', '2026-12-01').occurrences, '2026-12-01', '2026-12-01');
    expect(blocks(a)['2026-12-01']).toEqual([[540, 720]]);
    expect(busyMinutes([blocks(a)])).toEqual({ '2026-12-01': 180 });
    expect(busyMinutes([blocks(a), blocks(b)])).toEqual({ '2026-12-01': 240 });
  });

  it('clips to the study window and splits events across midnight', () => {
    const text = cal(ev('UID:late', 'DTSTART;TZID=Europe/London:20261201T210000', 'DTEND;TZID=Europe/London:20261202T010000'));
    expect(busyFor(text, '2026-12-01', '2026-12-02')).toEqual({ '2026-12-01': 60 });
    expect(busyFor(text, '2026-12-01', '2026-12-02', [0, 1440])).toEqual({ '2026-12-01': 180, '2026-12-02': 60 });
    expect(busyFor(text, '2026-12-01', '2026-12-02', [600, 300])).toEqual({ '2026-12-01': 60 }); // invalid window -> default
  });

  it('calendarFromIcs + recomputeBusy: removing a calendar recomputes from the rest', () => {
    const lectures = cal(ev('UID:l', 'DTSTART;TZID=Europe/London:20261221T100000', 'DTEND;TZID=Europe/London:20261221T120000', 'RRULE:FREQ=WEEKLY;COUNT=4'));
    const work = cal(ev('UID:w', 'DTSTART;TZID=Europe/London:20261221T110000', 'DTEND;TZID=Europe/London:20261221T140000'));
    const a = calendarFromIcs(lectures, { id: 'a', name: 'Timetable', today: '2026-12-19', importedAt: 'x' });
    const b = calendarFromIcs(work, { id: 'b', name: 'Shifts', today: '2026-12-19', importedAt: 'x' });
    expect(a.feed.eventCount).toBe(4);
    expect(a.feed.from).toBe('2026-12-19');
    expect(a.feed.to).toBe('2027-06-18');
    const both = recomputeBusy([a.feed, b.feed]);
    expect(both['2026-12-21']).toBe(240); // 10:00-14:00 once, not 2h + 3h
    expect(both['2026-12-28']).toBe(120);
    const onlyA = recomputeBusy([a.feed]);
    expect(onlyA['2026-12-21']).toBe(120);
    expect(recomputeBusy([])).toEqual({});
    expect(recomputeBusy([a.feed], undefined, '2026-12-22')['2026-12-21']).toBeUndefined();

    const st = {
      availability: { weekly: [300, 300, 300, 300, 300, 300, 300] as WeeklyMinutes, overrides: {}, busy: both },
      calendars: [a.feed, b.feed],
    } as Pick<AppState, 'availability' | 'calendars' | 'calendarWindow'>;
    const days = calendarDays(st, '2026-12-19', 14);
    expect(days.map((d) => [d.date, d.busyMin, d.freeMin])).toEqual([
      ['2026-12-21', 240, 60],
      ['2026-12-28', 120, 180],
    ]);
  });
});

describe('timetabled classes', () => {
  // The class wording is made up: Warwick does not document what its export writes.
  const TT = cal(
    ev('UID:1', 'SUMMARY:MA270 Lecture', 'LOCATION:MS.01', 'DTSTART;TZID=Europe/London:20270111T100000', 'DTEND;TZID=Europe/London:20270111T110000', 'RRULE:FREQ=WEEKLY;COUNT=3'),
    ev('UID:2', 'SUMMARY:MA270S1', 'DTSTART;TZID=Europe/London:20270111T140000', 'DTEND;TZID=Europe/London:20270111T150000'),
    ev('UID:3', 'SUMMARY:CS118L', 'DTSTART:20270112T090000Z', 'DTEND:20270112T100000Z'),
    ev('UID:4', 'SUMMARY:Analysis', 'DESCRIPTION:MA2K1-15 lecture with Dr A', 'DTSTART;TZID=Europe/London:20270113T120000', 'DTEND;TZID=Europe/London:20270113T130000'),
    ev('UID:5', 'SUMMARY:Dentist', 'LOCATION:High Street', 'DTSTART;TZID=Europe/London:20270111T160000', 'DTEND;TZID=Europe/London:20270111T170000'),
    ev('UID:6', 'SUMMARY:ST220', 'DTSTART;TZID=Europe/London:20270114T120000', 'DTEND;TZID=Europe/London:20270114T130000'),
  );
  const { feed } = calendarFromIcs(TT, { id: 't', name: 'Timetable', today: '2027-01-11', importedAt: 'x', zone: 'Europe/London' });

  it('knows the short forms LEC, SEM and TUT', () => {
    const one = (summary: string) =>
      calendarFromIcs(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nSUMMARY:${summary}\nDTSTART:20270111T100000Z\nDTEND:20270111T110000Z\nEND:VEVENT\nEND:VCALENDAR`, {
        id: 'a', name: 'a', today: '2027-01-11', zone: 'Europe/London',
      }).feed.classes?.[0].type;
    expect(one('IB133 Accounting LEC/02')).toBe('lecture');
    expect(one('PS111-30/SEM/14 Group B2')).toBe('seminar');
    expect(one('PS111 Week 3')).toBe('class');
  });
  it('finds the module, type, time and place of each class, and keeps nothing about other events', () => {
    expect(feed.classes?.map((c) => [c.date, c.start, c.end, c.code, c.type, c.place])).toEqual([
      ['2027-01-11', 600, 660, 'MA270', 'lecture', 'MS.01'],
      ['2027-01-11', 840, 900, 'MA270', 'seminar', undefined],
      ['2027-01-12', 540, 600, 'CS118', 'lecture', undefined],
      ['2027-01-13', 720, 780, 'MA2K1', 'lecture', undefined],
      ['2027-01-14', 720, 780, 'ST220', 'class', undefined],
      ['2027-01-18', 600, 660, 'MA270', 'lecture', 'MS.01'],
      ['2027-01-25', 600, 660, 'MA270', 'lecture', 'MS.01'],
    ]);
    expect(JSON.stringify(feed)).not.toMatch(/Dentist|High Street|Dr A/);
    expect(classesOn([feed, feed], '2027-01-11')).toHaveLength(2);
    expect(classesOn(undefined, '2027-01-11')).toEqual([]);
  });

  it('working from home, only lectures stop taking study time', () => {
    expect(recomputeBusy([feed])['2027-01-11']).toBe(180);
    const home = recomputeBusy([feed], undefined, undefined, true);
    expect(home['2027-01-11']).toBe(120); // seminar and dentist
    expect(home['2027-01-12']).toBeUndefined();
    expect(home['2027-01-14']).toBe(60); // type unknown, so it still counts
    const { classes: _c, homeBlocks: _h, ...old } = feed;
    expect(recomputeBusy([old], undefined, undefined, true)).toEqual(recomputeBusy([feed])); // imported before this existed
  });

  it('matches a lecture to its recording by module, day and start time', () => {
    const [lecture, seminar] = classesOn([feed], '2027-01-11');
    const rec = (id: string, moduleId: string, recordedAt?: string) => ({ id, moduleId, index: 1, title: id, durationMin: 50, done: false, source: 'echo360' as const, recordedAt });
    const state = (lectures: ReturnType<typeof rec>[]) => ({ modules: [{ id: 'm', code: 'MA270' }, { id: 'n', code: 'CS118' }], lectures }) as unknown as Pick<AppState, 'modules' | 'lectures'>;
    expect(recordingOf(state([rec('late', 'm', '2027-01-11T10:40:00.000'), rec('right', 'm', '2027-01-11T10:05:00.000')]), lecture)?.id).toBe('right');
    expect(recordingOf(state([rec('other module', 'n', '2027-01-11T10:00:00.000'), rec('other day', 'm', '2027-01-18T10:00:00.000'), rec('afternoon', 'm', '2027-01-11T15:00:00.000'), rec('undated', 'm')]), lecture)).toBeUndefined();
    expect(recordingOf(state([rec('x', 'm', '2027-01-11T14:00:00.000')]), seminar)).toBeUndefined();
  });
});
