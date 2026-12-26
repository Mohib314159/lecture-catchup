import type { QuestionStatus, SheetQuestion } from '@core';

/** Tint per status (palette tokens, so they follow Settings > Appearance). Unresolved ones are the loud ones. */
export const STATUS_TINT: Record<QuestionStatus, string> = {
  'not-started': 'rgb(var(--c-ink-3))',
  attempting: 'rgb(var(--c-accent))',
  solved: 'rgb(var(--c-good))',
  'solved-with-help': 'rgb(var(--c-mod2))',
  stuck: 'rgb(var(--c-warn))',
  skipped: 'rgb(var(--c-ink-2))',
  'needs-revision': 'rgb(var(--c-mod6))',
};

export const STATUS_SHORT: Record<QuestionStatus, string> = {
  'not-started': 'To do',
  attempting: 'In progress',
  solved: 'Solved',
  'solved-with-help': 'With help',
  stuck: 'Attempted',
  skipped: 'Skipped',
  'needs-revision': 'Revise',
};

/** The status in a word or two, saying which help when the student did. */
export function statusShort(q: Pick<SheetQuestion, 'status' | 'help'>): string {
  if (q.status === 'solved-with-help' && q.help) return q.help === 'hint' ? 'With a hint' : 'With solution';
  return STATUS_SHORT[q.status];
}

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
