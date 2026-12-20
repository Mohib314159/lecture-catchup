/** Pure analytics for the Insights view. No React. */
import {
  addDays,
  diffDays,
  weekday,
  type AppState,
  type ISODate,
  type Module,
  type Plan,
  type StudySession,
  type Velocity,
  lectureProgress,
} from '@core';

export const STREAK_MIN = 30;

/** Minutes per date, total and per module. */
export interface DayTotals {
  date: ISODate;
  total: number;
  byModule: Record<string, number>;
}

export function sessionsByDate(sessions: StudySession[]): Map<ISODate, StudySession[]> {
  const out = new Map<ISODate, StudySession[]>();
  for (const s of sessions) {
    const arr = out.get(s.date);
    if (arr) arr.push(s);
    else out.set(s.date, [s]);
  }
  return out;
}

export function minutesByDate(sessions: StudySession[]): Map<ISODate, number> {
  const out = new Map<ISODate, number>();
  for (const s of sessions) out.set(s.date, (out.get(s.date) ?? 0) + s.minutes);
  return out;
}

/** Consecutive-day totals for `days` days ending on `end` (inclusive), oldest first. */
export function dailyTotals(sessions: StudySession[], end: ISODate, days: number): DayTotals[] {
  const byDate = sessionsByDate(sessions);
  const out: DayTotals[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(end, -i);
    const byModule: Record<string, number> = {};
    let total = 0;
    for (const s of byDate.get(date) ?? []) {
      byModule[s.moduleId] = (byModule[s.moduleId] ?? 0) + s.minutes;
      total += s.minutes;
    }
    out.push({ date, total, byModule });
  }
  return out;
}

function sumRange(mins: Map<ISODate, number>, from: ISODate, to: ISODate): number {
  let t = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) t += mins.get(d) ?? 0;
  return t;
}

/** Monday of the week containing `d` (UK weeks). */
export function mondayOf(d: ISODate): ISODate {
  return addDays(d, -((weekday(d) + 6) % 7));
}

export interface WeekCompare {
  thisWeek: number;
  /** Same weekdays last week (Mon..same weekday). */
  lastWeekSoFar: number;
  lastWeekFull: number;
}

export function weekCompare(sessions: StudySession[], today: ISODate): WeekCompare {
  const mins = minutesByDate(sessions);
  const mon = mondayOf(today);
  const lastMon = addDays(mon, -7);
  return {
    thisWeek: sumRange(mins, mon, today),
    lastWeekSoFar: sumRange(mins, lastMon, addDays(today, -7)),
    lastWeekFull: sumRange(mins, lastMon, addDays(mon, -1)),
  };
}

export interface Streaks {
  current: number;
  longest: number;
  /** True if today already counts toward the current streak. */
  todayCounts: boolean;
}

export function streaks(sessions: StudySession[], today: ISODate): Streaks {
  const mins = minutesByDate(sessions);
  const ok = (d: ISODate) => (mins.get(d) ?? 0) >= STREAK_MIN;
  const todayCounts = ok(today);
  let current = 0;
  let d = todayCounts ? today : addDays(today, -1);
  while (ok(d)) {
    current++;
    d = addDays(d, -1);
  }
  // longest: walk over every date that has sessions
  const dates = [...mins.keys()].filter(ok).sort();
  let longest = 0;
  let run = 0;
  let prev: ISODate | null = null;
  for (const x of dates) {
    run = prev && diffDays(prev, x) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = x;
  }
  return { current, longest: Math.max(longest, current), todayCounts };
}

export interface DailyAverage {
  activeAvg: number;
  allAvg: number;
  activeDays: number;
  days: number;
}

export function dailyAverage(sessions: StudySession[], today: ISODate, days = 14): DailyAverage {
  const totals = dailyTotals(sessions, today, days);
  const sum = totals.reduce((a, t) => a + t.total, 0);
  const active = totals.filter((t) => t.total > 0).length;
  return { activeAvg: active ? sum / active : 0, allAvg: sum / days, activeDays: active, days };
}

/* ------------------------------------------------------------------ */
/* Remaining work                                                      */
/* ------------------------------------------------------------------ */

