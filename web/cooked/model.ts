/**
 * "How cooked are you?": a few numbers in, the planner's own answer out. The numbers become one made-up module with that
 * many lectures and sheets, and core's buildPlan lays it out, so this page and the app can never disagree.
 */
import { addDays, buildPlan, diffDays, emptyState, parseISODate, toISODate, weekday, type AppState, type ISODate, type Plan, type WeeklyMinutes } from '@core';
import { DEFAULT_MODULE_OVERHEAD } from '@core/sample';

export interface Inputs {
  lectures: number;
  /** Usual length, minutes. */
  length: number;
  speed: number;
  sheets: number;
  /** Hours on a study day. */
  hours: number;
  /** Study days a week, 1 to 7. */
  days: number;
  by: ISODate;
}

/** What the page assumes, and says it assumes: a third on top for pausing and notes, and the app's usual sheet. */
export const OVERHEAD = DEFAULT_MODULE_OVERHEAD;
export const SHEET_MIN = 150;
export const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export const LIMITS = { lectures: [0, 600], length: [5, 300], sheets: [0, 99], hours: [0.5, 14], days: [1, 7] } as const;

/** An ordinary amount of trouble, due on a Friday about a month away. */
export const startInputs = (today: ISODate): Inputs => ({ lectures: 40, length: 50, speed: 1.5, sheets: 4, hours: 2, days: 5, by: addDays(today, 28 + ((5 - weekday(today) + 7) % 7)) });

/** The furthest day the page takes, and how far ahead the planner looks for an end. */
export const FURTHEST = 366;

/** Which days a week of n study days usually means. Sunday first, as in the app. */
const WEEKS: Record<number, number[]> = { 1: [6], 2: [2, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] };
const weekly = (min: number, days: number) => [0, 1, 2, 3, 4, 5, 6].map((d) => (WEEKS[days].includes(d) ? min : 0)) as WeeklyMinutes;

function stateOf(v: Inputs, today: ISODate): AppState {
  const min = Math.round(v.hours * 60);
  return {
    ...emptyState(today),
    modules: [{ id: 'm', name: 'Lectures', color: '#888888', priority: 2, playbackSpeed: v.speed, overhead: OVERHEAD, origin: 'manual' }],
    lectures: Array.from({ length: v.lectures }, (_, i) => ({
      id: `l${i + 1}`,
      moduleId: 'm',
      index: i + 1,
      title: `Lecture ${i + 1}`,
      durationMin: v.length,
      watchedFraction: 0,
      done: false,
      source: 'manual' as const,
    })),
    sheets: Array.from({ length: v.sheets }, (_, i) => ({
      id: `s${i + 1}`,
      moduleId: 'm',
      title: `Sheet ${i + 1}`,
      estMin: SHEET_MIN,
      afterLecture: Math.round(((i + 1) * v.lectures) / v.sheets),
      progress: 0,
      done: false,
      source: 'manual' as const,
    })),
    availability: { weekly: weekly(min, v.days), overrides: {} },
    // A full day of work every study day: lectures first, kept whole, and sheets as they unlock.
    settings: { startDate: today, targetWeeks: (diffDays(today, v.by) + 1) / 7, lectureBand: [min, min], sheetBand: [0, 0], minChunkMin: 30, bufferDays: 0 },
  };
}

export const planFor = (v: Inputs, today: ISODate): Plan => buildPlan(stateOf(v, today), today, { fresh: true, maxDays: FURTHEST + 1 });

/**
 * The day it is all done. The planner paces work towards the date it is given, so for a date that is too soon it is asked
 * again with later ones: the answer is the first it comes to that everything really fits before.
 */
export function endOf(v: Inputs, today: ISODate, plan: Plan): ISODate | null {
  if (plan.feasible || !plan.finishDate) return plan.finishDate;
  const by = (date: ISODate) => planFor({ ...v, by: date }, today);
  let end = plan.finishDate;
  let p = by(end);
  while (!p.feasible) {
    if (!p.finishDate || diffDays(today, end) > FURTHEST) return plan.finishDate;
    end = p.finishDate > end ? p.finishDate : addDays(end, 1);
    p = by(end);
  }
  while (p.finishDate && p.finishDate < end && p.finishDate > v.by) {
    const sooner = by(p.finishDate);
    if (!sooner.feasible) break;
    end = p.finishDate;
    p = sooner;
  }
  return end;
}

export type Level = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const RATINGS: Record<Level, { name: string; line: string }> = {
  0: { name: 'Still bread', line: 'You are fine. You may have come for the toast.' },
  1: { name: 'Slightly warm', line: 'A few quiet evenings and this never happened.' },
  2: { name: 'Lightly toasted', line: 'It fits, with room for some bad days.' },
  3: { name: 'Golden brown', line: 'It fits. Not much else does.' },
  4: { name: 'Crispy', line: 'So nearly. One of the ways out below does it.' },
  5: { name: 'Well done', line: 'This is not praise. There are ways out below.' },
  6: { name: 'Charcoal', line: 'Trying harder won\u2019t fit this in. The date is the problem, not you.' },
};

/** How much of the time there is this would take. Up to 3 it fits, from 4 it does not: the planner decides which. */
export function levelOf(plan: Plan): Level {
  const load = plan.loadFactor;
  if (plan.feasible) return load <= 0.2 ? 0 : load <= 0.45 ? 1 : load <= 0.75 ? 2 : 3;
  return load <= 1.25 ? 4 : load <= 2 ? 5 : 6;
}

