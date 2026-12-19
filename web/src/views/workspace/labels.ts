import type { QuestionStatus } from '@core';

/** Tint per status (hex from the design tokens). Unresolved ones are the loud ones. */
export const STATUS_TINT: Record<QuestionStatus, string> = {
  'not-started': '#717A90',
  attempting: '#8B7CF6',
  solved: '#3DD68C',
  'solved-with-help': '#5FC4B4',
  stuck: '#F0716A',
  skipped: '#A9B1C3',
  'needs-revision': '#F2B24C',
};

export const STATUS_SHORT: Record<QuestionStatus, string> = {
  'not-started': 'To do',
  attempting: 'Trying',
  solved: 'Solved',
  'solved-with-help': 'With help',
  stuck: 'Stuck',
  skipped: 'Skipped',
  'needs-revision': 'Revise',
};

export const SCALE_1_5 = [1, 2, 3, 4, 5] as const;

/** 754 -> '12:34', 3754 -> '1:02:34' (always at least m:ss). */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h > 0 ? `${h}:${String(m).padStart(2, '0')}` : String(m)}:${String(r).padStart(2, '0')}`;
}

/** Compact per-question time: '', '45s', '12m', '1h 05m'. */
export function shortTime(sec: number): string {
  if (!sec || sec < 1) return '';
  if (sec < 60) return `${Math.floor(sec)}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
