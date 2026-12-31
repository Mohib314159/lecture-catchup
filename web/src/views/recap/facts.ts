/**
 * A week, month or term, added up from what the app wrote down as it happened. The rules are the daily summary's: a
 * lecture counts on the day it was really finished, so ticking a pile in bulk or importing old ones is not study.
 * Nothing is filled in. What was not recorded has no number here, and its page is left out.
 */
import {
  addDays,
  diffDays,
  toISODate,
  weekday,
  type AppState,
  type EchoWatchRecord,
  type ISODate,
  type NoteTarget,
} from '@core';
import { savedMinutes } from '@core/saved';

export type Unit = 'week' | 'month' | 'term';
export interface Period {
  unit: Unit;
  from: ISODate;
  /** Last day, which can be ahead of today while the period is still going. */
  to: ISODate;
}

/** Something finished on that day. */
export interface Block {
  kind: 'lecture' | 'sheet';
  id: string;
  title: string;
  module: string;
  moduleId: string;
  color: string;
}

/** A day of a week, or a week of a month or term. */
export interface Bar {
  date: ISODate;
  /** The same day, or the last one of that week. */
  to: ISODate;
  /** Studied, by the timer and the player. */
  min: number;
  blocks: Block[];
}

export interface Recap {
  period: Period;
  lectures: number;
  /** Length of those recordings at normal speed. */
  recordingMin: number;
  /** Null without the extension's records, or when nothing was played faster. */
  savedMin: number | null;
  studyMin: number;
  days: number;
  bars: Bar[];
  sheets: number;
  questions: { tried: number; alone: number; helped: number };
  modules: { id: string; name: string; code?: string; lectures: number; sheets: number; done: number; total: number }[];
  /** The lecture or sheet marked as confusing most often, and what became of the marks. */
  confusing: { title: string; module: string; marks: number } | null;
  marks: { made: number; cleared: number };
  longest: { label: string; sheet: string; min: number } | null;
  /** Lectures waiting the evening before it began and now, when every date needed to say so is known. */
  backlog: { before: number; after: number } | null;
  empty: boolean;
}

export const dayOf = (at?: string): ISODate | null => {
  const d = at ? new Date(at) : null;
  return d && !Number.isNaN(d.getTime()) ? toISODate(d) : null;
};
const mondayOf = (d: ISODate): ISODate => addDays(d, -((weekday(d) + 6) % 7));

/** Recordings two weeks apart belong to different terms: a reading week is shorter, a holiday is longer. */
const HOLIDAY = 14;

/**
 * The teaching blocks, newest first, from the days recordings came out. The app knows no university's term dates.
 * A block lasts until the next one starts, so catching up in the holiday counts towards the term it is for.
 */
export function termsOf(state: AppState, today: ISODate): Period[] {
  const out = [...new Set(state.lectures.flatMap((l) => (l.sample ? [] : (dayOf(l.recordedAt) ?? []))))].filter((d) => d <= today).sort();
  const starts = out.filter((d, i) => !i || diffDays(out[i - 1], d) > HOLIDAY).map(mondayOf);
  return starts.map((from, i) => ({ unit: 'term' as const, from, to: starts[i + 1] ? addDays(starts[i + 1], -1) : today })).reverse();
}

/** `back` periods before the one that has today in it. Null when there is no such term. */
export function periodOf(state: AppState, unit: Unit, today: ISODate, back = 0): Period | null {
  if (unit === 'term') return termsOf(state, today)[back] ?? null;
  if (unit === 'week') {
    const from = addDays(mondayOf(today), -7 * back);
    return { unit, from, to: addDays(from, 6) };
  }
  const [y, m] = today.split('-').map(Number);
  const first = (k: number) => toISODate(new Date(y, m - 1 - back + k, 1));
  return { unit, from: first(0), to: addDays(first(1), -1) };
}

const targetOf = (state: AppState, kind: NoteTarget['kind'], id: string) => (kind === 'lecture' ? state.lectures : state.sheets).find((x) => x.id === id);

