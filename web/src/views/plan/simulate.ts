/** Pure helpers for the Plan view: what-if drafts, fixes for an infeasible plan, task part numbers. */
import { formatDate } from '../../lib/format';
import type { Row } from '../today/model';
import {
  buildPlan,
  diffDays,
  targetDateOf,
  type AppState,
  type ISODate,
  type Module,
  type Plan,
  type PlanOptions,
  type PlanSettings,
  type PlanTask,
  type WeeklyMinutes,
} from '@core';

/** Token hex values for inline styles (bars, edges). Mirrors web/tailwind.config.js. */
/** Palette tokens for inline styles (CSS variables, so they follow Settings > Appearance). */
export const TOKENS = {
  ink: 'rgb(var(--c-ink))',
  ink2: 'rgb(var(--c-ink-2))',
  ink3: 'rgb(var(--c-ink-3))',
  ink4: 'rgb(var(--c-ink-4))',
  line: 'rgb(var(--c-line))',
  lineStrong: 'rgb(var(--c-line-strong))',
  accent: 'rgb(var(--c-accent))',
  good: 'rgb(var(--c-good))',
  warn: 'rgb(var(--c-warn))',
  bad: 'rgb(var(--c-bad))',
} as const;

/* ------------------------------------------------------------------ */
/* What-if draft                                                       */
/* ------------------------------------------------------------------ */

/** Edits layered over the stored state. Anything missing falls back to the stored value. */
export interface DraftEdits {
  /** Weekly shape the global "hours a day" scale applies to. */
  pattern?: WeeklyMinutes;
  /** Multiplier on the pattern from the global slider. */
  scale?: number;
  targetWeeks?: number;
  lectureBand?: [number, number];
  sheetBand?: [number, number];
  speeds?: Record<string, number>;
}

export interface Draft {
  weekly: WeeklyMinutes;
  targetWeeks: number;
  lectureBand: [number, number];
  sheetBand: [number, number];
  speeds: Record<string, number>;
}

const round5 = (x: number) => Math.max(0, Math.round(x / 5) * 5);

export function baseDraft(state: AppState): Draft {
  const speeds: Record<string, number> = {};
  for (const m of activeModules(state)) speeds[m.id] = m.playbackSpeed;
  return {
    weekly: state.availability.weekly,
    targetWeeks: state.settings.targetWeeks,
    lectureBand: state.settings.lectureBand,
    sheetBand: state.settings.sheetBand,
    speeds,
  };
}

export function effectiveDraft(state: AppState, edits: DraftEdits): Draft {
  const base = baseDraft(state);
  const pattern = edits.pattern ?? base.weekly;
  const scale = edits.scale ?? 1;
  const weekly = (scale === 1 ? pattern : pattern.map((m) => round5(m * scale))) as WeeklyMinutes;
  return {
    weekly,
    targetWeeks: edits.targetWeeks ?? base.targetWeeks,
    lectureBand: edits.lectureBand ?? base.lectureBand,
    sheetBand: edits.sheetBand ?? base.sheetBand,
    speeds: { ...base.speeds, ...(edits.speeds ?? {}) },
  };
}

const sameArr = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export interface DraftDiff {
  weekly: boolean;
  targetWeeks: boolean;
  lectureBand: boolean;
  sheetBand: boolean;
  speeds: string[];
  any: boolean;
}

export function diffDraft(state: AppState, d: Draft): DraftDiff {
  const b = baseDraft(state);
  const speeds = Object.keys(d.speeds).filter((id) => Math.abs(d.speeds[id] - (b.speeds[id] ?? d.speeds[id])) > 1e-9);
  const out = {
    weekly: !sameArr(d.weekly, b.weekly),
    targetWeeks: Math.abs(d.targetWeeks - b.targetWeeks) > 1e-9,
    lectureBand: !sameArr(d.lectureBand, b.lectureBand),
    sheetBand: !sameArr(d.sheetBand, b.sheetBand),
    speeds,
  };
  return { ...out, any: out.weekly || out.targetWeeks || out.lectureBand || out.sheetBand || speeds.length > 0 };
}

