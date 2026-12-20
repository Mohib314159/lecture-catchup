/** Display-only helpers for Backlog rows: clean titles and quiet secondary lines. */
import type { Lecture, Module } from '@core';
import { formatDate, formatMin } from '../../lib/format';

const DAY = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\\.?,?';
const MON = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
const TIME = '(?:[,\\s]+\\d{1,2}:\\d{2}(?:\\s?[ap]m)?)?';
const TRAIL_DATES = [
  new RegExp(`[\\s\\-–—·|,(]*${DAY}\\s*\\d{1,2}(?:st|nd|rd|th)?\\s*${MON}(?:\\s+\\d{4})?${TIME}\\)?\\s*$`, 'i'),
  new RegExp(`[\\s\\-–—·|,(]*\\d{1,2}(?:st|nd|rd|th)?\\s+${MON}(?:\\s+\\d{4})?${TIME}\\)?\\s*$`, 'i'),
  /[\s\-–—·|,(]*\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?\)?\s*$/,
];

function esc(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A clean lecture title: no trailing date glued on, no repeated module name or code. Falls back to "Lecture N". */
export function cleanLectureTitle(l: Pick<Lecture, 'title' | 'index'>, m: Pick<Module, 'name' | 'code'>): string {
  let t = (l.title ?? '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    const before = t;
    for (const re of TRAIL_DATES) t = t.replace(re, '').trim();
    if (t === before) break;
  }
  for (const own of [m.code, m.name]) {
    if (!own || !own.trim()) continue;
    t = t.replace(new RegExp(`^${esc(own.trim())}\\s*[-–—:·|,]*\\s*`, 'i'), '').trim();
    t = t.replace(new RegExp(`\\s*[-–—:·|,]*\\s*${esc(own.trim())}$`, 'i'), '').trim();
  }
  // "Lecture 12Foo" -> "Lecture 12 Foo"
  t = t.replace(/^(Lecture|Lec)\s*(\d+)(?=[A-Za-z])/i, '$1 $2').replace(/^[\s\-–—:·|,]+|[\s\-–—:·|,]+$/g, '');
  return t || `Lecture ${l.index}`;
}

/** "Mon 3 Nov", from the recorded date, if known. */
export function recordedLabel(l: Pick<Lecture, 'recordedAt'>): string | undefined {
  return l.recordedAt ? formatDate(l.recordedAt, 'short') || undefined : undefined;
}

/** Quiet secondary line: recorded date, time at your speed, coverage. */
export function lectureSubtitle(l: Lecture, m: Pick<Module, 'playbackSpeed'>): string {
  const parts: string[] = [];
  const d = recordedLabel(l);
  if (d) parts.push(d);
  const speed = m.playbackSpeed || 1;
  parts.push(speed > 1 ? `${formatMin(l.durationMin / speed)} at ${speed}×` : formatMin(l.durationMin));
  if (l.watchedFraction > 0 && !l.done) parts.push(`${Math.round(l.watchedFraction * 100)}% watched`);
  else if ((l.manualFraction ?? 0) > 0 && !l.done) parts.push(`${Math.round((l.manualFraction ?? 0) * 100)}% marked`);
  return parts.join(' · ');
}
