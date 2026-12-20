/**
 * Historical progress from Echo360's Viewed / Not viewed markers.
 *
 * Everything here is a SUGGESTION kept on `Lecture.history`, separate from measured coverage
 * (`watchedFraction`), manual ticks (`manualFraction`) and completion. Nothing in this file
 * changes watch time, study sessions, `watchedFraction`, `positionSec` or `manualFraction`; only an
 * explicit confirm (confirmHistory) marks lectures done, as an ordinary 'import' completion.
 */
import type { EchoLessonSnapshot, ISODateTime, Lecture, LectureHistory } from './types';
import { withLectureCompletion } from './sync';

export type HistoryStatus = 'likely-done' | 'uncertain' | 'not-viewed' | 'unknown';
export interface HistoryInference {
  status: HistoryStatus;
  /** 0..100, only ever Echo360's own number. */
  percent?: number;
  reason: string;
}
export interface HistoryInput {
  /** Recording start (chronological key). Missing: ignored, there is nothing to order by. */
  recordedAt?: string;
  future?: boolean;
  viewed?: boolean;
  /** A class with no recording: skipped, so it neither counts nor breaks the run. */
  noMedia?: boolean;
  /** 0..100 */
  viewedPercent?: number;
}

/** A real percentage at or above this counts as watched (matches the tracker's coverage threshold). */
export const HISTORY_DONE_PERCENT = 90;

const validPct = (p: unknown): p is number => typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 100;
const timeOf = (iso?: string) => {
  const t = typeof iso === 'string' ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : undefined;
};

/**
 * Per-item inference; the result array is in the same order as `items`.
 * - A real percentage wins: used as is (never rounded up, never turned into 100), >= 90 likely-done,
 *   1..89 uncertain (partly viewed), 0 not-viewed.
 * - Otherwise: the unbroken run of Viewed recordings from the earliest, up to the first Not viewed one,
 *   is likely-done; Viewed after a gap is uncertain; Not viewed stays not-viewed.
 * - Future recordings, ones without a time and ones without any indicator are ignored ('unknown');
 *   an unknown past recording also breaks the run (we cannot vouch for what follows it).
 */
export function inferHistory(items: HistoryInput[], now: Date | string = new Date()): HistoryInference[] {
  const nowMs = typeof now === 'string' ? timeOf(now) ?? Date.now() : now.getTime();
  const out: HistoryInference[] = items.map(() => ({ status: 'unknown', reason: 'No viewed marker' }));
  const order: number[] = [];
  items.forEach((it, i) => {
    const t = timeOf(it.recordedAt);
    if (it.future) out[i] = { status: 'unknown', reason: 'Not recorded yet' };
    else if (it.noMedia) out[i] = { status: 'unknown', reason: 'No recording' };
    else if (t === undefined) out[i] = { status: 'unknown', reason: 'No recording date' };
    else if (t > nowMs) out[i] = { status: 'unknown', reason: 'Not recorded yet' };
    else order.push(i);
  });
  order.sort((a, b) => timeOf(items[a].recordedAt)! - timeOf(items[b].recordedAt)! || a - b);

  let broken = false;
  for (const i of order) {
    const it = items[i];
    if (validPct(it.viewedPercent)) {
      const p = it.viewedPercent;
      if (p <= 0) out[i] = { status: 'not-viewed', percent: 0, reason: 'Echo360 shows 0% viewed' };
      else if (p >= HISTORY_DONE_PERCENT) out[i] = { status: 'likely-done', percent: p, reason: `Echo360 shows ${p}% viewed` };
      else out[i] = { status: 'uncertain', percent: p, reason: `Echo360 shows ${p}% viewed` };
      if (p <= 0) broken = true;
      continue;
    }
    if (it.viewed === true) {
      out[i] = broken
        ? { status: 'uncertain', reason: 'Viewed after a lecture that was not' }
        : { status: 'likely-done', reason: 'Viewed, with every earlier lecture viewed too' };
    } else if (it.viewed === false) {
      out[i] = { status: 'not-viewed', reason: 'Not viewed on Echo360' };
      broken = true;
    } else {
      broken = true; // no indicator on a past recording
    }
  }
  return out;
}

