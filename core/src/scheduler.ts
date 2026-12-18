import type { AppState, ISODate, Plan, PlanOptions } from './types';
import { targetDateOf } from './dates';
// Real implementation lands in this file (Opus). Signature is final.
export function buildPlan(state: AppState, today: ISODate, _opts: PlanOptions = {}): Plan {
  const targetDate = targetDateOf(state.settings.startDate, state.settings.targetWeeks);
  return {
    generatedFor: today, targetDate, finishDate: null, feasible: true, shortfallMin: 0,
    extraMinPerDayNeeded: 0, days: [], modules: [], warnings: [], loadFactor: 0,
    totals: { remainingMin: 0, remainingLectureMin: 0, remainingSheetMin: 0, capacityToTargetMin: 0 },
  };
}
