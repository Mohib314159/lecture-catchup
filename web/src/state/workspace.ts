/**
 * Workspace navigation API used by every view (Today, Plan, Backlog, Library, Notes).
 * OWNER: desktop/workspace agent. Views call ONLY these functions to open things, so the
 * "enclosed app" behaviour (dedicated study window, managed tabs, return to app) lives in one place.
 *
 * This file starts with simple fallbacks that work on the website and in a plain tab.
 */
import { getState } from './store';
import { navigate } from '../router';

/** Open a lecture's recording in the study window (fallback: new tab). */
export function openLecture(lectureId: string): void {
  const l = getState().lectures.find((x) => x.id === lectureId);
  if (l?.url) window.open(l.url, '_blank', 'noopener,noreferrer');
}

/** Open a problem sheet in the in-app sheet workspace. */
export function openSheet(sheetId: string): void {
  navigate('sheet', sheetId);
}

/** Open a URL (Moodle page, original file, ChatGPT) in a managed tab instead of spamming new tabs. */
export function openExternal(url: string, _purpose: 'moodle' | 'echo' | 'original' | 'chatgpt' = 'original'): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Open a task from the plan (lecture -> study window, sheet -> workspace). */
export function openTask(task: { kind: 'lecture' | 'sheet'; refId: string }): void {
  if (task.kind === 'lecture') openLecture(task.refId);
  else openSheet(task.refId);
}

/** Startup work for the app window. Returns a cleanup function. */
export function startWorkspaceEffects(): (() => void) | void {
  return undefined;
}