/** Another way to do it, already worked out. */
export interface Way {
  id: 'faster' | 'longer' | 'both' | 'leave' | 'later' | 'least' | 'start' | 'slower';
  speed?: number;
  hours?: number;
  leave?: number;
  date?: ISODate;
  /** The day it would all be done. */
  finish: ISODate | null;
  fits: boolean;
}

/** The smallest whole number in (lo, hi] that passes, when hi is known to. */
function smallest(lo: number, hi: number, passes: (n: number) => boolean): number {
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (passes(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Nobody follows a lecture faster than this for weeks, and nobody should study longer. */
const FASTEST = 2;
const LONGEST = 8;

function waysOut(v: Inputs, today: ISODate, end: ISODate | null): Way[] {
  const at = (change: Partial<Inputs>) => {
    const w = { ...v, ...change };
    const p = planFor(w, today);
    return { finish: endOf(w, today, p), fits: p.feasible };
  };
  const out: Way[] = [];
  const faster = v.lectures ? SPEEDS.filter((s) => s > v.speed && s <= FASTEST) : [];
  const speed = faster.find((s) => at({ speed: s }).fits) ?? faster[faster.length - 1];
  const hours = v.hours + 0.5 <= LONGEST ? v.hours + 0.5 : undefined;
  const a: Way | null = speed ? { id: 'faster', speed, ...at({ speed }) } : null;
  const b: Way | null = hours ? { id: 'longer', hours, ...at({ hours }) } : null;
  if (a?.fits) out.push(a);
  if (b?.fits) out.push(b);
  if (!out.length && a && b) {
    const both: Way = { id: 'both', speed, hours, ...at({ speed, hours }) };
    out.push(both.fits ? both : a.finish && (!b.finish || a.finish <= b.finish) ? a : b);
  } else if (!out.length && (a || b)) out.push((a ?? b)!);
  // Leaving lectures out only helps if the sheets fit without them.
  if (v.lectures && at({ lectures: 0 }).fits) {
    const leave = smallest(0, v.lectures, (n) => at({ lectures: v.lectures - n }).fits);
    out.push({ id: 'leave', leave, ...at({ lectures: v.lectures - leave }) });
  }
  if (end) out.push({ id: 'later', date: end, finish: end, fits: true });
  return out.slice(0, 4);
}

/** When it fits there is nothing to fix, only how much slack there is. */
function slack(v: Inputs, today: ISODate): Way[] {
  const out: Way[] = [];
  const last = diffDays(today, v.by);
  const from = (day: number) => planFor(v, addDays(today, day));
  if (last > 0) {
    // The last start that still makes it.
    const late = smallest(0, last + 1, (n) => n > last || !from(n).feasible) - 1;
    if (late > 0) out.push({ id: 'start', date: addDays(today, late), finish: from(late).finishDate, fits: true });
  }
  const steps = Math.round(v.hours * 6);
  const least = smallest(0, steps, (n) => planFor({ ...v, hours: n / 6 }, today).feasible);
  if (least < steps) out.push({ id: 'least', hours: least / 6, finish: planFor({ ...v, hours: least / 6 }, today).finishDate, fits: true });
  if (v.speed > 1 && v.lectures) {
    const p = planFor({ ...v, speed: 1 }, today);
    if (p.feasible) out.push({ id: 'slower', speed: 1, finish: p.finishDate, fits: true });
  }
  return out;
}

export interface Answer {
  plan: Plan;
  /** The day it is all done, or null when that is more than a year away. */
  end: ISODate | null;
  level: Level;
  /** Minutes of recordings at normal speed. */
  recordingMin: number;
  ways: Way[];
}

/** Null when the date has already gone. */
export function answer(v: Inputs, today: ISODate): Answer | null {
  if (v.by < today) return null;
  const plan = planFor(v, today);
  const none = v.lectures + v.sheets === 0;
  const end = endOf(v, today, plan);
  return { plan, end, level: none ? 0 : levelOf(plan), recordingMin: v.lectures * v.length, ways: none ? [] : plan.feasible ? slack(v, today) : waysOut(v, today, end) };
}

/* ---------------- the numbers in a link, after the # ---------------- */

const KEYS = { lectures: 'behind', length: 'minutes', speed: 'speed', sheets: 'sheets', hours: 'hours', days: 'days' } as const;

export function toHash(v: Inputs): string {
  const q = new URLSearchParams(Object.entries(KEYS).map(([k, name]) => [name, String(v[k as keyof typeof KEYS])]));
  q.set('by', v.by);
  return `#${q}`;
}

export const clamp = (k: keyof typeof LIMITS, n: number) => Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], k === 'hours' ? Math.round(n * 6) / 6 : Math.round(n)));

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && toISODate(parseISODate(s)) === s;

/** Whatever a link says, within reason. Anything missing or odd keeps the starting number. */
export function fromHash(hash: string, today: ISODate): Inputs {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const v = startInputs(today);
  for (const [k, name] of Object.entries(KEYS) as [keyof typeof KEYS, string][]) {
    const raw = q.get(name);
    const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
    if (!Number.isFinite(n)) continue;
    if (k === 'speed') v.speed = SPEEDS.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));
    else v[k] = clamp(k, n);
  }
  const by = q.get('by');
  if (by && isDate(by) && diffDays(today, by) <= FURTHEST) v.by = by;
  return v;
}