/**
 * Merge step: set or refresh `Lecture.history` for one module from its (non-future) lessons.
 * Mutates the lecture objects in `lectures` (the merge works on a draft) and ONLY ever writes
 * `history`. A user's answer (`confirmed`) is kept. Lectures that now read not-viewed/unknown lose an
 * unconfirmed suggestion. `seenAt` is the snapshot's own time, so repeated merges are stable.
 */
export function mergeEchoHistory(lectures: Lecture[], moduleId: string, lessons: EchoLessonSnapshot[], seenAt: ISODateTime): void {
  const byLesson = new Map<string, Lecture>();
  for (const l of lectures) if (l.moduleId === moduleId && l.echoLessonId) byLesson.set(l.echoLessonId, l);
  const inf = inferHistory(
    lessons.map((x) => ({ recordedAt: x.startISO, future: x.future, noMedia: x.noMedia, viewed: x.viewed, viewedPercent: x.viewedPercent })),
    seenAt,
  );
  lessons.forEach((lesson, i) => {
    const lec = byLesson.get(lesson.lessonId);
    if (!lec) return;
    const r = inf[i];
    const prev = lec.history;
    if (r.status === 'likely-done' || r.status === 'uncertain') {
      if (prev?.confirmed) return; // the user already answered
      const next: LectureHistory = { status: r.status, source: 'echo-viewed', seenAt: typeof seenAt === 'string' ? seenAt : new Date(0).toISOString() };
      if (r.percent !== undefined) next.percent = r.percent;
      if (!prev || prev.status !== next.status || prev.percent !== next.percent || prev.seenAt !== next.seenAt) lec.history = next;
    } else if (prev && !prev.confirmed) {
      delete lec.history;
    }
  });
}

/** Still waiting for the user: unconfirmed, and nothing real (tick, untick, coverage, partial tick) exists on the lecture. */
export function isHistoryPending(l: Lecture): boolean {
  const h = l.history;
  if (!h || h.confirmed) return false;
  if (h.status !== 'likely-done' && h.status !== 'uncertain') return false;
  if (l.done || l.completionChangedAt || l.sample) return false;
  if ((l.watchedFraction ?? 0) > 0 || (l.manualFraction ?? 0) > 0) return false;
  return true;
}

export function pendingHistory(lectures: Lecture[], moduleId: string): { likelyDone: Lecture[]; uncertain: Lecture[] } {
  const mine = lectures.filter((l) => l.moduleId === moduleId && isHistoryPending(l)).sort((a, b) => a.index - b.index);
  return {
    likelyDone: mine.filter((l) => l.history!.status === 'likely-done'),
    uncertain: mine.filter((l) => l.history!.status === 'uncertain'),
  };
}

/** [1,2,3,5] -> "1–3, 5" */
export function describeIndexes(indexes: number[]): string {
  const xs = [...new Set(indexes)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < xs.length; ) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
    parts.push(j > i ? `${xs[i]}\u2013${xs[j]}` : String(xs[i]));
    i = j + 1;
  }
  return parts.join(', ');
}

/** One-line module summary, or undefined when nothing is waiting. "Echo360 shows lectures 1–8 viewed". */
export function historyLine(lectures: Lecture[], moduleId: string): string | undefined {
  const { likelyDone, uncertain } = pendingHistory(lectures, moduleId);
  const all = [...likelyDone, ...uncertain];
  if (!all.length) return undefined;
  const idx = describeIndexes(all.map((l) => l.index));
  const noun = all.length === 1 ? 'lecture' : 'lectures';
  return `Echo360 shows ${noun} ${idx} viewed${uncertain.length && !likelyDone.length ? ' (uncertain)' : ''}`;
}

