/**
 * Pure navigation decisions for the Echo360 overlay (MSG_NAV) and its lesson context
 * (MSG_LESSON_CONTEXT). Inputs are AppState (already migrated) and today's date.
 */
import type { AppState, Lecture } from '@core';
import type { LessonContext, NavAction } from '@core/messages';
// Relative paths (not @core) so vitest resolves them without an alias; esbuild bundles them either way.
import { lectureForLesson, lectureEstimateMin, nextLectureInModule, nextPlannedTask, previousLectureInModule, sheetForLecture, speedForModule, studyFactor } from '../../../core/src/next';
import { prefsOf } from '../../../core/src/migrate';
import { isLectureUrl } from './validate';

export type NavTarget =
  | { kind: 'app' }
  | { kind: 'lecture'; lectureId: string; url: string; title: string; resumeSec?: number }
  | { kind: 'sheet'; sheetId: string; title: string }
  | { kind: 'none'; reason: 'no-state' | 'no-lecture' | 'no-next' | 'no-url' };

/** The lecture an Echo360 lesson belongs to: by echoLessonId, else by a lecture URL that contains the id. */
export function findLecture(state: AppState, lessonId: string | undefined): Lecture | undefined {
  if (!lessonId) return undefined;
  const direct = lectureForLesson(state, lessonId);
  if (direct) return direct;
  return state.lectures.find((l) => {
    if (!l.url) return false;
    try {
      return decodeURIComponent(l.url).includes(`/lesson/${lessonId}`);
    } catch {
      return l.url.includes(lessonId);
    }
  });
}

function lectureTarget(l: Lecture | undefined): NavTarget {
  if (!l) return { kind: 'none', reason: 'no-next' };
  if (!isLectureUrl(l.url)) return { kind: 'none', reason: 'no-url' };
  return { kind: 'lecture', lectureId: l.id, url: l.url!, title: l.title, ...(l.positionSec ? { resumeSec: l.positionSec } : {}) };
}

/**
 * Where a navigation action should go.
 * - back: the app window.
 * - next-lecture: next unfinished lecture of the same module.
 * - previous-lecture: the lecture open before this one (`toLessonId`), else the one before it in the module.
 * - next-task: first planned task today (or the next planned day) that is not this lecture.
 */
export function resolveNav(state: AppState | null, action: NavAction, lessonId: string | undefined, today: string, toLessonId?: string): NavTarget {
  if (action === 'back') return { kind: 'app' };
  if (!state) return { kind: 'none', reason: 'no-state' };
  const cur = findLecture(state, lessonId);
  if (action === 'next-lecture') {
    if (!cur) return { kind: 'none', reason: 'no-lecture' };
    return lectureTarget(nextLectureInModule(state, cur.id));
  }
  if (action === 'previous-lecture') {
    const from = findLecture(state, toLessonId);
    if (from && from.id !== cur?.id) return lectureTarget(from);
    if (!cur) return { kind: 'none', reason: 'no-lecture' };
    return lectureTarget(previousLectureInModule(state, cur.id));
  }
  if (action === 'sheet') {
    const sheet = cur ? sheetForLecture(state, cur) : undefined;
    return sheet ? { kind: 'sheet', sheetId: sheet.id, title: sheet.title } : { kind: 'none', reason: 'no-next' };
  }
  const task = nextPlannedTask(state, today, cur?.id);
  if (!task) return { kind: 'none', reason: 'no-next' };
  if (task.kind === 'sheet') {
    const sheet = state.sheets.find((s) => s.id === task.refId);
    return { kind: 'sheet', sheetId: task.refId, title: sheet?.title ?? task.title };
  }
  return lectureTarget(state.lectures.find((l) => l.id === task.refId));
}

/** Context for the overlay on an Echo360 lesson page. Empty object if the lesson is not in the plan. */
export function lessonContext(state: AppState | null, lessonId: string, today: string): LessonContext {
  if (!state) return {};
  const l = findLecture(state, lessonId);
  if (!l) return {};
  const m = state.modules.find((x) => x.id === l.moduleId);
  const prefs = prefsOf(state);
  const ctx: LessonContext = {
    lectureId: l.id,
    moduleId: l.moduleId,
    moduleName: m?.name,
    moduleColor: m?.color,
    lectureTitle: l.title,
    estimateMin: Math.round(lectureEstimateMin(state, l)),
    studyFactor: studyFactor(state, l.moduleId),
    done: l.done,
  };
  if (prefs.playback.applyModuleSpeed) ctx.speed = speedForModule(state, l.moduleId);
  if (l.positionSec) ctx.resumeSec = l.positionSec;
  const nl = nextLectureInModule(state, l.id);
  const nt = nextPlannedTask(state, today, l.id);
  const sh = sheetForLecture(state, l);
  if (nl || nt || sh) {
    ctx.next = {};
    if (nl) ctx.next.lecture = { id: nl.id, title: nl.title };
    if (nt) ctx.next.task = { kind: nt.kind, refId: nt.refId, title: nt.title };
    if (sh) ctx.next.sheet = { id: sh.id, title: sh.title };
  }
  return ctx;
}
