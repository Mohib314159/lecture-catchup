/**
 * Pure decisions for intro skipping, intro coverage credit and the outro auto-advance.
 * No DOM, no chrome: the overlay controller feeds it numbers and acts on the answer.
 */
import type { Preferences } from '../../../core/src/types';
import { addInterval, coveredSeconds, type Interval } from './watch-tracker';

type TrackingPrefs = Preferences['tracking'];

export const DEFAULT_SKIP_INTRO_MIN = 5;
export const DEFAULT_SKIP_MIN_DURATION_MIN = 15;
export const DEFAULT_ADVANCE_DELAY_SEC = 8;
/** A recording counts as "fresh" (not resumed) while it sits within this many seconds of the start. */
export const FRESH_START_SEC = 30;

const num = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : d);

export function skipSettings(t: Partial<TrackingPrefs> | undefined) {
  return {
    introMin: num(t?.skipIntroMin, DEFAULT_SKIP_INTRO_MIN),
    minDurationMin: num(t?.skipIntroMinDurationMin, DEFAULT_SKIP_MIN_DURATION_MIN),
    autoAdvance: t?.autoAdvance !== false,
    delaySec: Math.max(1, Math.round(num(t?.autoAdvanceDelaySec, DEFAULT_ADVANCE_DELAY_SEC))),
  };
}

/** Intro length in seconds that applies to this recording (0 when off, unknown duration or too short). */
export function introSkipSec(durationSec: number | undefined, t: Partial<TrackingPrefs> | undefined, suppressed = false): number {
  const s = skipSettings(t);
  if (suppressed || s.introMin <= 0) return 0;
  if (!(typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > s.minDurationMin * 60)) return 0;
  return Math.min(s.introMin * 60, durationSec * 0.25);
}

export interface IntroInput {
  durationSec: number | undefined;
  positionSec: number;
  /** Stored resume position from an earlier visit, if any. */
  storedPositionSec?: number;
  suppressed?: boolean;
  prefs: Partial<TrackingPrefs> | undefined;
}

/** Where to seek to skip the intro, or undefined: only on a fresh start, never when resuming. */
export function decideIntroSkip(i: IntroInput): number | undefined {
  const skip = introSkipSec(i.durationSec, i.prefs, i.suppressed);
  if (skip <= 0) return undefined;
  if (!(Number.isFinite(i.positionSec) && i.positionSec < FRESH_START_SEC)) return undefined;
  if (typeof i.storedPositionSec === 'number' && i.storedPositionSec >= FRESH_START_SEC) return undefined;
  return skip > i.positionSec + 1 ? skip : undefined;
}

/** Unique covered seconds counting the skipped intro as covered (coverage over [intro, end]). */
export function coveredWithIntro(intervals: readonly Interval[] | undefined, fallbackCovered: number, introSec: number): number {
  if (introSec <= 0) return fallbackCovered;
  if (!intervals) return Math.max(fallbackCovered, introSec);
  return coveredSeconds(addInterval(intervals, 0, introSec));
}

export type OutroMode = 'countdown' | 'button' | 'none';

/** After the final-window auto-complete: count down to the next lecture, offer a button, or nothing. */
export function decideOutro(i: { hasNextLecture: boolean; autoAdvance: boolean }): OutroMode {
  if (!i.hasNextLecture) return 'none';
  return i.autoAdvance ? 'countdown' : 'button';
}