/** Muted per-row wording, or undefined. */
export function historyRowLabel(l: Lecture): string | undefined {
  if (!isHistoryPending(l)) return undefined;
  const h = l.history!;
  if (h.percent !== undefined) return `${h.percent}% viewed on Echo360`;
  return h.status === 'uncertain' ? 'Viewed on Echo360 \u00b7 uncertain' : 'Viewed on Echo360';
}

/* ------------------------------ confirm / adjust / undo ------------------------------ */

/** What Undo needs to put a lecture back exactly. */
export interface HistoryUndoEntry {
  id: string;
  done: boolean;
  doneAt?: ISODateTime;
  completion?: Lecture['completion'];
  completionChangedAt?: ISODateTime;
  history?: LectureHistory;
}
export interface HistoryChange {
  lectures: Lecture[];
  /** Lectures that changed, as they were before. Empty = nothing happened. */
  before: HistoryUndoEntry[];
}

const snapshotOf = (l: Lecture): HistoryUndoEntry => ({
  id: l.id,
  done: l.done,
  ...(l.doneAt !== undefined ? { doneAt: l.doneAt } : {}),
  ...(l.completion !== undefined ? { completion: l.completion } : {}),
  ...(l.completionChangedAt !== undefined ? { completionChangedAt: l.completionChangedAt } : {}),
  ...(l.history !== undefined ? { history: l.history } : {}),
});

/**
 * Confirm lectures as watched. `ids` omitted = every likely-done pending lecture of the module
 * (uncertain ones only when named in `ids`). Marks done with source 'import' / origin 'echo-history',
 * stamps completionChangedAt and sets history.confirmed = 'done'. Skips anything not pending (so a
 * lecture the user ticked or unticked is never touched). Never changes watchedFraction.
 */
export function confirmHistory(lectures: Lecture[], moduleId: string, at: ISODateTime, ids?: string[]): HistoryChange {
  const want = ids ? new Set(ids) : undefined;
  const before: HistoryUndoEntry[] = [];
  const out = lectures.map((l) => {
    if (l.moduleId !== moduleId || !isHistoryPending(l)) return l;
    if (want ? !want.has(l.id) : l.history!.status !== 'likely-done') return l;
    before.push(snapshotOf(l));
    const done = withLectureCompletion(l, true, 'import', at);
    return {
      ...done,
      completion: { source: 'import' as const, at, origin: 'echo-history' as const },
      history: { ...l.history!, confirmed: 'done' as const, confirmedAt: at },
    };
  });
  return before.length ? { lectures: out, before } : { lectures, before };
}

/** "Not watched": remember the answer so it is not suggested again. Touches nothing but history. */
export function dismissHistory(lectures: Lecture[], moduleId: string, at: ISODateTime, ids?: string[]): HistoryChange {
  const want = ids ? new Set(ids) : undefined;
  const before: HistoryUndoEntry[] = [];
  const out = lectures.map((l) => {
    if (l.moduleId !== moduleId || !isHistoryPending(l)) return l;
    if (want && !want.has(l.id)) return l;
    before.push(snapshotOf(l));
    return { ...l, history: { ...l.history!, confirmed: 'not-done' as const, confirmedAt: at } };
  });
  return before.length ? { lectures: out, before } : { lectures, before };
}

/** Put the affected lectures back exactly (done, doneAt, completion, completionChangedAt, history). */
export function undoHistory(lectures: Lecture[], before: HistoryUndoEntry[]): Lecture[] {
  if (!before.length) return lectures;
  const prev = new Map(before.map((b) => [b.id, b]));
  return lectures.map((l) => {
    const b = prev.get(l.id);
    if (!b) return l;
    const { doneAt: _d, completion: _c, completionChangedAt: _t, history: _h, ...rest } = l;
    return {
      ...rest,
      done: b.done,
      ...(b.doneAt !== undefined ? { doneAt: b.doneAt } : {}),
      ...(b.completion !== undefined ? { completion: b.completion } : {}),
      ...(b.completionChangedAt !== undefined ? { completionChangedAt: b.completionChangedAt } : {}),
      ...(b.history !== undefined ? { history: b.history } : {}),
    };
  });
}