export function draftOptions(d: Draft, diff: DraftDiff): PlanOptions | undefined {
  if (!diff.any) return undefined;
  const settingsOverride: Partial<PlanSettings> = {};
  if (diff.targetWeeks) settingsOverride.targetWeeks = d.targetWeeks;
  if (diff.lectureBand) settingsOverride.lectureBand = d.lectureBand;
  if (diff.sheetBand) settingsOverride.sheetBand = d.sheetBand;
  const opts: PlanOptions = {};
  if (Object.keys(settingsOverride).length) opts.settingsOverride = settingsOverride;
  if (diff.weekly) opts.weeklyOverride = d.weekly;
  if (diff.speeds.length) opts.speedOverride = Object.fromEntries(diff.speeds.map((id) => [id, d.speeds[id]]));
  return opts;
}

export function activeModules(state: AppState): Module[] {
  return state.modules.filter((m) => !m.archived);
}

export const avgPerDay = (w: readonly number[]) => w.reduce((a, b) => a + b, 0) / 7;

/* ------------------------------------------------------------------ */
/* Dates and copy                                                      */
/* ------------------------------------------------------------------ */

/** 27 days -> '3 wk 6 d', 21 -> '3 weeks'. */
export function formatWeeks(weeks: number): string {
  const days = Math.max(1, Math.round(weeks * 7));
  const w = Math.floor(days / 7);
  const d = days % 7;
  if (d === 0) return `${w} ${w === 1 ? 'week' : 'weeks'}`;
  if (w === 0) return `${d} d`;
  return `${w} wk ${d} d`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Days of slack between finish and target. Positive = spare, negative = late. */
export function slackDays(plan: Plan): number | null {
  if (!plan.finishDate) return null;
  return diffDays(plan.finishDate, plan.targetDate);
}

/** The finish date in words. Without one, work that cannot be planned is not the same as no work. */
export function finishText(plan: Plan): string {
  if (plan.finishDate) return `Finish ${formatDate(plan.finishDate, 'short')}`;
  return plan.totals.remainingMin > 0 ? 'Finish not in reach' : 'Nothing left to plan';
}

/** The work left against the time there is until the target. */
export function loadText(plan: Plan): string {
  if (plan.totals.remainingMin <= 0) return '0%';
  return plan.totals.capacityToTargetMin > 0 ? `${Math.round(plan.loadFactor * 100)}%` : 'No time';
}

/* ------------------------------------------------------------------ */
/* Fixes for an infeasible plan (found by simulation)                  */
/* ------------------------------------------------------------------ */

export interface MoreTimeFix {
  extraMin: number;
  weekly: WeeklyMinutes;
  /** Set when the daily bands also have to grow for the extra time to be usable. */
  lectureBand?: [number, number];
  sheetBand?: [number, number];
  finishDate: ISODate | null;
}

export interface TargetFix {
  targetWeeks: number;
  targetDate: ISODate;
}

export interface Fixes {
  moreTime: MoreTimeFix | null;
  moveTarget: TargetFix | null;
}

function addToWorkingDays(weekly: WeeklyMinutes, extra: number): WeeklyMinutes {
  const working = weekly.some((m) => m > 0);
  return weekly.map((m) => (m > 0 || !working ? m + extra : m)) as WeeklyMinutes;
}

/** Search for the smallest daily top-up and the earliest target that make the plan fit. */
export function computeFixes(state: AppState, today: ISODate, plan: Plan): Fixes {
  if (plan.feasible) return { moreTime: null, moveTarget: null };
  const { settings } = state;
  const weekly = state.availability.weekly;

  let moreTime: MoreTimeFix | null = null;
  const start = Math.max(15, Math.ceil(plan.extraMinPerDayNeeded / 15) * 15);
  const bandsSum = settings.lectureBand[1] + settings.sheetBand[1];
  const lecShare = bandsSum > 0 ? settings.lectureBand[1] / bandsSum : 0.5;

  // 1) more hours only; 2) more hours plus wider daily bands.
  for (const widenBands of [false, true]) {
    for (let x = start, n = 0; x <= start + 360 && n < 14; x += x < start + 60 ? 15 : 30, n++) {
      const w = addToWorkingDays(weekly, x);
      const opts: PlanOptions = { weeklyOverride: w, maxDays: 200 };
      let lectureBand: [number, number] | undefined;
      let sheetBand: [number, number] | undefined;
      if (widenBands) {
        const lx = Math.round((x * lecShare) / 5) * 5;
        lectureBand = [settings.lectureBand[0], settings.lectureBand[1] + lx];
        sheetBand = [settings.sheetBand[0], settings.sheetBand[1] + (x - lx)];
        opts.settingsOverride = { lectureBand, sheetBand };
      }
      const p = buildPlan(state, today, opts);
      if (p.feasible) {
        moreTime = { extraMin: x, weekly: w, lectureBand, sheetBand, finishDate: p.finishDate };
        break;
      }
    }
    if (moreTime) break;
  }

  let moveTarget: TargetFix | null = null;
  if (plan.finishDate) {
    const base = diffDays(settings.startDate, plan.finishDate) + 1;
    for (let extra = 0; extra <= 21; extra++) {
      const days = base + extra;
      const weeks = days / 7;
      const p = buildPlan(state, today, { settingsOverride: { targetWeeks: weeks }, maxDays: 200 });
      if (p.feasible) {
        moveTarget = { targetWeeks: weeks, targetDate: targetDateOf(settings.startDate, weeks) };
        break;
      }
    }
  }
  return { moreTime, moveTarget };
}

/* ------------------------------------------------------------------ */
/* Task part numbers                                                   */
/* ------------------------------------------------------------------ */

export interface PartInfo {
  part: number;
  total: number;
}

/** For split items, which block of how many each task is ('part 2/3'). */
/**
 * The plan as the board draws it: today's column holds what Today shows as done (with the time it really
 * had left) and then what is still open, so the two pages always agree. Other days are untouched.
 */
export function withDoneToday(plan: Plan, rows: Row[], today: ISODate): { plan: Plan; done: Map<string, Row> } {
  const done = new Map<string, Row>();
  const i = plan.days.findIndex((d) => d.date === today);
  const doneRows = rows.filter((r) => r.done);
  if (i < 0 || !doneRows.length) return { plan, done };
  const finished = doneRows.map((r): PlanTask => {
    const t: PlanTask = r.task ?? {
      id: r.key,
      date: today,
      kind: r.kind,
      refId: r.refId,
      moduleId: r.moduleId,
      title: r.title,
      minutes: r.minutes,
      fraction: r.fraction,
      isPartial: r.isPartial,
      url: r.url,
      late: r.late,
    };
    done.set(t.id, r);
    return t;
  });
  const open = rows.filter((r) => !r.done && r.task).map((r) => r.task!);
  const tasks = [...finished, ...open];
  const minutes = (kind: PlanTask['kind']) => tasks.reduce((a, t) => a + (t.kind === kind ? t.minutes : 0), 0);
  const day = { ...plan.days[i], tasks, lectureMin: minutes('lecture'), sheetMin: minutes('sheet') };
  return { plan: { ...plan, days: plan.days.map((d, k) => (k === i ? day : d)) }, done };
}

export function partNumbers(plan: Plan): Map<string, PartInfo> {
  const groups = new Map<string, string[]>();
  for (const d of plan.days) {
    for (const t of d.tasks) {
      const k = `${t.kind}:${t.refId}`;
      const g = groups.get(k);
      if (g) g.push(t.id);
      else groups.set(k, [t.id]);
    }
  }
  const out = new Map<string, PartInfo>();
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    ids.forEach((id, i) => out.set(id, { part: i + 1, total: ids.length }));
  }
  return out;
}
