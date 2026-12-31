/**
 * The smallest daily top-up that makes a late plan fit, found by trying it. The planner's own figure
 * (extraMinPerDayNeeded) is only the late work shared out over the days, which is often not quite enough, so every
 * page that says how much more a day asks here and they all say the same.
 */
import { buildPlan, type AppState, type ISODate, type Plan, type PlanOptions, type WeeklyMinutes } from '@core';

export interface MoreTimeFix {
  extraMin: number;
  weekly: WeeklyMinutes;
  /** Set when the daily bands also have to grow for the extra time to be usable. */
  lectureBand?: [number, number];
  sheetBand?: [number, number];
  finishDate: ISODate | null;
}

/** A day longer than this is not advice: the target is too close or gone. */
const MOST = 12 * 60;

const madeFrom = new WeakMap<object, { state: AppState; day: ISODate; opts?: PlanOptions }>();
/** Remember what a plan on screen was made from, so that the pages that only have the plan can ask about it. */
export function made(plan: Plan, state: AppState, day: ISODate, opts?: PlanOptions): Plan {
  madeFrom.set(plan, { state, day, opts });
  return plan;
}

const found = new WeakMap<object, MoreTimeFix | null>();
export function moreTimeFix(state: AppState, today: ISODate, plan: Plan, opts?: PlanOptions): MoreTimeFix | null {
  if (plan.feasible) return null;
  if (!found.has(plan)) found.set(plan, search(state, today, plan, opts));
  return found.get(plan)!;
}

function addToWorkingDays(weekly: WeeklyMinutes, extra: number): WeeklyMinutes {
  const working = weekly.some((m) => m > 0);
  return weekly.map((m) => (m > 0 || !working ? m + extra : m)) as WeeklyMinutes;
}

function search(state: AppState, today: ISODate, plan: Plan, opts?: PlanOptions): MoreTimeFix | null {
  const settings = { ...state.settings, ...opts?.settingsOverride };
  const weekly = opts?.weeklyOverride ?? state.availability.weekly;
  const start = Math.max(15, Math.ceil(plan.extraMinPerDayNeeded / 15) * 15);
  const bandsSum = settings.lectureBand[1] + settings.sheetBand[1];
  const lecShare = bandsSum > 0 ? settings.lectureBand[1] / bandsSum : 0.5;

  // 1) more hours only; 2) more hours plus wider daily bands.
  for (const widenBands of [false, true]) {
    for (let x = start, n = 0; x <= start + 360 && n < 14; x += x < start + 60 ? 15 : 30, n++) {
      const w = addToWorkingDays(weekly, x);
      if (Math.max(...w) > MOST) break;
      let lectureBand: [number, number] | undefined;
      let sheetBand: [number, number] | undefined;
      if (widenBands) {
        const lx = Math.round((x * lecShare) / 5) * 5;
        lectureBand = [settings.lectureBand[0], settings.lectureBand[1] + lx];
        sheetBand = [settings.sheetBand[0], settings.sheetBand[1] + (x - lx)];
      }
      const p = buildPlan(state, today, {
        ...opts,
        weeklyOverride: w,
        settingsOverride: widenBands ? { ...opts?.settingsOverride, lectureBand, sheetBand } : opts?.settingsOverride,
      });
      if (p.feasible) return { extraMin: x, weekly: w, lectureBand, sheetBand, finishDate: p.finishDate };
    }
  }
  return null;
}

/** Extra minutes a day that fix a late plan, or 0 when nothing sensible does. */
export function extraADay(plan: Pick<Plan, 'extraMinPerDayNeeded'>): number {
  const min = Math.round(plan.extraMinPerDayNeeded);
  if (!(min > 0 && min <= MOST)) return 0;
  const from = madeFrom.get(plan);
  return from ? (moreTimeFix(from.state, from.day, plan as Plan, from.opts)?.extraMin ?? 0) : min;
}
