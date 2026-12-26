/**
 * Question-level tracking for problem sheets: status semantics, the progress policy, and list helpers.
 * Pure functions of data; the workspace (web/src/state/questions.ts) applies the results to the store.
 *
 * PROGRESS POLICY
 * ---------------
 * Every status falls into exactly one of three groups:
 *
 *   finished    solved, solved-with-help, needs-revision
 *               The question has been worked through to an answer. needs-revision still counts as
 *               finished (you did get an answer) but is reported separately so it can be reviewed;
 *               it is never silently treated as mastered.
 *   skipped     skipped
 *               A deliberate decision not to do the question. It is resolved (it no longer blocks
 *               the sheet) but it is NOT credit: it is removed from the denominator instead of being
 *               added to the numerator, so skipping questions can never inflate progress.
 *   unresolved  not-started, attempting, stuck
 *               Work remains. These block completion and are always reported (stuck and attempting
 *               are highlighted in the UI), never shown as solved.
 *
 *   progress = finished / (total - skipped)          (0 when nothing is left to count)
 *   complete = total > 0, no unresolved, and at least one finished
 *
 * Why not 25/50/75% steps or "resolved / total": a step table ignores how many questions there
 * are, and counting skipped as done would make a sheet where you skipped five of six questions
 * read 100%. Excluding skipped questions from the denominator keeps progress an honest answer to
 * "how much of the work I chose to do is done", while `skipped` is reported separately so the
 * sheet shows "done, 2 skipped" instead of hiding it. A sheet where everything is skipped is NOT
 * complete (nothing was attempted), so the plan does not drop it silently.
 *
 * Progress is by question count, not time: sheets rarely have reliable per-question estimates and
 * a count is predictable and explainable.
 */
import type { DetectedQuestion } from './question-extract';
import type { ProblemSheet, QuestionLap, QuestionStatus, SheetQuestion } from './types';

/** Display order. The keyboard shortcuts 1..7 map to this order. */
export const QUESTION_STATUSES: readonly QuestionStatus[] = [
  'not-started',
  'attempting',
  'solved',
  'solved-with-help',
  'stuck',
  'skipped',
  'needs-revision',
];

export const STATUS_LABEL: Record<QuestionStatus, string> = {
  'not-started': 'Not started',
  attempting: 'In progress',
  solved: 'Solved',
  'solved-with-help': 'Solved with help',
  /** The lap timer's "Attempted" button sets this: worked on, not solved. */
  stuck: 'Attempted, not solved',
  skipped: 'Skipped',
  'needs-revision': 'Needs revision',
};

const FINISHED: ReadonlySet<QuestionStatus> = new Set(['solved', 'solved-with-help', 'needs-revision']);
const UNRESOLVED: ReadonlySet<QuestionStatus> = new Set(['not-started', 'attempting', 'stuck']);

/** Worked through to an answer (includes needs-revision and solved-with-help). */
export const isFinished = (s: QuestionStatus): boolean => FINISHED.has(s);
/** Work remains: not-started, attempting or stuck. */
export const isUnresolved = (s: QuestionStatus): boolean => UNRESOLVED.has(s);
/** Does not block the sheet: finished or skipped. */
export const isResolved = (s: QuestionStatus): boolean => !UNRESOLVED.has(s);

export interface QuestionSummary {
  total: number;
  /** solved + solved-with-help + needs-revision */
  finished: number;
  skipped: number;
  unresolved: number;
  counts: Record<QuestionStatus, number>;
  /** 0..1, see the policy above. */
  progress: number;
  complete: boolean;
  activeSec: number;
}

export function summarize(questions: readonly SheetQuestion[] | undefined): QuestionSummary {
  const qs = questions ?? [];
  const counts = Object.fromEntries(QUESTION_STATUSES.map((s) => [s, 0])) as Record<QuestionStatus, number>;
  let activeSec = 0;
  for (const q of qs) {
    counts[q.status] = (counts[q.status] ?? 0) + 1;
    activeSec += Math.max(0, q.activeSec || 0);
  }
  const finished = counts.solved + counts['solved-with-help'] + counts['needs-revision'];
  const skipped = counts.skipped;
  const unresolvedN = counts['not-started'] + counts.attempting + counts.stuck;
  const counted = qs.length - skipped;
  const progress = counted > 0 ? finished / counted : 0;
  return {
    total: qs.length,
    finished,
    skipped,
    unresolved: unresolvedN,
    counts,
    progress,
    complete: qs.length > 0 && unresolvedN === 0 && finished > 0,
    activeSec,
  };
}

