/**
 * Completion rules on the Echo360 player. Pure (no chrome/DOM): lesson-content.ts feeds it one
 * observation per tick and acts on what it returns.
 *
 *  - Coverage: when the MERGED unique coverage (all tabs and past sessions) first reaches
 *    prefs.tracking.coverageThreshold, emit ONE 'complete' event with source 'coverage', once the
 *    recording is over or the student leaves it, never while it is still on. The record's sticky
 *    `completed` marker stops it from ever being emitted again, even after an Undo.
 *  - Final window: the outro, the last prefs.tracking.finalWindowMin minutes, capped at 25% of short
 *    recordings. Without one (the default) it is the last seconds: the lecture is over. Entering it (by
 *    playing or by seeking) shows a small prompt; with auto-tick on, and enough prior coverage, it emits a
 *    'complete' event with source 'final-window' instead.
 *    Auto-tick fires at most once per page, so an Undo is never fought by the rule; across reloads,
 *    an explicit undo of the lecture (explicitlyUndone) blocks it for good, leaving only the prompt.
 *  - Coverage is CONTENT coverage when the caller passes `coverageFraction` (core/src/coverage.ts:
 *    configured intro and outro left out), else plain covered seconds / duration.
 *  - Manual: Mark complete / Undo events (source 'overlay') are built by markEvent().
 *
 * Nothing here pauses or closes the video.
 */
import type { CompletionSource, EchoWatchRecord, Lecture, Preferences, WatchEvent } from '@core';
import { sortedWatchEvents } from '../../../core/src/sync';
import { END_OF_RECORDING_SEC } from '../../../core/src/coverage';
import { DEFAULT_COVERAGE_THRESHOLD, coverageReached } from './watch-tracker';

type TrackingPrefs = Preferences['tracking'];

/** Share of a recording the final window may take at most (short recordings). */
export const FINAL_WINDOW_MAX_SHARE = 0.25;

/** Final window length in seconds for a recording of `durationSec`. 0 when disabled or unknown. */
export function finalWindowSec(durationSec: number | undefined, finalWindowMin: number): number {
  if (!(typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0)) return 0;
  if (!(typeof finalWindowMin === 'number' && Number.isFinite(finalWindowMin) && finalWindowMin > 0)) return 0;
  return Math.min(finalWindowMin * 60, durationSec * FINAL_WINDOW_MAX_SHARE);
}

/** Where the lecture is over: its outro if it has one, else its last seconds. */
function endWindowSec(durationSec: number | undefined, finalWindowMin: number): number {
  return finalWindowSec(durationSec, finalWindowMin) || finalWindowSec(durationSec, END_OF_RECORDING_SEC / 60);
}

/**
 * The duration the rules should use. HLS/MSE players report NaN before metadata and Infinity until
 * the stream is fully described; those must never be mistaken for "no final window" forever (nor
 * cached): fall back to a finite seekable end, then to the duration stored from an earlier visit.
 * Re-evaluated on every call, so a late `durationchange` is picked up at once.
 */
export function effectiveDuration(videoDuration: number, seekableEnd: number | undefined, storedDuration: number | undefined): number | undefined {
  const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
  if (ok(videoDuration)) return videoDuration;
  if (videoDuration === Infinity && ok(seekableEnd)) return seekableEnd;
  if (ok(storedDuration)) return storedDuration;
  return undefined;
}

export function inFinalWindow(positionSec: number, durationSec: number | undefined, finalWindowMin: number): boolean {
  const w = endWindowSec(durationSec, finalWindowMin);
  return w > 0 && Number.isFinite(positionSec) && positionSec >= (durationSec as number) - w;
}

/**
 * True when the lecture is not done because the user said so: an Undo / untick on the player (an
 * 'uncomplete' event) or in the app (completionChangedAt set while not done). The final-window
 * auto-tick must then never fire for it again, on this page or after a refresh; the prompt may still
 * offer Mark complete.
 */
export function explicitlyUndone(
  done: boolean,
  lecture: Pick<Lecture, 'done' | 'completionChangedAt'> | undefined,
  rec: Pick<EchoWatchRecord, 'events'> | null | undefined,
): boolean {
  if (done) return false;
  if (lecture && !lecture.done && typeof lecture.completionChangedAt === 'string' && lecture.completionChangedAt !== '') return true;
  return sortedWatchEvents(rec?.events).some((e) => e.type === 'uncomplete');
}

export interface RuleInput {
  now: number;
  /** Current playback position, recording seconds. */
  positionSec: number;
  /** Finite media duration, or undefined before metadata / for live streams. */
  durationSec: number | undefined;
  /** Merged unique covered seconds (stored record ∪ this page). */
  coveredSec: number;
  /**
   * 0..1 coverage to judge instead of coveredSec / duration: the content coverage (intro and outro
   * left out). Used for both the threshold and autoTickMinCoverage.
   */
  coverageFraction?: number;
  /** The recording is still going: a coverage completion waits for its end (or for `leave`). */
  stillOn?: boolean;
  /** The user explicitly undid this lecture (explicitlyUndone): never auto-tick it. */
  autoTickBlocked?: boolean;
  /** Merged record's sticky marker: the coverage event was already emitted at some point. */
  coverageCompleted: boolean;
  /** Effective completion status as the player shows it (app state + unmerged events). */
  done: boolean;
  prefs: TrackingPrefs;
}

