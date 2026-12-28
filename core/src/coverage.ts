/**
 * Intro / outro handling and CONTENT coverage, shared by the Echo360 overlay, the sync merge and the
 * dashboard so all three say the same number. Pure.
 *
 * Four things stay separate (see watch-tracker.ts): study time, unique watched coverage, playback
 * position and completion. This file only reshapes coverage: with `contentCoverage` on (default), the
 * deliberately configured intro (first N minutes, unless the intro mode is 'off') and outro (the last
 * minutes, none unless the student sets some) are left out, so "100% watched" means every second of the lecture content was played.
 * Seeking never adds coverage (the tracker only records played intervals), so neither does this.
 *
 * No import from migrate.ts (it imports sync.ts, which imports this): defaults are resolved here.
 */
import type { EchoWatchRecord, Lecture, ModuleId, Preferences } from './types';

type Tracking = Preferences['tracking'];

export const DEFAULT_INTRO_MIN = 5;
/** None: many lecturers teach to the last minute. */
export const DEFAULT_OUTRO_MIN = 0;
export const DEFAULT_COVERAGE_THRESHOLD_FRAC = 0.9;
/** Recordings this long or shorter are never skipped and keep their full range as content. */
export const DEFAULT_SHORT_RECORDING_MIN = 15;
/** The intro and the outro may each take at most this share of a recording. */
export const MAX_EDGE_SHARE = 0.25;
/** A start or end the student marked on one lecture may take up to half of it. */
export const MAX_OWN_EDGE_SHARE = 0.5;

export type IntroMode = 'auto' | 'button' | 'off';

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const nonNeg = (x: unknown, d: number): number => (num(x) && x >= 0 ? x : d);

/** The intro mode in force. Old data has no mode: skipIntroMin 0 meant off, anything else auto-skip. */
export function introModeOf(t: Partial<Tracking> | undefined): IntroMode {
  const m = t?.introMode;
  if (m === 'auto' || m === 'button' || m === 'off') return m;
  return t?.skipIntroMin === 0 ? 'off' : 'auto';
}

/** Intro and outro minutes for a module: its override where set, else the global values. */
export function edgeMinutes(t: Partial<Tracking> | undefined, moduleId?: ModuleId): { introMin: number; outroMin: number } {
  const o = moduleId ? t?.moduleOverrides?.[moduleId] : undefined;
  const introMin = nonNeg(o?.introMin, nonNeg(t?.skipIntroMin, DEFAULT_INTRO_MIN));
  const outroMin = nonNeg(o?.outroMin, nonNeg(t?.finalWindowMin, DEFAULT_OUTRO_MIN));
  return { introMin, outroMin };
}

/**
 * Tracking prefs with a module's overrides applied (skipIntroMin / finalWindowMin replaced), so every
 * rule downstream (intro skip, final window, auto-tick) uses the module's minutes without knowing about
 * overrides. Returns the same object when nothing changes.
 */
export function trackingFor<T extends Partial<Tracking>>(t: T, moduleId?: ModuleId): T {
  const o = moduleId ? t.moduleOverrides?.[moduleId] : undefined;
  if (!o) return t;
  const out = { ...t };
  if (num(o.introMin) && o.introMin >= 0) out.skipIntroMin = o.introMin;
  if (num(o.outroMin) && o.outroMin >= 0) out.finalWindowMin = o.outroMin;
  return out;
}

/** True for a recording too short (or of unknown length) to have an intro or outro cut from it. */
export function isShortRecording(durationSec: number | undefined, t: Partial<Tracking> | undefined): boolean {
  const minMin = nonNeg(t?.skipIntroMinDurationMin, DEFAULT_SHORT_RECORDING_MIN);
  return !(num(durationSec) && durationSec > minMin * 60);
}

/**
 * The part of a recording that counts as content, in seconds: [start, end). The whole recording when
 * content coverage is off, the length is unknown or the recording is short.
 */
export function contentRange(
  durationSec: number | undefined,
  t: Partial<Tracking> | undefined,
  moduleId?: ModuleId,
  own?: EchoWatchRecord['edges'],
): { start: number; end: number } | undefined {
  if (!(num(durationSec) && durationSec > 0)) return undefined;
  const full = { start: 0, end: durationSec };
  if (t?.contentCoverage === false) return full;
  const short = isShortRecording(durationSec, t);
  const { introMin, outroMin } = edgeMinutes(t, moduleId);
  const cap = durationSec * MAX_EDGE_SHARE;
  const ownCap = durationSec * MAX_OWN_EDGE_SHARE;
  let start = short || introModeOf(t) === 'off' ? 0 : Math.min(introMin * 60, cap);
  let end = short ? durationSec : durationSec - Math.min(outroMin * 60, cap);
  if (num(own?.startSec)) start = Math.max(0, Math.min(own.startSec, ownCap));
  if (num(own?.endSec)) end = Math.min(durationSec, Math.max(own.endSec, durationSec - ownCap));
  return { start, end };
}

