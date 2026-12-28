/**
 * Pure decisions for intro skipping, intro coverage credit and the outro auto-advance.
 * No DOM, no chrome: the overlay controller feeds it numbers and acts on the answer.
 */
import type { Preferences } from '../../../core/src/types';
import { MAX_EDGE_SHARE, MAX_OWN_EDGE_SHARE, introModeOf, type IntroMode } from '../../../core/src/coverage';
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
    /** 'auto' jumps past the intro on a fresh start, 'button' offers Skip intro, 'off' does neither. */
    mode: introModeOf(t) as IntroMode,
    introMin: num(t?.skipIntroMin, DEFAULT_SKIP_INTRO_MIN),
    minDurationMin: num(t?.skipIntroMinDurationMin, DEFAULT_SKIP_MIN_DURATION_MIN),
    autoAdvance: t?.autoAdvance === true,
    delaySec: Math.max(1, Math.round(num(t?.autoAdvanceDelaySec, DEFAULT_ADVANCE_DELAY_SEC))),
  };
}

/** Intro length in seconds that applies to this recording (0 when off, unknown duration or too short). */
export function introSkipSec(durationSec: number | undefined, t: Partial<TrackingPrefs> | undefined, suppressed = false, ownSec?: number): number {
  const s = skipSettings(t);
  // Where the student said this lecture starts counts however long it is and whatever the module's intro is.
  if (ownSec !== undefined) return suppressed || !(durationSec! > 0) ? 0 : Math.max(0, Math.min(ownSec, durationSec! * MAX_OWN_EDGE_SHARE));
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
  /** Where this lecture was marked as starting (replaces the intro length). */
  ownSec?: number;
  prefs: Partial<TrackingPrefs> | undefined;
}

/** Where to seek to skip the intro, or undefined: auto mode only, on a fresh start, never when resuming. */
export function decideIntroSkip(i: IntroInput): number | undefined {
  if (introModeOf(i.prefs) !== 'auto') return undefined;
  const skip = introSkipSec(i.durationSec, i.prefs, i.suppressed, i.ownSec);
  if (skip <= 0) return undefined;
  if (!(Number.isFinite(i.positionSec) && i.positionSec < FRESH_START_SEC)) return undefined;
  if (typeof i.storedPositionSec === 'number' && i.storedPositionSec >= FRESH_START_SEC) return undefined;
  return skip > i.positionSec + 1 ? skip : undefined;
}

/** The Skip intro button hides this close to the end of the intro (a jump of a second or two is pointless). */
export const INTRO_BUTTON_TAIL_SEC = 3;

export interface IntroButtonInput {
  durationSec: number | undefined;
  positionSec: number;
  prefs: Partial<TrackingPrefs> | undefined;
  /** Playback was past the intro at some point on this page (skipped, watched or seeked): never offer it again. */
  passed: boolean;
  /** The user closed the button on this page. */
  dismissed: boolean;
  ownSec?: number;
}

/**
 * Button mode: where Skip intro would jump to while it should be on screen, else undefined. Shown inside
 * the intro of a long recording (also after a resume into the intro: it never seeks by itself), until
 * playback has been past the intro once on this page, so seeking back to rewatch the intro is left alone.
 */
export function introButtonTarget(i: IntroButtonInput): number | undefined {
  // With the intro off, a marked start still offers the button: it never moves the video by itself.
  const mode = introModeOf(i.prefs);
  if ((mode !== 'button' && !(mode === 'off' && i.ownSec !== undefined)) || i.passed || i.dismissed) return undefined;
  const skip = introSkipSec(i.durationSec, i.prefs, false, i.ownSec);
  if (skip <= 0 || !Number.isFinite(i.positionSec)) return undefined;
  return i.positionSec < skip - INTRO_BUTTON_TAIL_SEC ? skip : undefined;
}

/**
 * LEGACY helper (before content coverage): unique covered seconds counting the skipped intro as covered.
 * The overlay now uses contentFraction (core/src/coverage.ts), which leaves the intro and outro out instead.
 */
export function coveredWithIntro(intervals: readonly Interval[] | undefined, fallbackCovered: number, introSec: number): number {
  if (introSec <= 0) return fallbackCovered;
  if (!intervals) return Math.max(fallbackCovered, introSec);
  return coveredSeconds(addInterval(intervals, 0, introSec));
}

export type OutroMode = 'countdown' | 'button' | 'none';

/** Next lecture stands next to the dot for this much of the end of a recording. */
export const LAST_MINUTES_SEC = 5 * 60;

/** The last minutes of a recording (or before where the student said it ends). Nothing happens in them by itself. */
export function inLastMinutes(positionSec: number, durationSec: number | undefined, ownEndSec?: number): boolean {
  if (!(durationSec !== undefined && durationSec > 0)) return false;
  return positionSec >= Math.min(ownEndSec ?? durationSec, durationSec) - Math.min(LAST_MINUTES_SEC, durationSec * MAX_EDGE_SHARE);
}

/** At the end: count down to the next lecture (only if the student turned that on), offer a button, or nothing. */
export function decideOutro(i: { hasNextLecture: boolean; autoAdvance: boolean }): OutroMode {
  if (!i.hasNextLecture) return 'none';
  return i.autoAdvance ? 'countdown' : 'button';
}
