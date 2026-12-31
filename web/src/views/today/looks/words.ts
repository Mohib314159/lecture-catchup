/** Short lines the looks share: the finish date, yesterday, today's totals and a row's note. Pure functions. */
import { addDays, diffDays, weekday, type AppState, type EchoWatchRecord, type ISODate, type Plan } from '@core';
import { dailySummary } from '@core/summary';
import { formatDate, formatLeft, formatMin, pct } from '../../../lib/format';
import { extraADay } from '../../../lib/moreTime';
import type { OverallProgress } from '../../../lib/progress';
import { periodOf, recapOf } from '../../recap/facts';
import { headline } from '../../recap/words';
import { progressWords, type Row, type TodayModel } from '../model';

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
  const extra = extraADay(plan);
  const gap = plan.finishDate ? diffDays(plan.finishDate, plan.targetDate) : 0; // positive: before the target
  let spare: string;
  let tone: FinishWords['tone'] = 'good';
  if (plan.feasible && plan.finishDate) spare = gap > 0 ? `${days(gap)} spare` : 'Right on your target';
  else if (plan.feasible) spare = 'Nothing left to do';
  else {
    tone = extra === 0 || extra > 60 ? 'bad' : 'warn';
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

/** 'Last week: 9 lectures, 2 sheets' on a Monday and Tuesday, the way in to the recap. */
export function lastWeekWords(state: AppState, today: ISODate): string | null {
  if ((weekday(today) + 6) % 7 > 1) return null;
  const r = recapOf(state, periodOf(state, 'week', today, 1)!, today);
  return r.lectures + r.sheets > 0 ? `Last week: ${headline(r)}` : null;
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

/** The few words beside a task in a list: module, late, part, how far in or how long the recording is. */
export function rowNote(row: Row): string {
  const out = [row.moduleName];
  if (row.late) out.push('late');
  if (row.kind === 'sheet') {
    if (row.part && row.part.n > 1) out.push(`part ${row.part.k} of ${row.part.n}`);
  } else if (row.coverageNote) out.push(row.coverageNote);
  else if (row.watchedFraction > 0.01 && row.watchedFraction < 0.99) out.push(progressWords(row));
  else if (row.lecture && row.module) out.push(`${formatMin(row.lecture.durationMin)} at ${Number(row.module.playbackSpeed.toFixed(2))}×`);
  return out.join(', ');
}

/** The latest finished task, for an Undo button. */
export function lastDone(rows: Row[]): Row | undefined {
  const at = (r: Row) => Number(r.entry?.at) || Date.parse(r.lecture?.doneAt ?? r.sheet?.doneAt ?? '') || 0;
  return rows.filter((r) => r.done).sort((a, b) => at(a) - at(b)).pop();
}