/** Sheet progress 0..1 from question statuses. See the policy at the top of this file. */
export function sheetProgressFromQuestions(questions: readonly SheetQuestion[] | undefined): number {
  return summarize(questions).progress;
}

/** True when nothing is unresolved and at least one question was actually finished. */
export function isSheetComplete(questions: readonly SheetQuestion[] | undefined): boolean {
  return summarize(questions).complete;
}

/** Questions that still need work (not-started, attempting, stuck), in sheet order. */
export function unresolved(questions: readonly SheetQuestion[] | undefined): SheetQuestion[] {
  return (questions ?? []).filter((q) => isUnresolved(q.status));
}

/** Finished questions flagged for review. They count as finished but should be revisited. */
export function needsRevision(questions: readonly SheetQuestion[] | undefined): SheetQuestion[] {
  return (questions ?? []).filter((q) => q.status === 'needs-revision');
}

/**
 * The progress/done fields a sheet should have given its questions, or null when the questions do
 * not drive it (no questions, or the user set progress by hand with progressOverride).
 * When complete, progress is 1 so a finished sheet never shows e.g. 83% next to a done tick.
 */
export function questionProgressPatch(
  sheet: Pick<ProblemSheet, 'questions' | 'progressOverride' | 'done' | 'doneAt'>,
  nowISO: string = new Date().toISOString(),
): Pick<ProblemSheet, 'progress' | 'done' | 'doneAt'> | null {
  if (sheet.progressOverride || !sheet.questions || sheet.questions.length === 0) return null;
  const s = summarize(sheet.questions);
  const done = s.complete;
  return {
    progress: done ? 1 : Math.min(s.progress, 0.999),
    done,
    doneAt: done ? (sheet.done && sheet.doneAt ? sheet.doneAt : nowISO) : undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Building and editing the list                                       */
/* ------------------------------------------------------------------ */

export type IdGen = () => string;
const defaultId: IdGen = () => `q-${Math.random().toString(36).slice(2, 10)}`;

export function newQuestion(label: string, newId: IdGen = defaultId): SheetQuestion {
  return { id: newId(), label, status: 'not-started', activeSec: 0 };
}

/** "Questions 1..N". Count is clamped to 1..60. */
export function makeQuestions(count: number, newId: IdGen = defaultId): SheetQuestion[] {
  const n = Math.max(1, Math.min(60, Math.floor(Number.isFinite(count) ? count : 0)));
  return Array.from({ length: n }, (_, i) => newQuestion(String(i + 1), newId));
}

export type SubpartStyle = 'alpha' | 'roman';

const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];

/** Subpart suffixes: alpha -> a, b, c ...; roman -> i, ii, iii, iv ... (max 10 / 26). */
export function subpartSuffixes(style: SubpartStyle, count: number): string[] {
  const max = style === 'alpha' ? 26 : ROMAN.length;
  const n = Math.max(1, Math.min(max, Math.floor(count)));
  return Array.from({ length: n }, (_, i) => (style === 'alpha' ? String.fromCharCode(97 + i) : ROMAN[i]));
}

/** Label for a subpart of `parent`: '2' + 'a' -> '2a', roman parts get brackets: '2' + 'ii' -> '2(ii)'. */
export function subpartLabel(parentLabel: string, style: SubpartStyle, suffix: string): string {
  return style === 'roman' ? `${parentLabel}(${suffix})` : `${parentLabel}${suffix}`;
}

const untouched = (q: SheetQuestion) =>
  q.status === 'not-started' && !q.activeSec && !q.note && !q.savedHint && !q.difficulty && !q.confidence && !q.hints?.length;

/**
 * Add subparts after the question `parentId`. An untouched parent is replaced by its subparts (so
 * the parent is not counted as a separate question); a parent with status, time or notes is kept.
 * Subparts whose label already exists on the sheet are skipped.
 */
export function insertSubparts(
  questions: readonly SheetQuestion[],
  parentId: string,
  style: SubpartStyle,
  count: number,
  newId: IdGen = defaultId,
): SheetQuestion[] {
  const i = questions.findIndex((q) => q.id === parentId);
  if (i < 0) return [...questions];
  const parent = questions[i];
  const have = new Set(questions.map((q) => q.label));
  const added = subpartSuffixes(style, count)
    .map((suf) => subpartLabel(parent.label, style, suf))
    .filter((l) => !have.has(l))
    .map((l) => newQuestion(l, newId));
  if (added.length === 0) return [...questions];
  const keep = untouched(parent) ? [] : [parent];
  return [...questions.slice(0, i), ...keep, ...added, ...questions.slice(i + 1)];
}

/** Furthest from done first: a question made of two is only as far on as its weaker half. */
const MERGED_ORDER: QuestionStatus[] = ['stuck', 'attempting', 'not-started', 'skipped', 'needs-revision', 'solved-with-help', 'solved'];

function mergedStatus(a: QuestionStatus, b: QuestionStatus): QuestionStatus {
  if (a === b) return a;
  // Neither half has been worked on: left out and not started is still not started.
  if ([a, b].every((s) => s === 'not-started' || s === 'skipped')) return 'not-started';
  const worst = MERGED_ORDER.find((s) => s === a || s === b)!;
  // Half done and half not started (or left out) is work in progress.
  return worst === 'not-started' || worst === 'skipped' ? 'attempting' : worst;
}

const joinText = (a?: string, b?: string) => [a?.trim(), b?.trim()].filter(Boolean).join('\n\n') || undefined;

/**
 * Put two questions that sit next to each other back into one, at the first one's place and under its
 * label. Time, laps, notes, marks and hints of both are kept. Merging the last two parts of a question
 * gives the question its own number back.
 */
export function mergeQuestions(questions: readonly SheetQuestion[], keepId: string, otherId: string): SheetQuestion[] {
  const i = questions.findIndex((q) => q.id === keepId);
  const j = questions.findIndex((q) => q.id === otherId);
  if (i < 0 || j < 0 || i === j) return questions as SheetQuestion[];
  const [a, b] = i < j ? [questions[i], questions[j]] : [questions[j], questions[i]];
  const pick = <T,>(x: T | undefined, y: T | undefined, f: (x: T, y: T) => T): T | undefined => (x === undefined ? y : y === undefined ? x : f(x, y));
  const parent = a.parentLabel && a.parentLabel === b.parentLabel ? a.parentLabel : undefined;
  const whole = !!parent && !questions.some((q) => q.parentLabel === parent && q.id !== a.id && q.id !== b.id) && !questions.some((q) => q.label === parent);
  const status = mergedStatus(a.status, b.status);
  const merged: SheetQuestion = {
    ...b,
    ...a,
    label: whole ? parent : a.label,
    status,
    activeSec: (a.activeSec || 0) + (b.activeSec || 0),
    note: joinText(a.note, b.note),
    savedHint: joinText(a.savedHint, b.savedHint),
    difficulty: pick(a.difficulty, b.difficulty, (x, y) => (x > y ? x : y)),
    confidence: pick(a.confidence, b.confidence, (x, y) => (x < y ? x : y)),
    hints: pick(a.hints, b.hints, (x, y) => [...x, ...y].sort((p, q) => p.at.localeCompare(q.at))),
    laps: pick(a.laps, b.laps, (x, y) => [...x, ...y].sort((p, q) => p.endedAt.localeCompare(q.endedAt))),
    revisitAt: pick(a.revisitAt, b.revisitAt, (x, y) => (x < y ? x : y)),
    help: status !== 'solved-with-help' ? undefined : a.help === 'solution' || b.help === 'solution' ? 'solution' : (a.help ?? b.help),
    origin: 'manual',
  };
  if (whole) delete merged.parentLabel;
  for (const k of Object.keys(merged) as (keyof SheetQuestion)[]) if (merged[k] === undefined) delete merged[k];
  return questions.filter((q) => q.id !== b.id).map((q) => (q.id === a.id ? merged : q));
}

/** Move a question by `delta` positions (clamped). Returns the same array if nothing moves. */
export function moveQuestion(questions: readonly SheetQuestion[], id: string, delta: number): SheetQuestion[] {
  const i = questions.findIndex((q) => q.id === id);
  if (i < 0) return questions as SheetQuestion[];
  const j = Math.max(0, Math.min(questions.length - 1, i + delta));
  if (i === j) return questions as SheetQuestion[];
  const out = [...questions];
  const [q] = out.splice(i, 1);
  out.splice(j, 0, q);
  return out;
}

/**
 * Next question to work on after `fromId`: the next unresolved one (wrapping round to the start),
 * or undefined when nothing is unresolved.
 */
export function nextUnresolvedId(questions: readonly SheetQuestion[], fromId?: string): string | undefined {
  const n = questions.length;
  if (n === 0) return undefined;
  const start = Math.max(0, questions.findIndex((q) => q.id === fromId));
  for (let k = 1; k <= n; k++) {
    const q = questions[(start + k) % n];
    if (q.id !== fromId && isUnresolved(q.status)) return q.id;
  }
  return undefined;
}

/** Next/previous id by position, without wrapping. */
export function neighbourId(questions: readonly SheetQuestion[], fromId: string | undefined, delta: 1 | -1): string | undefined {
  if (questions.length === 0) return undefined;
  const i = questions.findIndex((q) => q.id === fromId);
  if (i < 0) return questions[0].id;
  return questions[Math.max(0, Math.min(questions.length - 1, i + delta))].id;
}

/* ------------------------------------------------------------------ */
/* Lap timer: outcomes, the order questions are worked through          */
/* ------------------------------------------------------------------ */

export type LapOutcome = QuestionLap['outcome'];

/** Status each lap button sets. Attempted is stored as 'stuck' and shown as "Attempted, not solved". */
export const OUTCOME_STATUS: Record<LapOutcome, QuestionStatus> = { solved: 'solved', attempted: 'stuck', skipped: 'skipped' };

/**
 * Not pressed yet: not-started or attempting. The lap timer moves through these in sheet order.
 * Attempted ('stuck') and skipped questions stay outstanding but are not offered again in the same
 * pass; they are listed for revisiting instead.
 */
export const isFresh = (s: QuestionStatus): boolean => s === 'not-started' || s === 'attempting';

/** The first fresh question in sheet order, or undefined when every question has been pressed. */
export function firstFreshId(questions: readonly SheetQuestion[] | undefined): string | undefined {
  return (questions ?? []).find((q) => isFresh(q.status))?.id;
}

/**
 * The fresh question to time after `fromId`: the next one in sheet order, wrapping round to the
 * start (a question left earlier by clicking another one is picked up again), or undefined when
 * none is left.
 */
export function nextFreshId(questions: readonly SheetQuestion[], fromId?: string): string | undefined {
  const n = questions.length;
  if (n === 0) return undefined;
  const start = questions.findIndex((q) => q.id === fromId);
  if (start < 0) return firstFreshId(questions);
  for (let k = 1; k < n; k++) {
    const q = questions[(start + k) % n];
    if (isFresh(q.status)) return q.id;
  }
  return undefined;
}

/** Seconds recorded on a question since its last lap: its running total minus the laps already closed. */
export function openLapSec(q: Pick<SheetQuestion, 'activeSec' | 'laps'>): number {
  const closed = (q.laps ?? []).reduce((a, l) => a + Math.max(0, l.sec || 0), 0);
  return Math.max(0, Math.floor((q.activeSec || 0) - closed));
}

export interface SheetRunSummary {
  solved: number;
  attempted: number;
  skipped: number;
  /** Not pressed yet (not-started / attempting). */
  fresh: number;
  totalSec: number;
  /** Attempted and skipped questions, in sheet order: the ones to come back to. */
  revisit: SheetQuestion[];
  /** Every question pressed at least once has been worked on (solved or attempted), none skipped or fresh. */
  allAttempted: boolean;
}

/** Counts for the end-of-sheet summary. solved includes solved-with-help and needs-revision. */
export function runSummary(questions: readonly SheetQuestion[] | undefined): SheetRunSummary {
  const qs = questions ?? [];
  let solved = 0;
  let attempted = 0;
  let skipped = 0;
  let fresh = 0;
  let totalSec = 0;
  for (const q of qs) {
    totalSec += Math.max(0, q.activeSec || 0);
    if (isFinished(q.status)) solved++;
    else if (q.status === 'stuck') attempted++;
    else if (q.status === 'skipped') skipped++;
    else fresh++;
  }
  return {
    solved,
    attempted,
    skipped,
    fresh,
    totalSec,
    revisit: qs.filter((q) => q.status === 'stuck' || q.status === 'skipped'),
    allAttempted: qs.length > 0 && fresh === 0 && skipped === 0,
  };
}

/* ------------------------------------------------------------------ */
/* Questions from automatic detection                                  */
/* ------------------------------------------------------------------ */

/**
 * The questions that get their own lap, in document order. With `subquestions`, a question that
 * has subquestions is replaced by them (so it is not counted twice); without, only top-level
 * questions are kept.
 */
export function lapUnits(detected: readonly DetectedQuestion[], subquestions: boolean): DetectedQuestion[] {
  if (!subquestions) return detected.filter((d) => !d.parentLabel);
  const parents = new Set(detected.map((d) => d.parentLabel).filter((x): x is string => !!x));
  return detected.filter((d) => !parents.has(d.label));
}

/** True once a question carries anything of the user's: a status, time, laps, notes or ratings. */
export function isTouched(q: SheetQuestion): boolean {
  return !untouched(q) || !!q.laps?.length;
}

/**
 * Detection may replace the list on its own only when nothing would be lost: every question is
 * untouched and none was added or edited by hand.
 */
export function canAutoDetect(questions: readonly SheetQuestion[] | undefined): boolean {
  return (questions ?? []).every((q) => q.origin !== 'manual' && !isTouched(q));
}

function fromDetected(d: DetectedQuestion, newId: IdGen): SheetQuestion {
  return {
    ...newQuestion(d.label, newId),
    origin: 'detected',
    page: d.page,
    ...(d.parentLabel ? { parentLabel: d.parentLabel } : {}),
  };
}

export interface DetectMerge {
  questions: SheetQuestion[];
  added: number;
  removed: number;
  kept: number;
}

/**
 * Merge a detection into the existing list. Questions with the same label are kept as they are
 * (a missing page or parent is filled in); manual and touched questions are always kept, near
 * their old position; untouched questions the detection no longer finds are dropped. A detected
 * unit that would double count a kept question (its parent or subquestion) is left out.
 */
export function mergeDetected(
  existing: readonly SheetQuestion[],
  detected: readonly DetectedQuestion[],
  subquestions: boolean,
  newId: IdGen = defaultId,
): DetectMerge {
  const units = lapUnits(detected, subquestions);
  const byLabel = new Map(existing.map((q) => [q.label, q]));
  const unitLabels = new Set(units.map((u) => u.label));
  const keepers = existing.filter((q) => !unitLabels.has(q.label) && (q.origin === 'manual' || isTouched(q)));
  const out: SheetQuestion[] = [];
  const placed = new Set<string>();
  let added = 0;
  for (const u of units) {
    const ex = byLabel.get(u.label);
    if (ex) {
      const fill = (ex.page === undefined && u.page !== undefined) || (!!u.parentLabel && !ex.parentLabel);
      out.push(fill ? { ...ex, page: ex.page ?? u.page, ...(u.parentLabel && !ex.parentLabel ? { parentLabel: u.parentLabel } : {}) } : ex);
      continue;
    }
    // A kept parent stands in for its detected subquestions (and a kept subquestion for its parent).
    const blocker = keepers.find((k) => (!!u.parentLabel && k.label === u.parentLabel) || k.parentLabel === u.label);
    if (blocker) {
      if (!placed.has(blocker.id)) {
        out.push(blocker);
        placed.add(blocker.id);
      }
      continue;
    }
    out.push(fromDetected(u, newId));
    added++;
  }
  // Put every other kept question back after the nearest earlier question that survived.
  for (const k of keepers) {
    if (placed.has(k.id)) continue;
    const i = existing.indexOf(k);
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const pos = out.findIndex((q) => q.id === existing[j].id);
      if (pos >= 0) {
        at = pos + 1;
        break;
      }
    }
    out.splice(at, 0, k);
  }
  const outIds = new Set(out.map((q) => q.id));
  return { questions: out, added, removed: existing.filter((q) => !outIds.has(q.id)).length, kept: keepers.length };
}