/** Estimated minutes left, used only when the plan has no totals yet. Mirrors the planner's model. */
export function estimateRemaining(state: AppState, velocity: Record<string, Velocity>): number {
  const mods = new Map(state.modules.filter((m) => !m.archived).map((m) => [m.id, m]));
  let t = 0;
  for (const l of state.lectures) {
    const m = mods.get(l.moduleId);
    if (!m || l.done) continue;
    const v = velocity[m.id]?.lecture ?? 1;
    t += ((1 - lectureProgress(l)) * l.durationMin * (1 + m.overhead) * v) / Math.max(0.25, m.playbackSpeed);
  }
  for (const s of state.sheets) {
    const m = mods.get(s.moduleId);
    if (!m || s.done) continue;
    t += (1 - s.progress) * s.estMin * (velocity[m.id]?.sheet ?? 1);
  }
  return t;
}

export function remainingNow(plan: Plan, state: AppState, velocity: Record<string, Velocity>): number {
  return plan.totals.remainingMin > 0 ? plan.totals.remainingMin : estimateRemaining(state, velocity);
}

/* ------------------------------------------------------------------ */
/* Burn-down                                                           */
/* ------------------------------------------------------------------ */

/** x is days since `start` (0 = start of the first day). y is remaining minutes. */
export interface Pt {
  x: number;
  y: number;
}

export interface Burndown {
  start: ISODate;
  /** Last x on the axis. */
  xMax: number;
  todayX: number;
  /** "Now", inside today. */
  nowX: number;
  targetX: number;
  targetDate: ISODate;
  finishDate: ISODate | null;
  actual: Pt[];
  planned: Pt[];
  ideal: Pt[];
  remaining: number;
  yMax: number;
}

export function buildBurndown(state: AppState, plan: Plan, today: ISODate, remaining: number, nowFrac: number): Burndown {
  const sd = state.settings.startDate;
  const back14 = addDays(today, -14);
  const start = sd < today && sd < back14 ? sd : back14;
  const todayX = diffDays(start, today);
  const mins = minutesByDate(state.sessions);
  // remaining at the start of day d = remaining now + everything worked on/after d
  const after = new Map<number, number>();
  let acc = 0;
  for (let x = todayX; x >= 0; x--) {
    acc += mins.get(addDays(start, x)) ?? 0;
    after.set(x, acc);
  }
  const actual: Pt[] = [];
  // start of today still includes today's sessions; "now" is after them
  for (let x = 0; x <= todayX; x++) actual.push({ x, y: remaining + (after.get(x) ?? 0) });
  const nowX = todayX + Math.min(0.95, Math.max(0.05, nowFrac));
  actual.push({ x: nowX, y: remaining });

  const planned: Pt[] = [];
  if (plan.days.length && remaining > 0) {
    planned.push({ x: nowX, y: remaining });
    let left = remaining;
    for (const d of plan.days) {
      left = Math.max(0, left - d.lectureMin - d.sheetMin);
      planned.push({ x: diffDays(start, d.date) + 1, y: left });
    }
    if (left > 0.5) {
      // plan ended short of zero (rounding): close it on the last day
      planned[planned.length - 1] = { ...planned[planned.length - 1], y: 0 };
    }
  }

  const targetDate = plan.targetDate;
  const targetX = diffDays(start, targetDate) + 1; // end of the target day
  const idealX0 = sd > start && sd <= today ? diffDays(start, sd) : sd <= start ? 0 : todayX;
  const idealY0 = actual.find((p) => p.x === idealX0)?.y ?? remaining;
  const ideal: Pt[] = targetX > idealX0 ? [{ x: idealX0, y: idealY0 }, { x: targetX, y: 0 }] : [];

  const lastPlanned = planned.length ? planned[planned.length - 1].x : 0;
  const xMax = Math.max(targetX, lastPlanned, todayX + 1) + 1;
  const yMax = Math.max(1, ...actual.map((p) => p.y), ...ideal.map((p) => p.y));
  return {
    start,
    xMax,
    todayX,
    nowX,
    targetX,
    targetDate,
    finishDate: plan.finishDate,
    actual,
    planned,
    ideal,
    remaining,
    yMax,
  };
}

/** Linear interpolation of a polyline at x; null outside its range. */
export function valueAt(pts: Pt[], x: number): number | null {
  if (!pts.length || x < pts[0].x || x > pts[pts.length - 1].x) return null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (x <= b.x) return b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
  }
  return pts[pts.length - 1].y;
}

/* ------------------------------------------------------------------ */
/* Velocity                                                            */
/* ------------------------------------------------------------------ */

export interface VelocityRow {
  module: Module;
  /** Mean estimated minutes per finished, timed lecture. */
  estPerLecture: number;
  /** Mean actual minutes per finished, timed lecture. */
  actualPerLecture: number;
  lectureSamples: number;
  /** Lecture multiplier (from computeVelocity when it has samples). */
  multiplier: number;
  sheetMultiplier: number | null;
  sheetSamples: number;
}