export type RuleAction =
  /** Append this event to the watch record (and flush). */
  | { kind: 'emit'; event: WatchEvent }
  /** Final window entered with auto-tick: show "Marked complete · Undo". */
  | { kind: 'auto-ticked'; event: WatchEvent }
  /** Final window entered after coverage had already completed the lecture on this page: same next step as auto-tick. */
  | { kind: 'reached-end' }
  /** Final window entered (manual mode): offer Mark complete. */
  | { kind: 'prompt' }
  /** Left the final window (e.g. seeked back). */
  | { kind: 'leave' };

export function makeEvent(id: string, type: WatchEvent['type'], source: CompletionSource, nowMs: number): WatchEvent {
  return { id, type, source, at: new Date(nowMs).toISOString() };
}

const fractionOf = (i: RuleInput): number | undefined => (typeof i.coverageFraction === 'number' && Number.isFinite(i.coverageFraction) ? i.coverageFraction : undefined);

export class CompletionRules {
  private inside = false;
  private coverageEmitted = false;
  private autoTicked = false;
  /** Armed when the final window is entered while not done; cleared by firing, a manual action or completion. */
  private armed = false;
  /** The user already chose (Mark complete or Undo) on this visit to the window. */
  private answered = false;
  private readonly newId: () => string;

  constructor(newId: () => string) {
    this.newId = newId;
  }

  /** True once auto-tick fired on this page (it never fires twice per page). */
  get autoTickedThisPage(): boolean {
    return this.autoTicked;
  }

  /**
   * Build a manual event from the overlay: Mark complete or Undo. A manual action also disarms a
   * pending auto-tick, so the rule never overrides what the user just chose.
   */
  markEvent(done: boolean, nowMs: number): WatchEvent {
    this.armed = false;
    this.answered = true; // an explicit choice (including Undo) is never nagged again this visit
    return makeEvent(this.newId(), done ? 'complete' : 'uncomplete', 'overlay', nowMs);
  }

  /** True while Mark complete should be offered: inside the window, not done, enabled, not answered yet. */
  promptWanted(done: boolean, prefs: TrackingPrefs): boolean {
    return this.inside && !done && prefs.finalWindowPrompt && !this.answered;
  }

  /** The coverage completion, if it is due and was never given. Also asked for as the student leaves the page. */
  leave(i: RuleInput): WatchEvent | undefined {
    const dur = i.durationSec;
    if (!(typeof dur === 'number' && Number.isFinite(dur) && dur > 0) || i.coverageCompleted || this.coverageEmitted) return undefined;
    const threshold = i.prefs.coverageThreshold > 0 ? i.prefs.coverageThreshold : DEFAULT_COVERAGE_THRESHOLD;
    const frac = fractionOf(i);
    if (!(frac !== undefined ? frac >= Math.min(1, threshold) - 1e-3 : coverageReached(i.coveredSec, dur, threshold))) return undefined;
    this.coverageEmitted = true;
    return makeEvent(this.newId(), 'complete', 'coverage', i.now);
  }

  /** Enough was watched for reaching the end to count. */
  watchedEnough(i: RuleInput): boolean {
    const minCov = Math.max(0, i.prefs.autoTickMinCoverage || 0);
    const coverage = fractionOf(i) ?? i.coveredSec / (i.durationSec || Infinity);
    return minCov <= 0 || coverage >= minCov - 1e-9;
  }

  step(i: RuleInput): RuleAction[] {
    const out: RuleAction[] = [];
    const dur = i.durationSec;
    if (!(typeof dur === 'number' && Number.isFinite(dur) && dur > 0)) return out;
    const p = i.prefs;
    let done = i.done;

    // 1. Coverage threshold: once, ever (the sticky marker survives reloads; the flag covers this page).
    const nowInside = inFinalWindow(i.positionSec, dur, p.finalWindowMin);
    const byCoverage = i.stillOn && !nowInside ? undefined : this.leave(i);
    if (byCoverage) {
      out.push({ kind: 'emit', event: byCoverage });
      done = true;
    }

    // 2. Final window.
    const entering = nowInside && !this.inside;
    if (!nowInside && this.inside) {
      out.push({ kind: 'leave' });
      this.answered = false;
    }
    this.inside = nowInside;
    if (!nowInside) {
      this.armed = false;
      return out;
    }
    if (entering) this.armed = !done && p.autoTickFinalWindow && !this.autoTicked && !i.autoTickBlocked;
    if (i.autoTickBlocked) this.armed = false;
    // Watching straight through passes the coverage threshold before the final minutes.
    if (entering && done && this.coverageEmitted && p.autoTickFinalWindow && !this.autoTicked && !i.autoTickBlocked) {
      this.autoTicked = true;
      out.push({ kind: 'reached-end' });
    }
    if (done) {
      this.armed = false;
      return out;
    }

    if (this.armed && this.watchedEnough(i)) {
      // On entering, or later inside the window once enough has been watched.
      this.armed = false;
      this.autoTicked = true;
      const event = makeEvent(this.newId(), 'complete', 'final-window', i.now);
      out.push({ kind: 'emit', event }, { kind: 'auto-ticked', event });
    } else if (entering && p.finalWindowPrompt) {
      out.push({ kind: 'prompt' });
    }
    return out;
  }
}
