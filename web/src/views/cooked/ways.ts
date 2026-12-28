/**
 * "I'm cooked": what would make the plan fit again. Every way is a small change to the student's own settings, put
 * through the same planner as everything else, so what this page promises is what Plan shows once it is used. Nothing
 * is changed until they pick one, done work is never touched, and no way asks for more than LONGEST in a day.
 */
import {
  addDays,
  buildPlan,
  capacityFor,
  deadlineRisks,
  diffDays,
  type AppState,
  type DeadlineRisk,
  type ISODate,
  type Module,
  type MoodleEvent,
  type Plan,
  type WeeklyMinutes,
} from '@core';
import { levelOf, type Level } from '../../lib/ratings';
import { computeFixes } from '../plan/simulate';

/** A change to settings, and only settings. An override of undefined takes that day's override away. */
export interface Change {
  weekly?: WeeklyMinutes;
  lectureBand?: [number, number];
  sheetBand?: [number, number];
  targetWeeks?: number;
  speeds?: Record<string, number>;
  priorities?: Record<string, Module['priority']>;
  overrides?: Record<ISODate, number | undefined>;
}

export function withChange(s: AppState, c: Change): AppState {
  const settings = { ...s.settings };
  if (c.lectureBand) settings.lectureBand = c.lectureBand;
  if (c.sheetBand) settings.sheetBand = c.sheetBand;
  if (c.targetWeeks !== undefined) settings.targetWeeks = c.targetWeeks;
  const overrides = { ...s.availability.overrides };
  for (const [day, min] of Object.entries(c.overrides ?? {})) {
    if (min === undefined) delete overrides[day];
    else overrides[day] = min;
  }
  const modules =
    c.speeds || c.priorities
      ? s.modules.map((m) => ({ ...m, playbackSpeed: c.speeds?.[m.id] ?? m.playbackSpeed, priority: c.priorities?.[m.id] ?? m.priority }))
      : s.modules;
  return { ...s, settings, modules, availability: { ...s.availability, weekly: c.weekly ?? s.availability.weekly, overrides } };
}

/** The change that puts back what `c` is about to replace. */
export function undoOf(s: AppState, c: Change): Change {
  const byId = new Map(s.modules.map((m) => [m.id, m]));
  const was = <T,>(ids: Record<string, unknown> | undefined, of: (m: Module) => T) =>
    ids && Object.fromEntries(Object.keys(ids).flatMap((id) => (byId.has(id) ? [[id, of(byId.get(id)!)]] : [])));
  return {
    weekly: c.weekly && s.availability.weekly,
    lectureBand: c.lectureBand && s.settings.lectureBand,
    sheetBand: c.sheetBand && s.settings.sheetBand,
    targetWeeks: c.targetWeeks === undefined ? undefined : s.settings.targetWeeks,
    speeds: was(c.speeds, (m) => m.playbackSpeed),
    priorities: was(c.priorities, (m) => m.priority),
    overrides: c.overrides && Object.fromEntries(Object.keys(c.overrides).map((d) => [d, s.availability.overrides?.[d]])),
  };
}

/** What a plan comes to, in the few numbers someone in a hurry needs. */
export interface Outcome {
  finish: ISODate | null;
  target: ISODate;
  /** Days between finishing and the date: negative is late, null is no finish in sight. */
  spare: number | null;
  fits: boolean;
  /** Minutes on a usual study day. */
  dayMin: number;
  /** Deadlines still ahead, and how many of them this plan misses. */
  deadlines: number;
  missed: number;
}

export type WayId = 'due' | 'until' | 'more' | 'faster' | 'both' | 'later' | 'less';

export interface Way extends Outcome {
  id: WayId;
  change: Change;
  /** Extra minutes a day. */
  extra?: number;
  /** Nothing plays slower than this. */
  speed?: number;
  /** The modules whose speed or place in the queue changes. */
  modules?: string[];
  /** The last day of a push that ends, and what it is for. */
  until?: ISODate;
  forTitle?: string;
}

export interface Cooked {
  level: Level;
  now: Outcome;
  /** Work that lands after the date as things are. */
  after: { lectures: number; sheets: number };
  shortfallMin: number;
  /** Deadlines the plan misses, soonest first. */
  risks: DeadlineRisk[];
  ways: Way[];
}

/** Nobody should be told to study longer than this, or to follow lectures faster than this for weeks. */
export const LONGEST = 8 * 60;
export const FASTEST = 2;
const SPEEDS = [1.25, 1.5, 1.75, FASTEST];
/** From this much more a day, a mix that asks for less of it is worth offering too. */
const A_LOT = 60;
/** Easing off keeps a day in hand, and is only offered with this many to give away. */
const ENOUGH_SPARE = 3;

const missed = (r: DeadlineRisk) => r.level === 'at-risk' || r.level === 'impossible';

export function usualDay(weekly: WeeklyMinutes): number {
  const days = weekly.filter((m) => m > 0);
  return days.length ? days.reduce((a, b) => a + b, 0) / days.length : 0;
}

function outcomeOf(state: AppState, today: ISODate, events: MoodleEvent[] | undefined, plan = buildPlan(state, today)): Outcome {
  const risks = deadlineRisks(state, today, events, { plan, simulate: false });
  return {
    finish: plan.finishDate,
    target: plan.targetDate,
    spare: plan.finishDate ? diffDays(plan.finishDate, plan.targetDate) : null,
    fits: plan.feasible,
    dayMin: usualDay(state.availability.weekly),
    deadlines: risks.filter((r) => r.level !== 'overdue').length,
    missed: risks.filter(missed).length,
  };
}

