/**
 * Calendar (ICS / iCalendar) import: parse VEVENTs, expand simple repeats, and turn them into
 * busy minutes per local date inside a study window. Pure functions, no dependencies.
 *
 * Supported: DTSTART/DTEND with TZID, UTC ('Z'), floating and all-day (VALUE=DATE) values;
 * DURATION; RRULE FREQ=DAILY/WEEKLY with INTERVAL, COUNT, UNTIL, BYDAY, WKST; EXDATE; RDATE;
 * RECURRENCE-ID overrides (moved or cancelled single instances). TRANSP:TRANSPARENT,
 * STATUS:CANCELLED and Outlook "free" events are skipped. Other repeat rules (monthly, yearly,
 * BYSETPOS ...) keep only their first occurrence and are counted as unsupported.
 *
 * Time zones use the platform's Intl data (no VTIMEZONE parsing). Windows zone names that
 * Outlook writes (e.g. "GMT Standard Time") are mapped to IANA names.
 */
import type { AppState, CalendarFeed, ISODate, Lecture, TimetableClass } from './types';
import { capacityFor } from './scheduler';
import { addDays, diffDays, toISODate } from './dates';

/** Default study window: 08:00 to 22:00 (minutes after local midnight). */
export const DEFAULT_STUDY_WINDOW: [number, number] = [8 * 60, 22 * 60];

export interface IcsDateValue {
  /** date = all-day; utc = ends in Z; zoned = has a TZID we understand; floating = local wall time. */
  kind: 'date' | 'utc' | 'zoned' | 'floating';
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  tz?: string;
}

export interface IcsRule {
  freq: string;
  interval: number;
  count?: number;
  until?: IcsDateValue;
  /** Weekdays, 0 = Sunday ... 6 = Saturday. */
  byDay?: number[];
  wkst: number;
  /** True if the rule uses parts this parser does not expand. */
  unsupported: boolean;
}

export interface IcsEvent {
  uid: string;
  summary: string;
  location?: string;
  /** DESCRIPTION and CATEGORIES, only used to tell which module and type a class is. Never stored. */
  detail?: string;
  start: IcsDateValue;
  end?: IcsDateValue;
  durationMs?: number;
  rule?: IcsRule;
  exdates: IcsDateValue[];
  rdates: IcsDateValue[];
  recurrenceId?: IcsDateValue;
  cancelled: boolean;
  transparent: boolean;
}

export interface IcsParseResult {
  events: IcsEvent[];
  /** VEVENTs without a readable DTSTART. */
  invalid: number;
}

export interface Occurrence {
  uid: string;
  summary: string;
  location?: string;
  detail?: string;
  allDay: boolean;
  /** Timed events: epoch milliseconds. */
  start: number;
  end: number;
  /** All-day events: first date and the day after the last date. */
  startDate?: ISODate;
  endDate?: ISODate;
}

export interface ZoneOpts {
  /** IANA zone for "local" dates and floating times. Defaults to the runtime's local zone. */
  zone?: string;
}

/* ------------------------------------------------------------------ */
/* Time zones                                                          */
/* ------------------------------------------------------------------ */

const WINDOWS_ZONES: Record<string, string> = {
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Romance Standard Time': 'Europe/Paris',
  'Central European Standard Time': 'Europe/Warsaw',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'GTB Standard Time': 'Europe/Bucharest',
  'FLE Standard Time': 'Europe/Kiev',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Russian Standard Time': 'Europe/Moscow',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles',
  'India Standard Time': 'Asia/Kolkata',
  'China Standard Time': 'Asia/Shanghai',
  'Singapore Standard Time': 'Asia/Singapore',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'Arabian Standard Time': 'Asia/Dubai',
  'Pakistan Standard Time': 'Asia/Karachi',
  UTC: 'UTC',
  'Coordinated Universal Time': 'UTC',
};

const dtfCache = new Map<string, Intl.DateTimeFormat | null>();

