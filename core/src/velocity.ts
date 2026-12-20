import type { AppState, Lecture, Module, ModuleId, ProblemSheet, Velocity } from './types';

/** Minutes to study a lecture from scratch at the module's speed, before any learned pace. */
export function lectureBaseMin(l: Lecture, m: Module, speed = m.playbackSpeed): number {
  const s = speed > 0 ? speed : 1;
  return (l.durationMin / s) * (1 + Math.max(0, m.overhead));
}

/**
 * How much of a lecture is behind the user, for planning: the larger of measured coverage and progress
 * they reported by hand. Measured coverage alone (watchedFraction) is never changed by manual ticks.
 */
export function lectureProgress(l: Pick<Lecture, 'watchedFraction' | 'manualFraction'>): number {
  return clamp01(Math.max(l.watchedFraction ?? 0, l.manualFraction ?? 0));
}

/** Minutes still needed for a lecture (partially watched lectures need less). */
export function lectureRemainingMin(l: Lecture, m: Module, v = 1, speed = m.playbackSpeed): number {
  if (l.done) return 0;
  const left = 1 - lectureProgress(l);
  return lectureBaseMin(l, m, speed) * left * v;
}

export function sheetRemainingMin(s: ProblemSheet, v = 1): number {
  if (s.done) return 0;
  return Math.max(0, s.estMin) * (1 - clamp01(s.progress)) * v;
}

export function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
}

/** How strongly the prior (estimates are right, multiplier 1) holds before data overrides it. */
const PRIOR_WEIGHT = 2;
/** Only the most recent completions count, so the pace adapts as the student speeds up or slows down. */
const RECENT = 10;
const MIN_V = 0.5;
const MAX_V = 2.5;

function shrunkMean(ratios: number[]): number {
  if (ratios.length === 0) return 1;
  const sum = ratios.reduce((a, b) => a + b, 0);
  const v = (PRIOR_WEIGHT * 1 + sum) / (PRIOR_WEIGHT + ratios.length);
  return Math.min(MAX_V, Math.max(MIN_V, v));
}

function recent<T extends { doneAt?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '')).slice(0, RECENT);
}

/**
 * Learned pace per module: actual minutes / estimated minutes over recently completed items,
 * shrunk towards 1 so two or three odd lectures don't swing the whole plan.
 * Ratios outside 0.2–5 are treated as noise (a timer left running, a lecture skimmed).
 */
export function computeVelocity(state: AppState): Record<ModuleId, Velocity> {
  const out: Record<ModuleId, Velocity> = {};
  for (const m of state.modules) {
    const lectures = recent(
      state.lectures.filter((l) => l.moduleId === m.id && l.done && (l.actualMin ?? 0) > 0 && l.durationMin > 0),
    );
    const lr = lectures
      .map((l) => (l.actualMin as number) / lectureBaseMin(l, m))
      .filter((r) => r >= 0.2 && r <= 5);
    const sheets = recent(state.sheets.filter((s) => s.moduleId === m.id && s.done && (s.actualMin ?? 0) > 0 && s.estMin > 0));
    const sr = sheets.map((s) => (s.actualMin as number) / s.estMin).filter((r) => r >= 0.2 && r <= 5);
    out[m.id] = { lecture: shrunkMean(lr), sheet: shrunkMean(sr), samples: lr.length + sr.length };
  }
  return out;
}
