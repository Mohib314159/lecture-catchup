/** Text for the Echo360 overlay. Pure. */
import { completionLabel as coreLabel } from '../../../../core/src/completion-label';
import type { CompletionSource } from '../../../../core/src/types';

/** 1390 -> "23:10", 3723 -> "1:02:03". */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Same wording as the speed injector's green ETA: "<1 min left", "29 min left", "1h 5m left". */
export function etaMainPart(seconds: number): string {
  if (seconds < 60) return '<1 min left';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min left`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m left`;
}

export function fmtSpeed(s: number): string {
  return `${Math.round(s * 100) / 100}x`;
}

/** Wall-clock time like the injector shows it ("0:33" / "00:33" depending on locale). */
export function clockAt(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** 41 -> "41 min", 65 -> "1h 05m". */
export function fmtMin(min: number): string {
  const m = Math.max(0, Math.round(Number.isFinite(min) ? min : 0));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export interface PlaybackView {
  durationSec: number | undefined;
  positionSec: number;
  speed: number;
  paused: boolean;
}

/** Recording seconds left, divided by speed: wall seconds to the end of the video. Undefined if unknown. */
export function remainingWallSec(v: PlaybackView): number | undefined {
  if (!(typeof v.durationSec === 'number' && Number.isFinite(v.durationSec) && v.durationSec > 0)) return undefined;
  const speed = Number.isFinite(v.speed) && v.speed > 0 ? v.speed : 1;
  const left = Math.max(0, v.durationSec - Math.max(0, v.positionSec));
  return left / speed;
}

/** What the card says about the recording: "29 min left", then "at 2x, ends 0:33" (or "at 2x, paused"). */
export interface VideoLeft {
  /** The big part: "29", "1h 5m", "<1". */
  num: string;
  /** "min left" or "left". */
  unit: string;
  /** "at 2x, ends 0:33" / "at 2x, paused". */
  rest: string;
  /** For the small strip: "ends 0:33" / "paused". */
  short: string;
}

/** Null when the length is unknown or the recording is over. */
export function videoLeft(v: PlaybackView, nowMs: number): VideoLeft | null {
  const rem = remainingWallSec(v);
  if (rem === undefined || rem <= 0) return null;
  const [, num, unit] = /^(.+?) ((?:min )?left)$/.exec(etaMainPart(rem))!;
  const short = v.paused ? 'paused' : `ends ${clockAt(nowMs + rem * 1000)}`;
  return { num, unit, rest: `at ${fmtSpeed(v.speed > 0 ? v.speed : 1)}, ${short}`, short };
}

/**
 * Study estimate: the rest of the video at this speed, times the learned study factor
 * ((1 + notes overhead) × your measured pace). "About 41 min with notes, done by 0:45".
 */
export function studyEtaText(v: PlaybackView, factor: number, nowMs: number): string | null {
  const rem = remainingWallSec(v);
  if (rem === undefined || rem <= 0) return null;
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const min = (rem * f) / 60;
  return `${min < 1 ? 'Under a minute' : `About ${fmtMin(min)}`} with notes, done by ${clockAt(nowMs + rem * f * 1000)}`;
}

/** Actual vs estimated minutes: "7 min ahead of the estimate" / "5 min behind" / "right on the estimate". */
export function aheadBehindText(actualMin: number, estimateMin: number | undefined): string | null {
  if (!(typeof estimateMin === 'number' && Number.isFinite(estimateMin) && estimateMin > 0)) return null;
  const diff = estimateMin - actualMin;
  if (Math.abs(diff) < 1) return 'right on the estimate';
  return diff > 0 ? `${Math.round(diff)} min ahead of the estimate` : `${Math.round(-diff)} min behind the estimate`;
}

/** "Auto-completed · reached the end", "Ticked by you", ... (wording shared with the dashboard). */
export function completionLabel(done: boolean, source?: string, watchedFraction?: number): string {
  if (!done) return 'Not complete';
  const l = source ? coreLabel({ source: source as CompletionSource }, watchedFraction) : null;
  return l ? l.text : 'Complete';
}