/** Seconds of [start, end) covered by `intervals` (sorted or not, overlapping or not). */
export function coveredWithin(intervals: unknown, start: number, end: number): number {
  if (!Array.isArray(intervals) || !(end > start)) return 0;
  const clipped: [number, number][] = [];
  for (const it of intervals) {
    if (!Array.isArray(it) || it.length < 2) continue;
    const a = Math.max(start, Number(it[0]));
    const b = Math.min(end, Number(it[1]));
    if (num(a) && num(b) && b > a) clipped.push([a, b]);
  }
  clipped.sort((x, y) => x[0] - y[0]);
  let total = 0;
  let curA = -1;
  let curB = -1;
  for (const [a, b] of clipped) {
    if (a > curB) {
      if (curB > curA) total += curB - curA;
      curA = a;
      curB = b;
    } else if (b > curB) curB = b;
  }
  if (curB > curA) total += curB - curA;
  return total;
}

/**
 * 0..1 coverage of the content range (see contentRange), or undefined without a known length.
 * `durationSec` overrides the record's (the overlay knows the live video length). A record without
 * intervals (written by something else) falls back to its plain coveredSec / duration.
 */
export function contentFraction(
  rec: Pick<EchoWatchRecord, 'intervals' | 'coveredSec' | 'durationSec' | 'edges'> | undefined | null,
  t: Partial<Tracking> | undefined,
  moduleId?: ModuleId,
  durationSec: number | undefined = rec?.durationSec,
): number | undefined {
  if (!rec) return undefined;
  const range = contentRange(durationSec, t, moduleId, rec.edges);
  if (!range) return undefined;
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const raw = clamp((num(rec.coveredSec) ? rec.coveredSec : 0) / (durationSec as number));
  const hasIntervals = Array.isArray(rec.intervals) && rec.intervals.length > 0;
  if ((range.start === 0 && range.end === durationSec) || !hasIntervals) return raw;
  const len = range.end - range.start;
  return len > 0 ? clamp(coveredWithin(rec.intervals, range.start, range.end) / len) : raw;
}

/** The last seconds of a recording: it is over. */
export const END_OF_RECORDING_SEC = 5;
/** A record this recent, short of the end, belongs to a lecture that is still on. */
const STILL_ON_MS = 10 * 60_000;

/**
 * Enough of a lecture may have been watched minutes before it ends. It is not ticked under the student while it
 * is still on: the player says so at the end, or when they leave it (completion-rules.ts).
 */
export function stillWatching(rec: Pick<EchoWatchRecord, 'positionSec' | 'durationSec' | 'updatedAt'>, now: number = Date.now()): boolean {
  const age = now - Date.parse(rec.updatedAt);
  if (!(age >= 0 && age < STILL_ON_MS)) return false;
  return num(rec.positionSec) && num(rec.durationSec) && rec.positionSec < rec.durationSec - END_OF_RECORDING_SEC;
}

/** The coverage threshold in force (0..1]. */
export function coverageThresholdOf(t: Partial<Tracking> | undefined): number {
  const x = t?.coverageThreshold;
  return num(x) && x > 0 ? Math.min(1, x) : DEFAULT_COVERAGE_THRESHOLD_FRAC;
}

/** True once a coverage fraction reaches the threshold (a 0.1% tolerance for interval rounding). */
export function coverageFractionReached(fraction: number | undefined, threshold: number): boolean {
  return num(fraction) && fraction >= threshold - 1e-3;
}

/** "62", never rounding up into a percentage the lecture has not reached (99.6% is 99, not 100). */
export function coveragePct(fraction: number): number {
  return Math.floor(Math.max(0, Math.min(1, fraction)) * 100 + 1e-6);
}

export interface CoverageText {
  text: string;
  /** Coverage reached the auto-complete threshold. */
  reached: boolean;
  /** The lecture was unticked by an explicit choice (app, overlay Undo or bulk), so the policy leaves it alone. */
  unticked: boolean;
}

/**
 * Coverage words for an UNTICKED lecture, the same in every view. When coverage reached the threshold
 * but the lecture is not ticked, it says why instead of showing a bare "100% watched" next to an empty
 * checkbox: the user unticked it (the auto rule never overrides that), or it is not ticked yet.
 * Null for a done lecture or no coverage.
 */
export function coverageText(l: Pick<Lecture, 'done' | 'completionChangedAt'>, fraction: number | undefined, threshold: number): CoverageText | null {
  if (l.done || !num(fraction) || fraction < 0.005) return null;
  const pct = coveragePct(fraction);
  const reached = coverageFractionReached(fraction, threshold);
  const unticked = typeof l.completionChangedAt === 'string' && l.completionChangedAt !== '';
  if (!reached) return { text: `${pct}% watched`, reached, unticked };
  return { text: unticked ? `Watched ${pct}% · unticked by you` : `Watched ${pct}% · not ticked yet`, reached, unticked };
}
