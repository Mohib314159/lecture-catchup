/**
 * Daily achievement summary: what actually happened on a day, in real numbers only.
 * Shown at the end of the day or on the first open of the next day. OWNER: planner agent.
 *
 * Lecture completion is split by provenance: finished by watching (coverage) versus marked
 * complete (final-minutes rule, player button, dashboard). Bulk "completed through N" and imports
 * are housekeeping, not study, and are counted separately. Nothing is inferred or rounded up.
 */
import type { AppState, EchoWatchRecord, ISODate, ModuleId, Plan, TaskKind } from './types';
import { buildPlan } from './scheduler';
import { addDays, toISODate } from './dates';
import { lectureBaseMin } from './velocity';
import { shortMinutes } from './risk';

export interface SummaryItem {
  id: string;
  title: string;
  moduleId: ModuleId;
}

export interface DailySummary {
  date: ISODate;
  lectures: {
    /** Completed because unique coverage crossed the threshold. */
    watched: SummaryItem[];
    /** Marked complete (final-minutes rule, player button or dashboard). */
    marked: SummaryItem[];
    /** Bulk "completed through N" / imports on that day (housekeeping, not study). */
    bulk: number;
  };
  sheetsDone: SummaryItem[];
  questions: { solved: number; withHelp: number; attempted: number };
  captures: { notes: number; bookmarks: number; confusions: number };
  /** Logged study minutes (timer, extension, workspace, manual). */
  studyMin: number;
  studyByKind: Record<TaskKind, number>;
  /** Echo360 active watching minutes that day, when watch records are given. */
  videoMin: number | null;
  /** What the plan had for the day, when known. */
  plannedMin: number | null;
  /** Planner estimate of the work completed that day (lectures at your speed + sheets). */
  completedEstimateMin: number;
  remainingMin: number;
  finishDate: ISODate | null;
  targetDate: ISODate;
  feasible: boolean;
  shortfallMin: number;
  /** The first task of the next study day. */
  next?: { kind: TaskKind; refId: string; moduleId: ModuleId; title: string; minutes: number; date: ISODate };
  /** One truthful line built from the numbers above. */
  headline: string;
  /** True when nothing was recorded that day. */
  empty: boolean;
}

