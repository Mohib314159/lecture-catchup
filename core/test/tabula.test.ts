/** Tabula's reply, in the form Warwick documents it (names and numbers made up), as a calendar. */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'Europe/London';

import { describe, expect, it } from 'vitest';
import { calendarFromTabula, tabulaRange, tabulaUrl } from '../src/tabula';
import { classesOn, recomputeBusy } from '../src/ics';

const ev = (o: Record<string, unknown>) => ({
  uid: 'a1',
  name: 'MA270L',
  title: '',
  description: 'Taught by A Person',
  eventType: 'Lecture',
  context: 'MA270',
  parent: { shortName: 'MA270', fullName: 'Analysis 3' },
  comments: 'call me',
  staffUniversityIds: ['0000001'],
  staff: [{ firstName: 'A', lastName: 'Person', email: 'a.person@example.invalid', userType: 'Staff' }],
  location: { name: 'MS.01', locationId: '41283' },
  start: '2027-01-12T10:00:00',
  end: '2027-01-12T11:00:00',
  startDateTime: '2027-01-12T10:00:00Z',
  endDateTime: '2027-01-12T11:00:00Z',
  ...o,
});
const reply = (...events: unknown[]) => ({ success: true, status: 'ok', events });
const read = (...events: unknown[]) => calendarFromTabula(reply(...events), { today: '2026-12-29' });

describe('what is asked for', () => {
  it('is your own timetable, half a year ahead, with Tabula dates', () => {
    expect(tabulaUrl('2026-12-29')).toBe('https://tabula.warwick.ac.uk/api/v1/member/me/timetable/events?academicYear=26%2F27&start=29-Dec-2026&end=28-Jun-2027');
  });
  it('stops at the end of the academic year, and starts a new one in August', () => {
    expect(tabulaRange('2027-07-31')).toEqual({ from: '2027-07-31', to: '2027-07-31', year: '26/27' });
    expect(tabulaRange('2027-08-01')).toEqual({ from: '2027-08-01', to: '2028-01-29', year: '27/28' });
    expect(tabulaRange('2099-10-01').year).toBe('99/00');
  });
});

describe('calendarFromTabula', () => {
  it('keeps the module, type, time and place, and nothing about anyone', () => {
    const feed = read(ev({}));
    expect(feed.classes).toEqual([{ date: '2027-01-12', start: 600, end: 660, code: 'MA270', type: 'lecture', place: 'MS.01' }]);
    expect(feed).toMatchObject({ id: 'tabula', from: '2026-12-29', to: '2027-06-28', eventCount: 1 });
    expect(JSON.stringify(feed)).not.toMatch(/Person|example|0000001|call me|a1/);
  });
  it('reads the kinds of class, and lectures take no time when working from home', () => {
    const feed = read(
      ev({}),
      ev({ eventType: 'Seminar', name: 'MA270S', startDateTime: '2027-01-12T13:00:00Z', endDateTime: '2027-01-12T14:00:00Z' }),
      ev({ eventType: 'Practical', context: 'CS141-15', name: 'CS141P', startDateTime: '2027-01-12T15:00:00Z', endDateTime: '2027-01-12T17:00:00Z', location: null }),
      ev({ eventType: 'Something new', name: 'MA270 support class', startDateTime: '2027-01-12T17:00:00Z', endDateTime: '2027-01-12T18:00:00Z' }),
    );
    expect(classesOn([feed], '2027-01-12').map((c) => `${c.code} ${c.type}`)).toEqual(['MA270 lecture', 'MA270 seminar', 'CS141 practical', 'MA270 seminar']);
    expect(recomputeBusy([feed])['2027-01-12']).toBe(300);
    expect(recomputeBusy([feed], undefined, undefined, true)['2027-01-12']).toBe(240);
  });
  it('keeps only the busy time of anything that is not a class', () => {
    const feed = read(ev({ eventType: 'Meeting', context: null, name: 'Tutor meeting', title: 'About me' }));
    expect(feed.classes).toBeUndefined();
    expect(feed.blocks).toEqual({ '2027-01-12': [[600, 660]] });
    expect(JSON.stringify(feed)).not.toMatch(/meeting|About/i);
  });
  it('goes by the time in Warwick, in summer time too, with or without a time zone in the reply', () => {
    const zoned = { startDateTime: '2027-05-04T10:00:00+01:00[Europe/London]', endDateTime: '2027-05-04T11:00:00+01:00[Europe/London]' };
    const old = { startDateTime: undefined, endDateTime: undefined, start: '2027-05-04T10:00:00', end: '2027-05-04T11:00:00' };
    for (const o of [zoned, old]) expect(read(ev(o)).classes).toMatchObject([{ date: '2027-05-04', start: 600, end: 660 }]);
  });
  it('drops what is outside the days asked for, and events it cannot read', () => {
    const past = ev({ startDateTime: '2026-12-01T10:00:00Z', endDateTime: '2026-12-01T11:00:00Z' });
    const back = ev({ endDateTime: '2027-01-12T09:00:00Z' });
    expect(read(ev({}), past, back, null, 'x', {}).eventCount).toBe(1);
    expect(read().eventCount).toBe(0);
  });
  it('refuses anything that is not a timetable', () => {
    for (const x of [null, 'x', {}, { success: false, errors: [] }, { success: true }, reply({ when: 'soon' })]) expect(() => calendarFromTabula(x, { today: '2026-12-29' })).toThrow();
  });
});