function formatter(zone: string): Intl.DateTimeFormat | null {
  if (dtfCache.has(zone)) return dtfCache.get(zone)!;
  let f: Intl.DateTimeFormat | null = null;
  try {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    f = null;
  }
  dtfCache.set(zone, f);
  return f;
}

/** IANA zone for an ICS TZID, or undefined if it cannot be resolved (then the time is treated as local). */
export function resolveZone(tzid: string | undefined): string | undefined {
  if (!tzid) return undefined;
  const raw = tzid.replace(/^"|"$/g, '').trim();
  const candidates = [raw, WINDOWS_ZONES[raw], raw.split('/').slice(-2).join('/'), raw.split('/').slice(-3).join('/')];
  for (const c of candidates) if (c && formatter(c)) return c;
  return undefined;
}

interface Wall {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function partsIn(ms: number, zone: string): Wall {
  const f = formatter(zone)!;
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, mi: p.minute, s: p.second };
}

function offsetMs(ms: number, zone: string): number {
  const w = partsIn(ms, zone);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

/** Epoch ms of a wall-clock time in `zone` (or the runtime's local zone). */
export function wallToInstant(w: Wall, zone?: string): number {
  if (!zone) return new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s).getTime();
  const asUtc = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  let t = asUtc - offsetMs(asUtc, zone);
  t = asUtc - offsetMs(t, zone); // second pass settles DST boundaries
  return t;
}

function localWall(ms: number, zone?: string): Wall {
  if (zone) return partsIn(ms, zone);
  const d = new Date(ms);
  return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), s: d.getSeconds() };
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (w: { y: number; mo: number; d: number }): ISODate => `${w.y}-${pad(w.mo)}-${pad(w.d)}`;

/** Wall date + n days (calendar arithmetic, no time zone involved). */
function wallAddDays(w: Wall, n: number): Wall {
  const t = new Date(Date.UTC(w.y, w.mo - 1, w.d + n, w.h, w.mi, w.s));
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: w.h, mi: w.mi, s: w.s };
}

const wallWeekday = (w: Wall) => new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay();
const wallDayNum = (w: Wall) => Math.round(Date.UTC(w.y, w.mo - 1, w.d) / 86_400_000);

function instantOf(v: IcsDateValue, wall: Wall, opts: ZoneOpts): number {
  switch (v.kind) {
    case 'utc':
      return Date.UTC(wall.y, wall.mo - 1, wall.d, wall.h, wall.mi, wall.s);
    case 'zoned':
      return wallToInstant(wall, v.tz);
    default:
      return wallToInstant(wall, opts.zone);
  }
}

/* ------------------------------------------------------------------ */
/* Parsing                                                             */
/* ------------------------------------------------------------------ */

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseLine(line: string): Prop | null {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 1) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts = head.match(/(?:[^;"]|"[^"]*")+/g) ?? [];
  const name = (parts.shift() ?? '').toUpperCase();
  const params: Record<string, string> = {};
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name, params, value };
}

function unescapeText(s: string): string {
  return s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

function parseDateValue(value: string, params: Record<string, string>): IcsDateValue | null {
  const v = value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (!m[4] || params.VALUE === 'DATE') return { kind: 'date', y, mo, d, h: 0, mi: 0, s: 0 };
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const s = Number(m[6] ?? 0);
  if (m[7]) return { kind: 'utc', y, mo, d, h, mi, s };
  const tz = resolveZone(params.TZID);
  return tz ? { kind: 'zoned', y, mo, d, h, mi, s, tz } : { kind: 'floating', y, mo, d, h, mi, s };
}

function parseDateList(value: string, params: Record<string, string>): IcsDateValue[] {
  return value
    .split(',')
    .map((x) => parseDateValue(x.split('/')[0], params)) // RDATE periods: keep the start
    .filter((x): x is IcsDateValue => !!x);
}

/** ISO 8601 duration (P1W, P1D, PT1H30M ...) in milliseconds, or null. */
export function parseDuration(value: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m || value.trim() === 'P' || value.trim().endsWith('T')) return null;
  const [w, d, h, mi, s] = [m[2], m[3], m[4], m[5], m[6]].map((x) => Number(x ?? 0));
  const ms = ((((w * 7 + d) * 24 + h) * 60 + mi) * 60 + s) * 1000;
  return m[1] === '-' ? -ms : ms;
}

const DAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function parseRule(value: string, params: Record<string, string>): IcsRule {
  const parts: Record<string, string> = {};
  for (const kv of value.split(';')) {
    const eq = kv.indexOf('=');
    if (eq > 0) parts[kv.slice(0, eq).toUpperCase()] = kv.slice(eq + 1);
  }
  const freq = (parts.FREQ ?? '').toUpperCase();
  const interval = Math.max(1, Number(parts.INTERVAL) || 1);
  const count = parts.COUNT !== undefined && Number(parts.COUNT) > 0 ? Math.floor(Number(parts.COUNT)) : undefined;
  const until = parts.UNTIL ? parseDateValue(parts.UNTIL, params) ?? undefined : undefined;
  let byDay: number[] | undefined;
  let unsupported = freq !== 'DAILY' && freq !== 'WEEKLY';
  if (parts.BYDAY) {
    byDay = [];
    for (const tok of parts.BYDAY.split(',')) {
      const mm = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(tok.trim());
      if (!mm) continue;
      if (mm[1]) unsupported = true; // "1MO" style only makes sense for monthly/yearly rules
      byDay.push(DAYS[mm[2].toUpperCase()]);
    }
    if (byDay.length === 0) byDay = undefined;
  }
  for (const k of ['BYMONTH', 'BYMONTHDAY', 'BYYEARDAY', 'BYWEEKNO', 'BYSETPOS', 'BYHOUR', 'BYMINUTE', 'BYSECOND']) {
    if (parts[k] !== undefined) unsupported = true;
  }
  const wkst = parts.WKST && DAYS[parts.WKST.toUpperCase()] !== undefined ? DAYS[parts.WKST.toUpperCase()] : 1;
  return { freq, interval, count, until, byDay, wkst, unsupported };
}

/** Parse ICS text into events. Never throws on malformed input; unreadable events are counted in `invalid`. */
export function parseIcs(text: string): IcsParseResult {
  const lines = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n');
  const events: IcsEvent[] = [];
  let invalid = 0;
  const stack: string[] = [];
  let cur: Prop[] | null = null;

  for (const line of lines) {
    if (!line.trim()) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      const comp = p.value.trim().toUpperCase();
      stack.push(comp);
      if (comp === 'VEVENT' && stack.length >= 1) cur = [];
      continue;
    }
    if (p.name === 'END') {
      const comp = stack.pop();
      if (comp === 'VEVENT' && cur) {
        const ev = buildEvent(cur);
        if (ev) events.push(ev);
        else invalid++;
        cur = null;
      }
      continue;
    }
    // Only properties that belong to the VEVENT itself (not a nested VALARM).
    if (cur && stack[stack.length - 1] === 'VEVENT') cur.push(p);
  }
  return { events, invalid };
}

function buildEvent(props: Prop[]): IcsEvent | null {
  const get = (n: string) => props.find((p) => p.name === n);
  const dtstart = get('DTSTART');
  const start = dtstart ? parseDateValue(dtstart.value, dtstart.params) : null;
  if (!start) return null;
  const dtend = get('DTEND');
  const end = dtend ? parseDateValue(dtend.value, dtend.params) ?? undefined : undefined;
  const dur = get('DURATION');
  const durationMs = dur ? parseDuration(dur.value) ?? undefined : undefined;
  const rr = get('RRULE');
  const status = (get('STATUS')?.value ?? '').trim().toUpperCase();
  const transp = (get('TRANSP')?.value ?? '').trim().toUpperCase();
  const msBusy = (get('X-MICROSOFT-CDO-BUSYSTATUS')?.value ?? '').trim().toUpperCase();
  const rid = get('RECURRENCE-ID');
  return {
    uid: (get('UID')?.value ?? '').trim(),
    summary: unescapeText(get('SUMMARY')?.value ?? '').trim(),
    location: get('LOCATION') ? unescapeText(get('LOCATION')!.value).trim() : undefined,
    detail: props.filter((p) => p.name === 'DESCRIPTION' || p.name === 'CATEGORIES').map((p) => unescapeText(p.value)).join('\n') || undefined,
    start,
    end,
    durationMs,
    rule: rr ? parseRule(rr.value, rr.params) : undefined,
    exdates: props.filter((p) => p.name === 'EXDATE').flatMap((p) => parseDateList(p.value, p.params)),
    rdates: props.filter((p) => p.name === 'RDATE').flatMap((p) => parseDateList(p.value, p.params)),
    recurrenceId: rid ? parseDateValue(rid.value, rid.params) ?? undefined : undefined,
    cancelled: status === 'CANCELLED',
    transparent: transp === 'TRANSPARENT' || msBusy === 'FREE',
  };
}

