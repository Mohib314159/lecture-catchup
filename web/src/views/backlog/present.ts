/** Display-only helpers for Backlog rows: clean titles and quiet secondary lines. */
import { completionLabel, coverageText, coverageThresholdOf, displayLectureTitle, historyRowLabel, type Lecture, type Module } from '@core';
import { formatDate, formatMin } from '../../lib/format';

/** A clean lecture title (core rule): no glued-on date, no repeated module name or code; generic Echo360 titles become "Lecture N". */
export function cleanLectureTitle(l: Pick<Lecture, 'title' | 'index'>, m: Pick<Module, 'name' | 'code'>): string {
  return displayLectureTitle(l, m);
}

/** "Mon 3 Nov", from the recorded date, if known. */
export function recordedLabel(l: Pick<Lecture, 'recordedAt'>): string | undefined {
  return l.recordedAt ? formatDate(l.recordedAt, 'short') || undefined : undefined;
}

/** Quiet secondary line: recorded date, time at your speed, coverage. */
export function lectureSubtitle(l: Lecture, m: Pick<Module, 'playbackSpeed'>, threshold = coverageThresholdOf(undefined)): string {
  const cov = coverageText(l, l.watchedFraction, threshold);
  const parts: string[] = [];
  const d = recordedLabel(l);
  if (d) parts.push(d);
  const speed = m.playbackSpeed || 1;
  parts.push(speed > 1 ? `${formatMin(l.durationMin / speed)} at ${speed}×` : formatMin(l.durationMin));
  if (l.done) {
    const how = completionLabel(l.completion, l.watchedFraction);
    if (how) parts.push(how.text);
  } else if (cov) parts.push(cov.text); // says why when it is watched but not ticked
  else if ((l.manualFraction ?? 0) > 0 && !l.done) parts.push(`${Math.round((l.manualFraction ?? 0) * 100)}% marked`);
  else if (historyRowLabel(l)) parts.push(historyRowLabel(l)!); // suggestion from Echo360, unconfirmed
  return parts.join(' · ');
}
