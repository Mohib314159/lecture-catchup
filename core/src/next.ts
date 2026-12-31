/**
 * "What comes next" helpers shared by the Echo360 overlay, the service worker and the app.
 * Pure functions of AppState.
 */
import { buildPlan } from './scheduler';
import { computeVelocity, lectureBaseMin } from './velocity';
import { prefsOf } from './migrate';
import type { AppState, Lecture, ModuleId, PlanTask, ProblemSheet } from './types';

/** Lecture linked to an Echo360 lesson id. */
export function lectureForLesson(state: AppState, lessonId: string): Lecture | undefined {
  return state.lectures.find((l) => l.echoLessonId === lessonId);
}

/** Next unfinished lecture in the same module after `lectureId` (by index), if any. Ones without a recording link are passed over. */
export function nextLectureInModule(state: AppState, lectureId: string): Lecture | undefined {
  const cur = state.lectures.find((l) => l.id === lectureId);
  if (!cur) return undefined;
  return state.lectures
    .filter((l) => l.moduleId === cur.moduleId && !l.done && l.index > cur.index && !!l.url)
    .sort((a, b) => a.index - b.index)[0];
}

/** The lecture before `lectureId` in its module, finished or not. Ones without a recording link are passed over. */
export function previousLectureInModule(state: AppState, lectureId: string): Lecture | undefined {
  const cur = state.lectures.find((l) => l.id === lectureId);
  if (!cur) return undefined;
  return state.lectures
    .filter((l) => l.moduleId === cur.moduleId && l.index < cur.index && !!l.url)
    .sort((a, b) => b.index - a.index)[0];
}

/**
 * First planned task for `today` that is not the excluded item and not done.
 * Falls back to the first task of the next planned day if today is finished.
 */
export function nextPlannedTask(state: AppState, today: string, excludeRefId?: string): PlanTask | undefined {
  const plan = buildPlan(state, today);
  const isDone = (t: PlanTask) =>
    t.kind === 'lecture'
      ? !!state.lectures.find((l) => l.id === t.refId)?.done
      : !!state.sheets.find((s) => s.id === t.refId)?.done;
  for (const day of plan.days) {
    const t = day.tasks.find((x) => x.refId !== excludeRefId && !isDone(x));
    if (t) return t;
  }
  return undefined;
}

/** Playback speed to use for a module: the module's speed, else the global fallback. */
export function speedForModule(state: AppState, moduleId: ModuleId | undefined): number {
  const prefs = prefsOf(state);
  const m = moduleId ? state.modules.find((x) => x.id === moduleId) : undefined;
  return m?.playbackSpeed && m.playbackSpeed > 0 ? m.playbackSpeed : prefs.playback.defaultSpeed;
}

/** Study-time estimate for a lecture: (duration / speed) × (1 + overhead) × learned pace. */
export function lectureEstimateMin(state: AppState, lecture: Lecture): number {
  const m = state.modules.find((x) => x.id === lecture.moduleId);
  if (!m) return lecture.durationMin;
  const v = computeVelocity(state)[m.id]?.lecture ?? 1;
  return lectureBaseMin(lecture, m) * v;
}

/** Multiplier from recording-time-at-speed to study time: (1 + overhead) × learned pace. */
export function studyFactor(state: AppState, moduleId: ModuleId): number {
  const m = state.modules.find((x) => x.id === moduleId);
  if (!m) return 1;
  const v = computeVelocity(state)[m.id]?.lecture ?? 1;
  return (1 + (m.overhead ?? 0)) * v;
}

/**
 * The unfinished problem sheet this lecture unlocks: same module, needing exactly this lecture, else
 * the earliest unfinished sheet whose required lecture is at or before it. Undefined when none.
 */
export function sheetForLecture(state: Pick<AppState, 'sheets'>, l: Lecture): ProblemSheet | undefined {
  const open = state.sheets.filter((s) => s.moduleId === l.moduleId && !s.done && !s.sample);
  return open.find((s) => s.afterLecture === l.index)
    ?? open.filter((s) => s.afterLecture !== undefined && s.afterLecture <= l.index).sort((a, b) => (a.afterLecture ?? 0) - (b.afterLecture ?? 0))[0];
}