/* ------------------------------------------------------------------ */
/* Expansion                                                           */
/* ------------------------------------------------------------------ */

const MAX_STEPS = 20_000;

function wallOf(v: IcsDateValue): Wall {
  return { y: v.y, mo: v.mo, d: v.d, h: v.h, mi: v.mi, s: v.s };
}

/** Key used to match EXDATE / RECURRENCE-ID against generated instances. */
function instanceKey(ev: IcsEvent, wall: Wall, opts: ZoneOpts): string {
  return ev.start.kind === 'date' ? `d:${isoOf(wall)}` : `t:${instantOf(ev.start, wall, opts)}`;
}

function valueKey(ev: IcsEvent, v: IcsDateValue, opts: ZoneOpts): string {
  if (ev.start.kind === 'date' || v.kind === 'date') return `d:${isoOf(v)}`;
  return `t:${instantOf(v, wallOf(v), opts)}`;
}

/**
 * Expand events into occurrences overlapping [from, to] (local dates, inclusive).
 * Returns how many repeating events used a rule that could not be expanded.
 */
export function expandIcs(parsed: IcsParseResult, from: ISODate, to: ISODate, opts: ZoneOpts = {}): { occurrences: Occurrence[]; unsupported: number } {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const rangeStart = wallToInstant({ y: fy, mo: fm, d: fd, h: 0, mi: 0, s: 0 }, opts.zone);
  const rangeEnd = wallToInstant({ y: ty, mo: tm, d: td + 1, h: 0, mi: 0, s: 0 }, opts.zone);
  const lastDay = wallDayNum({ y: ty, mo: tm, d: td, h: 0, mi: 0, s: 0 });

  // Instances replaced or cancelled by a RECURRENCE-ID event, per UID.
  const replaced = new Map<string, Set<string>>();
  for (const ev of parsed.events) {
    if (!ev.recurrenceId || !ev.uid) continue;
    const master = parsed.events.find((m) => m.uid === ev.uid && !m.recurrenceId);
    const key = master ? valueKey(master, ev.recurrenceId, opts) : valueKey(ev, ev.recurrenceId, opts);
    if (!replaced.has(ev.uid)) replaced.set(ev.uid, new Set());
    replaced.get(ev.uid)!.add(key);
  }

  const out: Occurrence[] = [];
  let unsupported = 0;

  for (const ev of parsed.events) {
    if (ev.cancelled || ev.transparent) continue;
    const allDay = ev.start.kind === 'date';
    const startWall = wallOf(ev.start);
    // Length of one occurrence.
    let lengthMs = 0;
    let lengthDays = 1;
    if (allDay) {
      if (ev.end) lengthDays = Math.max(1, wallDayNum(wallOf(ev.end)) - wallDayNum(startWall));
      else if (ev.durationMs !== undefined) lengthDays = Math.max(1, Math.round(ev.durationMs / 86_400_000));
    } else {
      const s0 = instantOf(ev.start, startWall, opts);
      if (ev.end) lengthMs = instantOf(ev.end, wallOf(ev.end), opts) - s0;
      else if (ev.durationMs !== undefined) lengthMs = ev.durationMs;
      if (!(lengthMs > 0)) continue; // zero-length timed events take no time
    }

    const skip = new Set<string>(ev.exdates.map((x) => valueKey(ev, x, opts)));
    if (!ev.recurrenceId && ev.uid) for (const k of replaced.get(ev.uid) ?? []) skip.add(k);

    const starts: Wall[] = [];
    const rule = ev.rule && !ev.recurrenceId ? ev.rule : undefined;
    if (rule && rule.unsupported) unsupported++;
    if (!rule || rule.unsupported) {
      starts.push(startWall);
    } else {
      starts.push(...expandRule(ev, rule, startWall, lastDay, opts));
    }
    for (const r of ev.recurrenceId ? [] : ev.rdates) starts.push(r.kind === 'date' && !allDay ? { ...wallOf(r), h: startWall.h, mi: startWall.mi, s: startWall.s } : wallOf(r));

    const seen = new Set<string>();
    for (const w of starts) {
      const key = instanceKey(ev, w, opts);
      if (seen.has(key) || skip.has(key)) continue;
      seen.add(key);
      if (allDay) {
        const sd = isoOf(w);
        const ed = isoOf(wallAddDays(w, lengthDays));
        if (diffDays(ed, from) >= 0 || diffDays(to, sd) > 0) continue;
        const s = wallToInstant({ ...w, h: 0, mi: 0, s: 0 }, opts.zone);
        const e = wallToInstant({ ...wallAddDays(w, lengthDays), h: 0, mi: 0, s: 0 }, opts.zone);
        out.push({ uid: ev.uid, summary: ev.summary, location: ev.location, detail: ev.detail, allDay: true, start: s, end: e, startDate: sd, endDate: ed });
      } else {
        const s = instantOf(ev.start, w, opts);
        const e = s + lengthMs;
        if (e <= rangeStart || s >= rangeEnd) continue;
        out.push({ uid: ev.uid, summary: ev.summary, location: ev.location, detail: ev.detail, allDay: false, start: s, end: e });
      }
    }
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end);
  return { occurrences: out, unsupported };
}

