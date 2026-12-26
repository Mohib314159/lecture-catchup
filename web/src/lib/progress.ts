/**
 * Overall "how much is left" numbers, computed straight from state so they are right even
 * before the scheduler has produced a plan. Forecast dates come from the plan.
 */
import { useMemo } from 'react';
import { clamp01, lectureBaseMin, lectureProgress, type AppState, type ModuleForecast, type Plan, type PlanTask } from '@core';
import { useAppState, usePlan } from '../state/store';

export interface ModuleProgress {
  id: string;
  name: string;
  color: string;
  totalMin: number;
  doneMin: number;
  leftMin: number;
  /** 0..1 */
  doneFraction: number;
  totalLectures: number;
  lecturesLeft: number;
  totalSheets: number;
  sheetsLeft: number;
  forecast?: ModuleForecast;
}

export interface OverallProgress {
  modules: ModuleProgress[];
  totalMin: number;
  doneMin: number;
  /** Estimated minutes left (from state, before learned pace). */
  leftMin: number;
  /** Minutes left as the plan sees it (learned pace applied) when the plan has data, else leftMin. */
  planLeftMin: number;
  doneFraction: number;
  lecturesLeft: number;
  sheetsLeft: number;
  /** Nothing to track yet (no modules or no items). */
  empty: boolean;
  allDone: boolean;
}

export function computeProgress(state: AppState, plan?: Plan): OverallProgress {
  const modules: ModuleProgress[] = state.modules
    .filter((m) => !m.archived)
    .map((m) => {
      let totalMin = 0;
      let doneMin = 0;
      let totalLectures = 0;
      let lecturesLeft = 0;
      let totalSheets = 0;
      let sheetsLeft = 0;
      for (const l of state.lectures) {
        if (l.moduleId !== m.id) continue;
        const base = lectureBaseMin(l, m);
        totalMin += base;
        doneMin += l.done ? base : base * lectureProgress(l);
        totalLectures++;
        if (!l.done) lecturesLeft++;
      }
      for (const s of state.sheets) {
        if (s.moduleId !== m.id) continue;
        const est = Math.max(0, s.estMin);
        totalMin += est;
        doneMin += s.done ? est : est * clamp01(s.progress);
        totalSheets++;
        if (!s.done) sheetsLeft++;
      }
      return {
        id: m.id,
        name: m.name,
        color: m.color,
        totalMin,
        doneMin,
        leftMin: Math.max(0, totalMin - doneMin),
        doneFraction: totalMin > 0 ? doneMin / totalMin : 0,
        totalLectures,
        lecturesLeft,
        totalSheets,
        sheetsLeft,
        forecast: plan?.modules.find((f) => f.moduleId === m.id),
      };
    });

  const totalMin = modules.reduce((a, m) => a + m.totalMin, 0);
  const doneMin = modules.reduce((a, m) => a + m.doneMin, 0);
  const leftMin = Math.max(0, totalMin - doneMin);
  const planHasData = !!plan && (plan.days.length > 0 || plan.totals.remainingMin > 0);
  return {
    modules,
    totalMin,
    doneMin,
    leftMin,
    planLeftMin: planHasData ? plan!.totals.remainingMin : leftMin,
    doneFraction: totalMin > 0 ? doneMin / totalMin : 0,
    lecturesLeft: modules.reduce((a, m) => a + m.lecturesLeft, 0),
    sheetsLeft: modules.reduce((a, m) => a + m.sheetsLeft, 0),
    empty: totalMin <= 0,
    allDone: totalMin > 0 && leftMin < 0.5,
  };
}

export function useOverallProgress(): { progress: OverallProgress; plan: Plan } {
  const state = useAppState((s) => s);
  const plan = usePlan();
  const progress = useMemo(() => computeProgress(state, plan), [state, plan]);
  return { progress, plan };
}

export type PlanStatus =
  | { tone: 'good'; label: string }
  | { tone: 'warn' | 'bad'; label: string }
  | { tone: 'neutral'; label: string };

/** Extra minutes a day that would fix a late plan, or 0 when it is more than a day can hold (the target is too close or gone). */
export const extraADay = (plan: Pick<Plan, 'extraMinPerDayNeeded'>): number => {
  const min = Math.round(plan.extraMinPerDayNeeded);
  return min > 0 && min <= 12 * 60 ? min : 0;
};

/** Short status for the pill next to the overall bar. */
export function planStatus(plan: Plan, progress: OverallProgress): PlanStatus {
  if (progress.empty) return { tone: 'neutral', label: 'No work added' };
  if (progress.allDone) return { tone: 'good', label: 'All caught up' };
  if (plan.feasible) return { tone: 'good', label: 'On track' };
  const extra = extraADay(plan);
  const label = extra > 0 ? `Behind · +${fmtShort(extra)}/day needed` : 'Behind';
  return { tone: extra === 0 || extra > 60 ? 'bad' : 'warn', label };
}

function fmtShort(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * The next thing to work on: the first unfinished task in today's plan, else the first
 * unfinished lecture of the highest-priority module (so actions work before the scheduler lands).
 */
export function nextTask(state: AppState, plan: Plan, today: string, kind?: 'lecture' | 'sheet'): PlanTask | null {
  const day = plan.days.find((d) => d.date === today) ?? (plan.days[0]?.date <= today ? plan.days[0] : undefined);
  const isOpen = (t: PlanTask) =>
    t.kind === 'lecture'
      ? !!state.lectures.find((l) => l.id === t.refId && !l.done)
      : !!state.sheets.find((s) => s.id === t.refId && !s.done);
  const fromPlan = day?.tasks.find((t) => (!kind || t.kind === kind) && isOpen(t));
  if (fromPlan) return fromPlan;
  if (kind === 'sheet') return null;

  const mods = state.modules.filter((m) => !m.archived).sort((a, b) => b.priority - a.priority);
  for (const m of mods) {
    const l = state.lectures
      .filter((x) => x.moduleId === m.id && !x.done)
      .sort((a, b) => a.index - b.index)[0];
    if (l) {
      const minutes = lectureBaseMin(l, m) * (1 - lectureProgress(l));
      return {
        id: `lecture:${l.id}:${today}`,
        date: today,
        kind: 'lecture',
        refId: l.id,
        moduleId: m.id,
        title: l.title,
        minutes,
        fraction: 1 - lectureProgress(l),
        isPartial: false,
        url: l.url,
      };
    }
  }
  return null;
}