export function velocityRows(state: AppState, vel: Record<string, Velocity>): VelocityRow[] {
  const rows: VelocityRow[] = [];
  for (const m of state.modules) {
    if (m.archived) continue;
    const timed = state.lectures.filter((l) => l.moduleId === m.id && l.done && (l.actualMin ?? 0) > 0);
    const est = (l: { durationMin: number }) => (l.durationMin * (1 + m.overhead)) / Math.max(0.25, m.playbackSpeed);
    const estSum = timed.reduce((a, l) => a + est(l), 0);
    const actSum = timed.reduce((a, l) => a + (l.actualMin ?? 0), 0);
    const sheets = state.sheets.filter((s) => s.moduleId === m.id && s.done && (s.actualMin ?? 0) > 0);
    const shEst = sheets.reduce((a, s) => a + s.estMin, 0);
    const shAct = sheets.reduce((a, s) => a + (s.actualMin ?? 0), 0);
    const v = vel[m.id];
    const fromCore = v && v.samples > 0;
    const own = estSum > 0 ? actSum / estSum : 1;
    rows.push({
      module: m,
      estPerLecture: timed.length ? estSum / timed.length : 0,
      actualPerLecture: timed.length ? actSum / timed.length : 0,
      lectureSamples: timed.length,
      multiplier: fromCore && timed.length ? v.lecture : own,
      sheetMultiplier: sheets.length ? (fromCore ? v.sheet : shEst > 0 ? shAct / shEst : null) : null,
      sheetSamples: sheets.length,
    });
  }
  return rows;
}

/** Nice axis ticks from 0 to >= max. */
export function niceTicks(max: number, target = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

/** Hour ticks for minute values: steps of 1, 2, 5, 10, 20, 50... hours. */
export function hourTicks(maxMin: number, target = 4): number[] {
  const h = niceTicks(maxMin / 60, target);
  return h.map((x) => x * 60);
}

/* ------------------------------------------------------------------ */
/* Honest breakdowns: video vs study time, completion by source         */
/* ------------------------------------------------------------------ */

/** Echo360 active watching minutes between two dates (inclusive), or null without extension data. */
export function videoMinutes(watch: Record<string, { activeByDate?: Record<ISODate, number> }> | undefined, from: ISODate, to: ISODate): number | null {
  if (!watch || Object.keys(watch).length === 0) return null;
  let sec = 0;
  for (const r of Object.values(watch)) for (const [d, v] of Object.entries(r?.activeByDate ?? {})) if (d >= from && d <= to && v > 0) sec += v;
  return Math.round(sec / 60);
}

export interface CompletionBreakdown {
  total: number;
  done: number;
  /** Finished by watching (unique coverage crossed the threshold). */
  watched: number;
  /** Marked complete (final-minutes rule, player button, dashboard). */
  marked: number;
  /** "Completed through N" and imports: housekeeping, not study. */
  bulk: number;
  /** Share of all recording minutes actually watched (measured coverage). */
  coverage: number;
}

export function completionBreakdown(state: AppState): CompletionBreakdown {
  const active = new Set(state.modules.filter((m) => !m.archived).map((m) => m.id));
  const out: CompletionBreakdown = { total: 0, done: 0, watched: 0, marked: 0, bulk: 0, coverage: 0 };
  let dur = 0;
  let seen = 0;
  for (const l of state.lectures) {
    if (!active.has(l.moduleId)) continue;
    out.total++;
    if (l.durationMin > 0) {
      dur += l.durationMin;
      seen += Math.min(1, Math.max(0, l.watchedFraction || 0)) * l.durationMin;
    }
    if (!l.done) continue;
    out.done++;
    const src = l.completion?.source;
    if (src === 'coverage') out.watched++;
    else if (src === 'bulk' || src === 'import') out.bulk++;
    else out.marked++;
  }
  out.coverage = dur > 0 ? seen / dur : 0;
  return out;
}

export interface QuestionStats {
  solved: number;
  withHelp: number;
  attempted: number;
  total: number;
}

export function questionStats(state: AppState): QuestionStats {
  const q: QuestionStats = { solved: 0, withHelp: 0, attempted: 0, total: 0 };
  for (const s of state.sheets) {
    for (const x of s.questions ?? []) {
      q.total++;
      if (x.status === 'not-started') continue;
      q.attempted++;
      if (x.status === 'solved') q.solved++;
      else if (x.status === 'solved-with-help') q.withHelp++;
    }
  }
  return q;
}