function expandRule(ev: IcsEvent, rule: IcsRule, startWall: Wall, lastDay: number, opts: ZoneOpts): Wall[] {
  const out: Wall[] = [startWall]; // DTSTART is always the first instance
  let produced = 1;
  const untilOk = (w: Wall): boolean => {
    if (!rule.until) return true;
    if (rule.until.kind === 'date' || ev.start.kind === 'date') return wallDayNum(w) <= wallDayNum(wallOf(rule.until));
    const u = rule.until.kind === 'utc' ? instantOf(rule.until, wallOf(rule.until), opts) : instantOf(rule.until.kind === 'floating' ? ev.start : rule.until, wallOf(rule.until), opts);
    return instantOf(ev.start, w, opts) <= u;
  };
  const done = () => rule.count !== undefined && produced >= rule.count;
  const startDay = wallDayNum(startWall);

  if (rule.freq === 'DAILY') {
    for (let k = 1; k < MAX_STEPS && !done(); k++) {
      const w = wallAddDays(startWall, k * rule.interval);
      if (wallDayNum(w) > lastDay + 1 || !untilOk(w)) break;
      if (rule.byDay && !rule.byDay.includes(wallWeekday(w))) continue;
      out.push(w);
      produced++;
    }
    return out;
  }

  // WEEKLY
  const days = (rule.byDay ?? [wallWeekday(startWall)]).slice();
  const rel = (d: number) => (d - rule.wkst + 7) % 7;
  days.sort((a, b) => rel(a) - rel(b));
  const weekStart = wallAddDays(startWall, -rel(wallWeekday(startWall)));
  for (let week = 0; week < MAX_STEPS && !done(); week += rule.interval) {
    let stop = false;
    for (const d of days) {
      const w = wallAddDays(weekStart, week * 7 + rel(d));
      const n = wallDayNum(w);
      if (n <= startDay) continue; // DTSTART already counted; nothing before it
      if (n > lastDay + 1 || !untilOk(w)) {
        stop = true;
        break;
      }
      out.push(w);
      produced++;
      if (done()) break;
    }
    if (stop) break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Busy time                                                           */
/* ------------------------------------------------------------------ */

type Interval = [number, number];

export function mergeIntervals(xs: Interval[]): Interval[] {
  const sorted = xs.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const out: Interval[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Busy intervals per local date (minutes after midnight, merged), for occurrences inside [from, to]. */
export function busyBlocks(occurrences: Occurrence[], from: ISODate, to: ISODate, opts: ZoneOpts = {}): Record<ISODate, Interval[]> {
  const raw = new Map<ISODate, Interval[]>();
  const add = (date: ISODate, a: number, b: number) => {
    if (diffDays(from, date) < 0 || diffDays(date, to) < 0) return;
    if (!raw.has(date)) raw.set(date, []);
    raw.get(date)!.push([Math.max(0, a), Math.min(1440, b)]);
  };
  for (const o of occurrences) {
    if (o.allDay && o.startDate && o.endDate) {
      for (let d = o.startDate; diffDays(d, o.endDate) > 0; d = addDays(d, 1)) add(d, 0, 1440);
      continue;
    }
    let t = o.start;
    for (let guard = 0; t < o.end && guard < 400; guard++) {
      const w = localWall(t, opts.zone);
      const nextMidnight = wallToInstant({ ...wallAddDays(w, 1), h: 0, mi: 0, s: 0 }, opts.zone);
      const segEnd = Math.min(o.end, nextMidnight);
      const a = w.h * 60 + w.mi + w.s / 60;
      let b: number;
      if (segEnd >= nextMidnight) b = 1440;
      else {
        const we = localWall(segEnd, opts.zone);
        b = we.h * 60 + we.mi + we.s / 60;
        if (b < a) b = Math.min(1440, a + (segEnd - t) / 60_000); // clocks went back inside the event
      }
      add(isoOf(w), a, b);
      if (segEnd <= t) break;
      t = segEnd;
    }
  }
  const out: Record<ISODate, Interval[]> = {};
  for (const [d, xs] of [...raw.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    out[d] = mergeIntervals(xs).map(([a, b]) => [Math.round(a), Math.round(b)] as Interval);
  }
  return out;
}

/** Sanitised study window [start, end) in minutes; falls back to the default when invalid. */
export function studyWindowOf(w?: [number, number] | null): [number, number] {
  if (!w || !Number.isFinite(w[0]) || !Number.isFinite(w[1])) return DEFAULT_STUDY_WINDOW;
  const a = Math.max(0, Math.min(1440, Math.round(w[0])));
  const b = Math.max(0, Math.min(1440, Math.round(w[1])));
  return b > a ? [a, b] : DEFAULT_STUDY_WINDOW;
}

/**
 * Union of busy blocks from every calendar, clipped to the study window, in minutes per date.
 * Overlaps (within one calendar or across calendars) are counted once.
 */
export function busyMinutes(blockMaps: Record<ISODate, Interval[]>[], window?: [number, number]): Record<ISODate, number> {
  const [ws, we] = studyWindowOf(window);
  const byDate = new Map<ISODate, Interval[]>();
  for (const m of blockMaps) {
    for (const [d, xs] of Object.entries(m ?? {})) {
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d)!.push(...xs.map(([a, b]) => [Math.max(a, ws), Math.min(b, we)] as Interval));
    }
  }
  const out: Record<ISODate, number> = {};
  for (const [d, xs] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const total = mergeIntervals(xs).reduce((acc, [a, b]) => acc + (b - a), 0);
    if (total > 0) out[d] = Math.round(total);
  }
  return out;
}

/** Busy time of a calendar; working from home, lectures take none (their recordings are in the plan instead). */
const blocksOf = (c: CalendarFeed, fromHome: boolean) => (fromHome ? c.homeBlocks : undefined) ?? c.blocks ?? {};

/** availability.busy recomputed from all calendars (dates before `from` dropped). */
export function recomputeBusy(calendars: CalendarFeed[] | undefined, window?: [number, number], from?: ISODate, fromHome = false): Record<ISODate, number> {
  const all = busyMinutes((calendars ?? []).map((c) => blocksOf(c, fromHome)), window);
  if (!from) return all;
  const out: Record<ISODate, number> = {};
  for (const [d, m] of Object.entries(all)) if (d >= from) out[d] = m;
  return out;
}

/* ------------------------------------------------------------------ */
/* Timetabled classes                                                  */
/* ------------------------------------------------------------------ */

/** A module code, with the letter timetables add for the type of class: "MA270", "MA270-15", "CS118L", "CS118S1". */
const CLASS_CODE_RE = /\b([A-Z]{2}[0-9][0-9A-Z][0-9])([A-Z])?\d{0,2}(?![A-Za-z0-9])/;

function classTypeOf(text: string, suffix: string | undefined): TimetableClass['type'] {
  if (/\b(?:seminars?|tutorials?|supervisions?|support class(?:es)?|problems? class(?:es)?)\b/i.test(text)) return 'seminar';
  if (/\b(?:practicals?|labs?|laborator(?:y|ies)|workshops?|computer class(?:es)?)\b/i.test(text)) return 'practical';
  if (/\blectures?\b/i.test(text)) return 'lecture';
  // The short forms timetables print, in capitals: "LEC/02", "(SEM)".
  if (/\bLEC\d*\b/.test(text)) return 'lecture';
  if (/\b(?:SEM|TUT)\d*\b/.test(text)) return 'seminar';
  return suffix === 'L' ? 'lecture' : suffix === 'S' || suffix === 'T' ? 'seminar' : suffix === 'P' ? 'practical' : 'class';
}

/** The university classes among a calendar's events, and which events are lectures. Events without a module code are not looked at further. */
function timetableOf(occurrences: Occurrence[], from: ISODate, to: ISODate, opts: ZoneOpts): { classes: TimetableClass[]; lectures: Set<Occurrence> } {
  const classes: TimetableClass[] = [];
  const lectures = new Set<Occurrence>();
  for (const o of occurrences) {
    if (o.allDay) continue;
    const code = CLASS_CODE_RE.exec(o.summary) ?? CLASS_CODE_RE.exec(o.detail ?? '');
    if (!code) continue;
    const a = localWall(o.start, opts.zone);
    const b = localWall(o.end, opts.zone);
    const date = isoOf(a);
    if (date < from || date > to || isoOf(b) !== date) continue;
    // The title decides; the longer text only when the title does not say.
    let type = classTypeOf(o.summary, code[2]);
    if (type === 'class') type = classTypeOf(o.detail ?? '', undefined);
    if (type === 'lecture') lectures.add(o);
    const cls: TimetableClass = { date, start: a.h * 60 + a.mi, end: b.h * 60 + b.mi, code: code[1], type };
    if (o.location) cls.place = o.location.slice(0, 80);
    classes.push(cls);
  }
  classes.sort((x, y) => x.date.localeCompare(y.date) || x.start - y.start || x.code.localeCompare(y.code));
  return { classes, lectures };
}

/** Classes on a date from every calendar, in time order; the same class in two calendars counts once. */
export function classesOn(calendars: CalendarFeed[] | undefined, date: ISODate): TimetableClass[] {
  const seen = new Set<string>();
  return (calendars ?? [])
    .flatMap((c) => c.classes ?? [])
    .filter((c) => {
      const k = `${c.start}|${c.end}|${c.code}|${c.type}`;
      return c.date === date && !seen.has(k) && !!seen.add(k);
    })
    .sort((x, y) => x.start - y.start || x.code.localeCompare(y.code));
}

/** How far a recording's start may be from the timetabled start. */
const RECORDING_SLACK_MIN = 45;

/** The recording of a timetabled lecture: same module, same day, nearest start time. Undefined until it is posted. */
export function recordingOf(state: Pick<AppState, 'modules' | 'lectures'>, cls: TimetableClass): Lecture | undefined {
  if (cls.type !== 'lecture') return undefined;
  const mods = new Set(state.modules.filter((m) => !m.archived && m.code?.toUpperCase().startsWith(cls.code)).map((m) => m.id));
  let best: Lecture | undefined;
  let bestGap = RECORDING_SLACK_MIN + 1;
  for (const l of state.lectures) {
    // Echo360 times are local wall times; one with a zone is read as local time too.
    const t = mods.has(l.moduleId) && l.recordedAt ? new Date(l.recordedAt) : null;
    if (!t || Number.isNaN(t.getTime()) || toISODate(t) !== cls.date) continue;
    const gap = Math.abs(t.getHours() * 60 + t.getMinutes() - cls.start);
    if (gap < bestGap) {
      best = l;
      bestGap = gap;
    }
  }
  return best;
}

export interface CalendarImport {
  feed: CalendarFeed;
  /** Occurrences in the covered range that count as busy. */
  occurrences: number;
  /** Events that could not be read at all. */
  invalid: number;
}

/**
 * Parse an ICS file into a calendar feed covering `days` days from `today` (default 26 weeks).
 * Throws if the text is not a calendar.
 */
export function calendarFromIcs(
  text: string,
  o: { id: string; name: string; today: ISODate; days?: number; importedAt?: string; url?: string } & ZoneOpts,
): CalendarImport {
  if (!/BEGIN:VCALENDAR/i.test(text ?? '')) throw new Error('This file is not an iCalendar (.ics) file.');
  const parsed = parseIcs(text);
  const from = o.today;
  const to = addDays(o.today, Math.max(1, Math.floor(o.days ?? 182)) - 1);
  const { occurrences, unsupported } = expandIcs(parsed, from, to, o);
  const feed = feedOf(occurrences, { ...o, from, to });
  if (o.url) feed.url = o.url;
  if (unsupported) feed.unsupported = unsupported;
  return { feed, occurrences: occurrences.length, invalid: parsed.invalid };
}

/** The calendar kept for a list of events: busy time and university classes, nothing else about them. */
export function feedOf(occurrences: Occurrence[], o: { id: string; name: string; from: ISODate; to: ISODate; importedAt?: string } & ZoneOpts): CalendarFeed {
  const { from, to } = o;
  const feed: CalendarFeed = {
    id: o.id,
    name: o.name,
    importedAt: o.importedAt ?? new Date().toISOString(),
    eventCount: occurrences.length,
    blocks: busyBlocks(occurrences, from, to, o),
    from,
    to,
  };
  const { classes, lectures } = timetableOf(occurrences, from, to, o);
  if (classes.length) feed.classes = classes;
  if (lectures.size) feed.homeBlocks = busyBlocks(occurrences.filter((x) => !lectures.has(x)), from, to, o);
  return feed;
}

export interface CalendarDay {
  date: ISODate;
  /** Busy minutes inside the study window (all calendars, overlaps once). */
  busyMin: number;
  /** Study time set for the day before calendar time is taken off. */
  plannedMin: number;
  /** What is left for study. */
  freeMin: number;
  /** Busy intervals (merged, unclipped), minutes after midnight. */
  blocks: Interval[];
}

/** Days in [from, from + days) where calendars take study time, for the settings conflict list. */
export function calendarDays(state: Pick<AppState, 'availability' | 'calendars' | 'calendarWindow'>, from: ISODate, days = 28, fromHome = false): CalendarDay[] {
  const busy = busyMinutes((state.calendars ?? []).map((c) => blocksOf(c, fromHome)), state.calendarWindow);
  const out: CalendarDay[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    const b = busy[date] ?? 0;
    if (b <= 0) continue;
    const planned = capacityFor(date, state.availability.weekly, state.availability.overrides ?? {});
    const blocks = mergeIntervals((state.calendars ?? []).flatMap((c) => (blocksOf(c, fromHome)[date] ?? []).map((x) => [x[0], x[1]] as Interval)));
    out.push({ date, busyMin: b, plannedMin: planned, freeMin: Math.max(0, planned - b), blocks });
  }
  return out;
}
