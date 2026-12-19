/**
 * Catch-up addition (not part of the MIT-licensed echo360-speed-control code): which speed to
 * apply when an Echo360 lesson loads. Pure.
 *
 *  - prefs.playback.applyModuleSpeed on and the lesson is linked to a lecture: the module's speed
 *    (speedForModule, which itself falls back to prefs.playback.defaultSpeed);
 *  - otherwise the speed the user last chose on the player (existing behaviour);
 *  - with nothing saved and applyModuleSpeed on: prefs.playback.defaultSpeed.
 * Relative core imports (not @core) so vitest resolves them; esbuild bundles them either way.
 */
import { prefsOf } from '../../../core/src/migrate';
import { lectureForLesson, speedForModule } from '../../../core/src/next';
import type { AppState } from '../../../core/src/types';

/** The speed range the injector accepts. */
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

export type StartSpeedSource = 'module' | 'saved' | 'default';

function valid(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= MIN_SPEED && x <= MAX_SPEED;
}

export function parseSavedSpeed(raw: unknown): number | undefined {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? parseFloat(raw) : NaN;
  return valid(n) ? n : undefined;
}

export function startSpeed(
  state: AppState | undefined,
  lessonId: string | undefined,
  savedSpeed: number | undefined,
): { speed: number; source: StartSpeedSource } | undefined {
  const prefs = state ? prefsOf(state) : undefined;
  if (state && prefs?.playback.applyModuleSpeed && lessonId) {
    const lec = lectureForLesson(state, lessonId);
    if (lec) {
      const s = speedForModule(state, lec.moduleId);
      if (valid(s)) return { speed: s, source: 'module' };
    }
  }
  if (valid(savedSpeed)) return { speed: savedSpeed, source: 'saved' };
  if (prefs?.playback.applyModuleSpeed && valid(prefs.playback.defaultSpeed)) return { speed: prefs.playback.defaultSpeed, source: 'default' };
  return undefined;
}