const localDate = (iso?: string): ISODate | undefined => {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : toISODate(d);
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function joinList(xs: string[]): string {
  if (xs.length <= 1) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/** Anything recorded on `date`: study time, completions, solved questions or captures. */
export function hasActivity(state: AppState, date: ISODate): boolean {
  if (state.sessions.some((s) => s.date === date && s.minutes > 0)) return true;
  if (state.lectures.some((l) => l.done && localDate(l.doneAt) === date && l.completion?.source !== 'bulk' && l.completion?.source !== 'import')) return true;
  if (state.sheets.some((s) => (s.done && localDate(s.doneAt) === date) || s.questions?.some((q) => q.status !== 'not-started' && localDate(q.updatedAt) === date))) return true;
  if ((state.notes ?? []).some((n) => localDate(n.createdAt) === date)) return true;
  if ((state.bookmarks ?? []).some((b) => localDate(b.createdAt) === date)) return true;
  if ((state.confusions ?? []).some((c) => localDate(c.createdAt) === date)) return true;
  return false;
}

/**
 * Which day's summary to show now, if any: today's once it is evening (or today's list is done),
 * otherwise yesterday's on the first open of the next day. Never one already shown or dismissed.
 */
export function summaryDue(state: AppState, now: Date, opts: { dayDone?: boolean; eveningHour?: number } = {}): ISODate | null {
  const today = toISODate(now);
  const yesterday = addDays(today, -1);
  const shown = state.summary?.lastShownFor;
  const last = shown && shown <= today ? shown : undefined; // a day that has not come yet: the clock was wrong
  const evening = now.getHours() >= (opts.eveningHour ?? 20);
  if (last !== today && (evening || opts.dayDone) && hasActivity(state, today)) return today;
  if ((!last || last < yesterday) && hasActivity(state, yesterday)) return yesterday;
  return null;
}

export function dailySummary(
  state: AppState,
  date: ISODate,
  opts: { watch?: Record<string, EchoWatchRecord>; plannedMin?: number; plan?: Plan } = {},
): DailySummary {
  const modules = new Map(state.modules.map((m) => [m.id, m]));
  const item = (x: { id: string; title: string; moduleId: string }): SummaryItem => ({ id: x.id, title: x.title, moduleId: x.moduleId });

  const watched: SummaryItem[] = [];
  const marked: SummaryItem[] = [];
  let bulk = 0;
  let completedEstimateMin = 0;
  for (const l of state.lectures) {
    if (!l.done || localDate(l.doneAt) !== date) continue;
    const src = l.completion?.source ?? 'app';
    if (src === 'bulk' || src === 'import') {
      bulk++;
      continue;
    }
    (src === 'coverage' ? watched : marked).push(item(l));
    const m = modules.get(l.moduleId);
    if (m && l.durationMin > 0) completedEstimateMin += lectureBaseMin(l, m);
  }
  const sheetsDone: SummaryItem[] = [];
  for (const s of state.sheets) {
    if (!s.done || localDate(s.doneAt) !== date) continue;
    sheetsDone.push(item(s));
    if (s.estMin > 0) completedEstimateMin += s.estMin;
  }

  const questions = { solved: 0, withHelp: 0, attempted: 0 };
  for (const s of state.sheets) {
    for (const q of s.questions ?? []) {
      if (localDate(q.updatedAt) !== date || q.status === 'not-started') continue;
      questions.attempted++;
      if (q.status === 'solved') questions.solved++;
      else if (q.status === 'solved-with-help') questions.withHelp++;
    }
  }

  const captures = {
    notes: (state.notes ?? []).filter((n) => localDate(n.createdAt) === date).length,
    bookmarks: (state.bookmarks ?? []).filter((b) => localDate(b.createdAt) === date).length,
    confusions: (state.confusions ?? []).filter((c) => localDate(c.createdAt) === date).length,
  };

  const studyByKind: Record<TaskKind, number> = { lecture: 0, sheet: 0 };
  for (const s of state.sessions) if (s.date === date && s.minutes > 0) studyByKind[s.kind] += s.minutes;
  const studyMin = studyByKind.lecture + studyByKind.sheet;

  let videoMin: number | null = null;
  if (opts.watch) {
    let sec = 0;
    for (const r of Object.values(opts.watch)) sec += r?.activeByDate?.[date] ?? 0;
    videoMin = Math.round(sec / 60);
  }

  // What is left from the next day on (anything unfinished today rolls forward).
  const plan = opts.plan ?? buildPlan(state, addDays(date, 1));
  let next: DailySummary['next'];
  for (const d of plan.days) {
    const t = d.tasks.find((x) =>
      x.kind === 'lecture' ? !state.lectures.find((l) => l.id === x.refId)?.done : !state.sheets.find((s) => s.id === x.refId)?.done,
    );
    if (t) {
      next = { kind: t.kind, refId: t.refId, moduleId: t.moduleId, title: t.title, minutes: t.minutes, date: d.date };
      break;
    }
  }

  const lecturesDone = watched.length + marked.length;
  const parts: string[] = [];
  if (lecturesDone) parts.push(plural(lecturesDone, 'lecture'));
  if (sheetsDone.length) parts.push(plural(sheetsDone.length, 'sheet'));
  if (questions.solved) parts.push(`${plural(questions.solved, 'question')} solved on your own`);
  const empty = !hasActivity(state, date) && !lecturesDone && !sheetsDone.length;
  let headline: string;
  if (parts.length) {
    const lead = studyMin >= 300 || lecturesDone >= 4 || questions.solved >= 10 ? 'Big day: ' : 'Good work: ';
    headline = `${lead}${joinList(parts)}${parts.length === 1 && !questions.solved ? ' done' : ''}.`;
  } else if (studyMin > 0) {
    headline = `${shortMinutes(studyMin)} of study logged. Progress counts even before things are ticked off.`;
  } else if (captures.notes + captures.bookmarks + captures.confusions > 0) {
    headline = 'Notes saved. Nothing ticked off yet.';
  } else {
    headline = 'A rest day. Nothing was logged.';
  }

  return {
    date,
    lectures: { watched, marked, bulk },
    sheetsDone,
    questions,
    captures,
    studyMin,
    studyByKind,
    videoMin,
    plannedMin: typeof opts.plannedMin === 'number' && Number.isFinite(opts.plannedMin) ? Math.round(opts.plannedMin) : null,
    completedEstimateMin: Math.round(completedEstimateMin),
    remainingMin: plan.totals.remainingMin,
    finishDate: plan.finishDate,
    targetDate: plan.targetDate,
    feasible: plan.feasible,
    shortfallMin: plan.shortfallMin,
    next,
    headline,
    empty,
  };
}
