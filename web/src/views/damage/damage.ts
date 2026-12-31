/**
 * The damage report's numbers. Nothing is worked out here that another page already works out: the counts and the
 * study time are progress.ts, the dates are the plan's, so the report always says what Today, Plan and Insights say.
 */
import { lectureRemainingMin, pendingHistory, type AppState, type ISODate, type Plan } from '@core';
import { computeProgress, type OverallProgress } from '../../lib/progress';
import { isProblemSheet } from '../../lib/sheetWord';
import type { Extras } from '../../share/PictureMaker';
import type { DamageFacts } from '../../share/types';
import { dayMonth } from '../../share/words';

export interface Damage {
  progress: OverallProgress;
  lectures: number;
  sheets: number;
  /** What to call one of them: essays and reading are in the same list. */
  sheetWord: 'problem sheet' | 'other task';
  /** What is left of the recordings themselves, at normal speed and nothing else. */
  recordingMin: number;
  /** Real study time: your speeds, pausing, notes, sheets and your own pace. */
  studyMin: number;
  lectureStudyMin: number;
  sheetStudyMin: number;
  finishDate: ISODate | null;
  targetDate: ISODate;
  feasible: boolean;
  /** Lectures and sheets with no length yet: counted, but not in any of the hours. */
  unsized: number;
  /** Lectures Echo360 shows as viewed that are still counted here, because nobody has confirmed them. */
  viewed: number;
}

export function damageOf(state: AppState, plan: Plan): Damage {
  const progress = computeProgress(state, plan);
  const modules = new Map(state.modules.filter((m) => !m.archived).map((m) => [m.id, m]));
  let recordingMin = 0;
  for (const l of state.lectures) {
    const m = modules.get(l.moduleId);
    if (m && !l.done && l.durationMin > 0) recordingMin += lectureRemainingMin(l, { ...m, overhead: 0 }, 1, 1);
  }
  return {
    progress,
    lectures: progress.lecturesLeft,
    sheets: progress.sheetsLeft,
    sheetWord: state.sheets.every((s) => s.done || !modules.has(s.moduleId) || isProblemSheet(s.title, modules.get(s.moduleId))) ? 'problem sheet' : 'other task',
    recordingMin,
    studyMin: progress.planLeftMin,
    lectureStudyMin: plan.totals.remainingLectureMin,
    sheetStudyMin: plan.totals.remainingSheetMin,
    finishDate: plan.finishDate,
    targetDate: plan.targetDate,
    feasible: plan.feasible,
    unsized: plan.unscheduled?.filter((u) => u.reason === 'no-estimate').length ?? 0,
    viewed: [...modules.keys()].reduce((n, id) => n + pendingHistory(state.lectures, id).likelyDone.length, 0),
  };
}

export function factsOf(d: Damage): Omit<DamageFacts, 'details'> {
  return {
    lectures: d.lectures,
    sheets: d.sheets,
    studyMin: d.studyMin,
    recordingMin: d.recordingMin,
    caughtUp: d.finishDate ? dayMonth(d.finishDate) : null,
  };
}

/** What a student may switch on: their modules, and the days the next sheets are due (never what they are called). */
export function extrasOf(state: AppState, d: Damage, today: ISODate): Extras {
  const byId = new Map(state.modules.map((m) => [m.id, m]));
  const due = state.sheets.filter((s) => !s.done && s.dueDate && s.dueDate >= today && byId.get(s.moduleId) && !byId.get(s.moduleId)!.archived).map((s) => s.dueDate!);
  return {
    modules: d.progress.modules.filter((m) => m.lecturesLeft > 0).map((m) => ({ name: m.name, code: byId.get(m.id)?.code, left: m.lecturesLeft })),
    deadlines: [...new Set(due)].sort().slice(0, 3).map(dayMonth),
  };
}