export function recapOf(state: AppState, period: Period, today: ISODate, watch?: Record<string, EchoWatchRecord>): Recap {
  const { from } = period;
  const to = period.to < today ? period.to : today;
  const inside = (d: ISODate | null): d is ISODate => !!d && d >= from && d <= to;
  const names = new Map(state.modules.map((m) => [m.id, m]));

  const real = (l: AppState['lectures'][number]) => l.done && !l.sample && l.completion?.source !== 'bulk' && l.completion?.source !== 'import';
  const lectures = state.lectures.filter((l) => real(l) && inside(dayOf(l.doneAt)));
  const sheets = state.sheets.filter((s) => s.done && !s.sample && inside(dayOf(s.doneAt)));

  const byDay = new Map<ISODate, number>();
  for (const s of state.sessions) if (!s.sample && s.minutes > 0 && inside(s.date)) byDay.set(s.date, (byDay.get(s.date) ?? 0) + s.minutes);
  const blocks = new Map<ISODate, (Block & { at: string })[]>();
  const put = (kind: Block['kind'], x: AppState['lectures'][number] | AppState['sheets'][number]) => {
    const m = names.get(x.moduleId);
    const day = dayOf(x.doneAt)!;
    blocks.set(day, [...(blocks.get(day) ?? []), { kind, id: x.id, title: x.title, module: m?.name ?? '', moduleId: x.moduleId, color: m?.color ?? '', at: x.doneAt! }]);
  };
  for (const l of lectures) put('lecture', l);
  for (const s of sheets) put('sheet', s);
  for (const list of blocks.values()) list.sort((a, b) => a.at.localeCompare(b.at));

  const bars: Bar[] = [];
  const end = period.unit === 'term' ? to : period.to;
  for (let d = from; d <= end; ) {
    const sunday = period.unit === 'week' ? d : addDays(mondayOf(d), 6);
    const bar: Bar = { date: d, to: sunday < end ? sunday : end, min: 0, blocks: [] };
    for (; d <= bar.to; d = addDays(d, 1)) {
      bar.min += byDay.get(d) ?? 0;
      bar.blocks.push(...(blocks.get(d) ?? []).map(({ at: _, ...b }) => b));
    }
    bars.push(bar);
  }
  const studyMin = bars.reduce((n, b) => n + b.min, 0);

  const questions = { tried: 0, alone: 0, helped: 0 };
  let longest: Recap['longest'] = null;
  for (const s of state.sheets) {
    if (s.sample) continue;
    for (const q of s.questions ?? []) {
      if (q.status === 'not-started' || !inside(dayOf(q.updatedAt))) continue;
      questions.tried++;
      if (q.status === 'solved') questions.alone++;
      else if (q.status === 'solved-with-help') questions.helped++;
      const min = (q.activeSec ?? 0) / 60;
      if (min >= 10 && (!longest || min > longest.min)) longest = { label: q.label, sheet: s.title, min };
    }
  }

  const count = new Map<string, number>();
  const marks = { made: 0, cleared: 0 };
  for (const c of state.confusions ?? []) {
    if (!inside(dayOf(c.createdAt))) continue;
    marks.made++;
    if (c.resolved) marks.cleared++;
    if (c.target.kind === 'general') continue;
    const key = `${c.target.kind}:${c.target.id}`;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  let confusing: Recap['confusing'] = null;
  for (const [key, n] of count) {
    if (confusing && n <= confusing.marks) continue;
    const at = key.indexOf(':');
    const x = targetOf(state, key.slice(0, at) as NoteTarget['kind'], key.slice(at + 1));
    if (x) confusing = { title: x.title, module: names.get(x.moduleId)?.name ?? '', marks: n };
  }

  const modules = state.modules
    .map((m) => {
      const all = state.lectures.filter((l) => l.moduleId === m.id && !l.sample);
      return {
        id: m.id,
        name: m.name,
        ...(m.code ? { code: m.code } : {}),
        lectures: lectures.filter((l) => l.moduleId === m.id).length,
        sheets: sheets.filter((s) => s.moduleId === m.id).length,
        done: all.filter((l) => l.done).length,
        total: all.length,
      };
    })
    .filter((m) => m.lectures + m.sheets > 0)
    .sort((a, b) => b.lectures - a.lectures || b.sheets - a.sheets);

  const saved = savedMinutes(watch, from, to);
  const recap = {
    period,
    lectures: lectures.length,
    recordingMin: lectures.reduce((n, l) => n + (l.durationMin > 0 ? l.durationMin : 0), 0),
    savedMin: saved && saved >= 1 ? saved : null,
    studyMin,
    days: byDay.size,
    bars,
    sheets: sheets.length,
    questions,
    modules,
    confusing,
    marks,
    longest,
    backlog: backlogOf(state, from, to),
  };
  return { ...recap, empty: !recap.lectures && !recap.sheets && !recap.studyMin && !recap.questions.tried && !recap.marks.made };
}

/** How the pile changed. One lecture without the dates it needs, or an app that was not there yet, and it is not said. */
function backlogOf(state: AppState, from: ISODate, to: ISODate): Recap['backlog'] {
  const active = new Set(state.modules.filter((m) => !m.archived).map((m) => m.id));
  const all: { out: ISODate; done: ISODate | null }[] = [];
  for (const l of state.lectures) {
    if (!active.has(l.moduleId) || l.sample) continue;
    if (l.done && (l.completion?.source === 'bulk' || l.completion?.source === 'import')) continue;
    const out = dayOf(l.recordedAt);
    const done = l.done ? dayOf(l.doneAt) : null;
    if (!out || (l.done && !done)) return null;
    all.push({ out, done });
  }
  const start = addDays(from, -1);
  if (!all.some((l) => l.done && l.done <= from)) return null;
  const left = (day: ISODate) => all.filter((l) => l.out <= day && (!l.done || l.done > day)).length;
  return { before: left(start), after: left(to) };
}
