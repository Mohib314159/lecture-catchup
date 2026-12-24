/** Short lines the looks share: the finish date, yesterday, and today's totals. Pure functions. */
import { addDays, diffDays, type AppState, type EchoWatchRecord, type ISODate, type Plan } from '@core';
import { dailySummary } from '@core/summary';
import { formatDate, formatLeft, formatMin, pct } from '../../../lib/format';
import type { OverallProgress } from '../../../lib/progress';
import type { TodayModel } from '../model';

export interface FinishWords {
  /** 'Tue 12 Jan', or null when the plan has no end yet. */
  date: string | null;
  /** '8 days spare', '3 days over'. */
  spare: string;
  tone: 'good' | 'warn' | 'bad';
  done: string;
  doneFraction: number;
  left: string;
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

export function finishWords(plan: Plan, progress: OverallProgress): FinishWords {
  const extra = Math.max(0, Math.round(plan.extraMinPerDayNeeded));
  const gap = plan.finishDate ? diffDays(plan.finishDate, plan.targetDate) : 0; // positive: before the target
  let spare: string;
  let tone: FinishWords['tone'] = 'good';
  if (plan.feasible && plan.finishDate) spare = gap > 0 ? `${days(gap)} spare` : 'Right on your target';
  else {
    tone = extra > 60 ? 'bad' : 'warn';
    const over = plan.finishDate && gap < 0 ? `${days(-gap)} over` : 'Behind';
    // Hours more every day is not advice anyone can take: then only say how far over it is.
    spare = extra > 0 && extra <= 150 ? `${over}, ${formatMin(extra)} more a day fixes it` : over === 'Behind' ? over : `${over} your target`;
  }
  return {
    date: plan.finishDate ? formatDate(plan.finishDate, 'short') : null,
    spare,
    tone,
    done: `${pct(progress.doneFraction)} done`,
    doneFraction: progress.doneFraction,
    left: `${formatLeft(progress.planLeftMin)} left`,
  };
}

/** 'Yesterday: 5 lectures done', or null when nothing was finished. */
export function yesterdayWords(state: AppState, today: ISODate, plan: Plan, watch?: Record<string, EchoWatchRecord>): string | null {
  const s = dailySummary(state, addDays(today, -1), { watch, plan });
  const lectures = s.lectures.watched.length + s.lectures.marked.length;
  const parts: string[] = [];
  if (lectures) parts.push(`${lectures} ${lectures === 1 ? 'lecture' : 'lectures'}`);
  if (s.sheetsDone.length) parts.push(`${s.sheetsDone.length} ${s.sheetsDone.length === 1 ? 'sheet' : 'sheets'}`);
  return parts.length ? `Yesterday: ${parts.join(' and ')} done` : null;
}

/** '5h 1m in all, 3h 12m of it lectures', then '37m of 5h 1m done' once something is. */
export function totalsWords(model: TodayModel): string {
  const t = model.totals;
  if (t.plannedMin === 0) return '';
  if (t.doneMin > 0) return `${formatMin(t.doneMin)} of ${formatMin(t.plannedMin)} done`;
  if (t.lectureMin > 0 && t.sheetMin > 0) return `${formatMin(t.plannedMin)} in all, ${formatMin(t.lectureMin)} of it lectures`;
  return `${formatMin(t.plannedMin)} in all`;
}

/** Set when today holds more than the time there is. */
export function overWords(model: TodayModel): string | null {
  const t = model.totals;
  if (t.capacityMin === 0 && t.plannedMin > 0) return 'Planned on a day off';
  const over = t.plannedMin - t.capacityMin;
  return over > 5 && t.capacityMin > 0 ? `${formatMin(over)} more than the ${formatMin(t.capacityMin)} you have today` : null;
}