/** What lands after the date, each lecture and sheet once. */
function afterDate(plan: Plan): Cooked['after'] {
  const late = new Set<string>();
  for (const d of plan.days) if (d.date > plan.targetDate) for (const t of d.tasks) late.add(`${t.kind}:${t.refId}`);
  for (const u of plan.unscheduled ?? []) if (u.reason !== 'no-estimate') late.add(`${u.kind}:${u.refId}`);
  const lectures = [...late].filter((k) => k.startsWith('lecture:')).length;
  return { lectures, sheets: late.size - lectures };
}

/** Everything slower than `speed` that still has lectures to watch, brought up to it. */
function sped(state: AppState, speed: number): Record<string, number> | null {
  const open = new Set(state.lectures.filter((l) => !l.done && l.durationMin > 0).map((l) => l.moduleId));
  const slow = state.modules.filter((m) => !m.archived && open.has(m.id) && m.playbackSpeed < speed);
  return slow.length ? Object.fromEntries(slow.map((m) => [m.id, speed])) : null;
}

export function cookedOf(state: AppState, today: ISODate, plan: Plan, events?: MoodleEvent[]): Cooked {
  const now = outcomeOf(state, today, events, plan);
  const risks = deadlineRisks(state, today, events, { plan }).filter(missed);
  const level = levelOf(plan);
  const out: Cooked = {
    // A deadline that is missed on the way is not "it fits", however well the end date looks.
    level: risks.length && level < 4 ? 4 : level,
    now,
    after: afterDate(plan),
    shortfallMin: plan.feasible ? 0 : plan.shortfallMin,
    risks,
    ways: [],
  };
  if (plan.totals.remainingMin <= 0) return out;

  const way = (id: WayId, change: Change, about: Partial<Way> = {}): Way => ({ id, change, ...about, ...outcomeOf(withChange(state, change), today, events) });
  const longest = Math.max(LONGEST, ...state.availability.weekly);
  const { ways } = out;

  // Something is due before the plan gets to it. Changing the order costs no time, so it comes first: the modules it is
  // for go to the front and, if that is not enough, the others also go to the back.
  const first = new Set(risks.flatMap((r) => (r.moduleId ? [r.moduleId] : [])));
  if (first.size) {
    const order = (back: boolean): Change => ({
      priorities: Object.fromEntries(state.modules.filter((m) => !m.archived && (first.has(m.id) ? m.priority !== 3 : back && m.priority !== 1)).map((m) => [m.id, first.has(m.id) ? 3 : 1])),
    });
    for (const back of [false, true]) {
      const change = order(back);
      if (!Object.keys(change.priorities!).length) continue;
      const w = way('due', change, { modules: [...first] });
      if (w.missed >= now.missed) continue;
      ways.push(w);
      break;
    }
  }
  if (plan.feasible) {
    const push = risks.find((r) => r.fix?.extraMinPerDay);
    if (push) {
      const extra = push.fix!.extraMinPerDay!;
      const overrides: Record<ISODate, number> = {};
      for (let d = today; d <= push.dueDate; d = addDays(d, 1)) overrides[d] = capacityFor(d, state.availability.weekly, state.availability.overrides ?? {}) + extra;
      if (Math.max(...Object.values(overrides)) <= longest) {
        const w = way('until', { overrides }, { extra, until: push.dueDate, forTitle: push.title });
        if (w.missed < now.missed) ways.push(w);
      }
    }
    if (!risks.length && (now.spare ?? 0) >= ENOUGH_SPARE) {
      const w = easier(state, today, way);
      if (w) ways.push(w);
    }
    return out;
  }

  const fixes = computeFixes(state, today, plan);
  const more = (s: AppState) => {
    const f = s === state ? fixes.moreTime : computeFixes(s, today, buildPlan(s, today)).moreTime;
    return f && Math.max(...f.weekly) <= longest ? f : null;
  };
  const time = more(state);
  if (time) ways.push(way('more', { weekly: time.weekly, lectureBand: time.lectureBand, sheetBand: time.sheetBand }, { extra: time.extraMin }));

  let fast: Way | null = null;
  for (const speed of SPEEDS) {
    const speeds = sped(state, speed);
    if (!speeds) continue;
    fast = way('faster', { speeds }, { speed, modules: Object.keys(speeds) });
    if (fast.fits) break;
  }
  if (fast?.fits) ways.push(fast);
  else if (fast && (!time || time.extraMin >= A_LOT)) {
    const f = more(withChange(state, fast.change));
    if (f && (!time || time.extraMin - f.extraMin >= 30)) ways.push(way('both', { ...fast.change, weekly: f.weekly, lectureBand: f.lectureBand, sheetBand: f.sheetBand }, { extra: f.extraMin, speed: fast.speed, modules: fast.modules }));
    // Not enough on its own, but worth showing if it brings the end nearer.
    else if (!time && !f && fast.finish && (!now.finish || fast.finish < now.finish)) ways.push(fast);
  }
  if (fixes.moveTarget) ways.push(way('later', { targetWeeks: fixes.moveTarget.targetWeeks }));
  return out;
}

/** The shortest usual day, in steps of a quarter of an hour, that still finishes with a day in hand and misses nothing. */
function easier(state: AppState, today: ISODate, way: (id: WayId, change: Change, about?: Partial<Way>) => Way): Way | null {
  const weekly = state.availability.weekly;
  const less = (steps: number) => weekly.map((m) => (m > 0 ? Math.max(Math.min(m, 30), m - steps * 15) : 0)) as WeeklyMinutes;
  let lo = 0;
  let hi = Math.floor((Math.max(...weekly) - 30) / 15) + 1;
  let best: Way | null = null;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const w = way('less', { weekly: less(mid) }, { extra: -mid * 15 });
    if (w.fits && !w.missed && (w.spare ?? 0) >= 1) {
      best = w;
      lo = mid;
    } else hi = mid;
  }
  return best;
}
