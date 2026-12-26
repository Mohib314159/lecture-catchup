/**
 * Derived data for the Today view: rows (open + done today), day totals, the hero task,
 * tomorrow and the 7-day strip. Pure function so it is easy to test.
 */
import {
  addDays,
  capacityFor as coreCapacityFor,
  contentFraction,
  coverageText,
  coverageThresholdOf,
  computeVelocity,
  lectureDoneMin as timeOfLecture,
  sheetDoneMin as timeOfSheet,
  toISODate,
  type AppState,
  type ExtensionData,
  type ISODate,
  type Preferences,
  type Lecture,
  type Module,
  type Plan,
  type PlanDay,
  type PlanTask,
  type ProblemSheet,
  type TaskKind,
  lectureProgress,
} from '@core';
import { formatDate, formatMin } from '../../lib/format';
import type { LedgerEntry } from './ledger';

export interface Row {
  key: string;
  kind: TaskKind;
  refId: string;
  moduleId: string;
  module?: Module;
  color: string;
  moduleName: string;
  title: string;
  minutes: number;
  done: boolean;
  isPartial: boolean;
  fraction: number;
  part?: { k: number; n: number };
  late?: boolean;
  url?: string;
  /** Lectures: 0..1 of the content watched (extension data). */
  watchedFraction: number;
  /** Lectures: the fraction above comes from the student's own partial tick, not from watching. */
  markedByHand: boolean;
  /** Lectures: "Watched 97% · unticked by you", when watched enough but not ticked. */
  coverageNote?: string;
  lecture?: Lecture;
  sheet?: ProblemSheet;
  /** Set when the row comes from today's ledger. */
  entry?: LedgerEntry;
  origin: 'plan' | 'ledger' | 'external';
  task?: PlanTask;
}

export interface WeekBar {
  date: ISODate;
  minutes: number;
  capacityMin: number;
  isToday: boolean;
}

export type TodayStatus = 'skeleton' | 'no-modules' | 'caught-up' | 'ready';

export interface TodayModel {
  today: ISODate;
  status: TodayStatus;
  day?: PlanDay;
  rows: Row[];
  lectures: Row[];
  sheets: Row[];
  next?: Row;
  totals: {
    plannedMin: number;
    doneMin: number;
    lectureMin: number;
    lectureDoneMin: number;
    sheetMin: number;
    sheetDoneMin: number;
    capacityMin: number;
    loggedTodayMin: number;
    totalStudiedMin: number;
  };
  tomorrow?: PlanDay;
  week: WeekBar[];
}

const FALLBACK_COLOR = 'rgb(var(--c-ink-3))';

function localDateOf(iso?: string): ISODate | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : toISODate(d);
}

/** Study minutes on a date, as the planner sees them (override or weekly pattern, minus calendar busy time). */
export function capacityFor(state: AppState, date: ISODate): number {
  const { weekly, overrides, busy } = state.availability;
  // A minimum viable day's override is the real time left, busy time already counted.
  if (state.mvd?.date === date) return coreCapacityFor(date, weekly, overrides ?? {});
  return coreCapacityFor(date, weekly, overrides ?? {}, busy);
}

/** Progress behind the user for a lecture: the largest of measured coverage, manual ticks and the live extension record. */
export function watchedOf(l: Lecture, ext: ExtensionData | null, tracking?: Partial<Preferences['tracking']>): number {
  return Math.min(1, Math.max(0, lectureProgress(l), liveCoverage(l, ext, tracking)));
}

/** Content coverage (intro and outro left out) in the live extension record, 0 without one. */
function liveCoverage(l: Lecture, ext: ExtensionData | null, tracking?: Partial<Preferences['tracking']>): number {
  return contentFraction(l.echoLessonId ? ext?.watch?.[l.echoLessonId] : undefined, tracking, l.moduleId) ?? 0;
}

/** True when the student's partial tick, not measured watching, is the furthest point. */
export function markedByHand(l: Lecture, ext: ExtensionData | null, tracking?: Partial<Preferences['tracking']>): boolean {
  return (l.manualFraction ?? 0) > Math.max(l.watchedFraction ?? 0, liveCoverage(l, ext, tracking)) + 1e-6;
}

/** "42% watched" for measured coverage, "42% marked done" for the student's own tick. */
export function progressWords(row: Pick<Row, 'watchedFraction' | 'markedByHand'>): string {
  return `${Math.round(row.watchedFraction * 100)}% ${row.markedByHand ? 'marked done' : 'watched'}`;
}

/** Why a lecture watched past the auto-complete threshold is still unticked; undefined below it. */
export function coverageNote(l: Lecture, ext: ExtensionData | null, tracking?: Partial<Preferences['tracking']>): string | undefined {
  const c = coverageText(l, Math.max(l.watchedFraction ?? 0, liveCoverage(l, ext, tracking)), coverageThresholdOf(tracking));
  return c?.reached ? c.text : undefined;
}

export function buildTodayModel(
  state: AppState,
  plan: Plan,
  entries: LedgerEntry[],
  ext: ExtensionData | null,
  timerRef?: { kind: TaskKind; refId: string } | null,
): TodayModel {
  const today = plan.generatedFor;
  const modules = new Map(state.modules.map((m) => [m.id, m]));
  const lectures = new Map(state.lectures.map((l) => [l.id, l]));
  const sheets = new Map(state.sheets.map((s) => [s.id, s]));
  const day = plan.days.find((d) => d.date === today);

  const base = (kind: TaskKind, refId: string, moduleId: string) => {
    const module = modules.get(moduleId);
    const lecture = kind === 'lecture' ? lectures.get(refId) : undefined;
    const sheet = kind === 'sheet' ? sheets.get(refId) : undefined;
    return {
      kind,
      refId,
      moduleId,
      module,
      color: module?.color ?? FALLBACK_COLOR,
      moduleName: module?.name ?? 'Unknown module',
      lecture,
      sheet,
      watchedFraction: lecture ? watchedOf(lecture, ext, state.prefs?.tracking) : 0,
      markedByHand: lecture ? markedByHand(lecture, ext, state.prefs?.tracking) : false,
      coverageNote: lecture ? coverageNote(lecture, ext, state.prefs?.tracking) : undefined,
      url: lecture?.url ?? sheet?.url,
    };
  };
  const itemDone = (kind: TaskKind, refId: string) =>
    kind === 'lecture' ? !!lectures.get(refId)?.done : !!sheets.get(refId)?.done;

  /* part numbering: ledger partials done today come first, then planned blocks in date order */
  const ledgerParts = new Map<string, number>();
  const planParts = new Map<string, string[]>();
  for (const e of entries) {
    if (e.isPartial) ledgerParts.set(`${e.kind}:${e.refId}`, (ledgerParts.get(`${e.kind}:${e.refId}`) ?? 0) + 1);
  }
  for (const d of plan.days) {
    for (const t of d.tasks) {
      const k = `${t.kind}:${t.refId}`;
      if (!planParts.has(k)) planParts.set(k, []);
      planParts.get(k)!.push(t.id);
    }
  }
  const partsTotal = (k: string) => (ledgerParts.get(k) ?? 0) + (planParts.get(k)?.length ?? 0);

  const done: Row[] = [];
  const seenPartialIdx = new Map<string, number>();
  const finishedRefs = new Set<string>();

  for (const e of entries) {
    const k = `${e.kind}:${e.refId}`;
    // Ticked here, then unticked somewhere else (Backlog, the lecture): the item is open again, not done and open.
    if (e.completedItem && (e.kind === 'lecture' ? lectures : sheets).has(e.refId) && !itemDone(e.kind, e.refId)) continue;
    let part: Row['part'];
    if (e.isPartial) {
      const i = (seenPartialIdx.get(k) ?? 0) + 1;
      seenPartialIdx.set(k, i);
      part = { k: i, n: Math.max(i, partsTotal(k)) };
    }
    if (e.completedItem || !e.isPartial) finishedRefs.add(k);
    const b = base(e.kind, e.refId, e.moduleId);
    done.push({
      ...b,
      url: e.url ?? b.url,
      key: `ledger:${e.at}`,
      title: e.title,
      minutes: e.minutes,
      done: true,
      isPartial: e.isPartial,
      fraction: e.fraction,
      part,
      late: e.late,
      entry: e,
      origin: 'ledger',
    });
  }

  /* items finished today elsewhere (Backlog, extension auto-complete) */
  const plannedRefs = new Set(day?.tasks.map((t) => `${t.kind}:${t.refId}`) ?? []);
  const external: Row[] = [];
  const pace = computeVelocity(state);
  for (const l of state.lectures) {
    const k = `lecture:${l.id}`;
    if (!l.done || finishedRefs.has(k) || plannedRefs.has(k) || localDateOf(l.doneAt) !== today) continue;
    const m = modules.get(l.moduleId);
    const minutes = m && !m.archived ? timeOfLecture(l, m, pace[m.id]?.lecture) : null;
    // "Done through lecture 20" and imports say what was finished before, not today.
    if (minutes === null) continue;
    finishedRefs.add(k);
    external.push({
      ...base('lecture', l.id, l.moduleId),
      key: `ext:${k}`,
      title: l.title,
      minutes: Math.max(1, Math.round(minutes)),
      done: true,
      isPartial: false,
      fraction: 1,
      origin: 'external',
    });
  }
  for (const s of state.sheets) {
    const k = `sheet:${s.id}`;
    if (!s.done || finishedRefs.has(k) || plannedRefs.has(k) || localDateOf(s.doneAt) !== today) continue;
    if (modules.get(s.moduleId)?.archived) continue;
    finishedRefs.add(k);
    external.push({
      ...base('sheet', s.id, s.moduleId),
      key: `ext:${k}`,
      title: s.title,
      minutes: Math.max(1, Math.round(timeOfSheet(s, pace[s.moduleId]?.sheet))),
      done: true,
      isPartial: false,
      fraction: 1,
      origin: 'external',
    });
  }

  /* today's planned blocks */
  const open: Row[] = [];
  for (const t of day?.tasks ?? []) {
    const k = `${t.kind}:${t.refId}`;
    const isDone = itemDone(t.kind, t.refId);
    if (isDone && finishedRefs.has(k)) continue; // already shown from the ledger
    const ids = planParts.get(k) ?? [t.id];
    const n = partsTotal(k);
    const kIdx = (ledgerParts.get(k) ?? 0) + ids.indexOf(t.id) + 1;
    const showPart = t.isPartial || n > 1;
    const b = base(t.kind, t.refId, t.moduleId);
    open.push({
      ...b,
      url: t.url ?? b.url,
      key: `plan:${t.id}`,
      title: t.title,
      minutes: t.minutes,
      done: isDone,
      isPartial: t.isPartial,
      fraction: t.fraction,
      part: showPart ? { k: kIdx, n: Math.max(kIdx, n) } : undefined,
      late: t.late,
      origin: 'plan',
      task: t,
    });
  }

  const doneRows = [...done, ...external, ...open.filter((r) => r.done)];
  const openRows = open.filter((r) => !r.done);
  const rows = [...doneRows, ...openRows];
  const lectureRows = rows.filter((r) => r.kind === 'lecture');
  const sheetRows = rows.filter((r) => r.kind === 'sheet');

  const sum = (rs: Row[]) => rs.reduce((a, r) => a + r.minutes, 0);
  const lectureMin = sum(lectureRows);
  const sheetMin = sum(sheetRows);
  const lectureDoneMin = sum(lectureRows.filter((r) => r.done));
  const sheetDoneMin = sum(sheetRows.filter((r) => r.done));

  const next =
    (timerRef && openRows.find((r) => r.kind === timerRef.kind && r.refId === timerRef.refId)) || openRows[0];

  const loggedTodayMin = state.sessions.filter((s) => s.date === today).reduce((a, s) => a + s.minutes, 0);
  const totalStudiedMin = state.sessions.reduce((a, s) => a + s.minutes, 0);

  const activeModules = new Set(state.modules.filter((m) => !m.archived).map((m) => m.id));
  const items = [
    ...state.lectures.filter((l) => activeModules.has(l.moduleId)),
    ...state.sheets.filter((s) => activeModules.has(s.moduleId)),
  ];
  const anyLeft = items.some((x) => !x.done);

  let status: TodayStatus = 'ready';
  if (activeModules.size === 0 || items.length === 0) status = 'no-modules';
  else if (!anyLeft) status = 'caught-up';
  else if (plan.days.length === 0) status = 'skeleton';

  const capacityMin = day?.capacityMin ?? capacityFor(state, today);
  const plannedMin = lectureMin + sheetMin;

  const tomorrow = plan.days.find((d) => d.date > today && d.tasks.length > 0);

  const week: WeekBar[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i);
    const d = plan.days.find((x) => x.date === date);
    const isToday = i === 0;
    return {
      date,
      minutes: isToday ? plannedMin : d ? d.lectureMin + d.sheetMin : 0,
      capacityMin: d?.capacityMin ?? capacityFor(state, date),
      isToday,
    };
  });

  return {
    today,
    status,
    day,
    rows,
    lectures: lectureRows,
    sheets: sheetRows,
    next,
    totals: {
      plannedMin,
      doneMin: lectureDoneMin + sheetDoneMin,
      lectureMin,
      lectureDoneMin,
      sheetMin,
      sheetDoneMin,
      capacityMin,
      loggedTodayMin,
      totalStudiedMin,
    },
    tomorrow,
    week,
  };
}

export interface DayDone {
  doneMin: number;
  count: number;
  tomorrow?: PlanDay;
  /** Why an empty day is empty: a day off, a day the plan does not need, or no study time set at all. */
  empty?: 'off' | 'free' | 'no-hours';
}

/** What a day with nothing left on it says, in every look. */
export function dayDoneWords(o: DayDone): string {
  const first = o.tomorrow?.tasks[0];
  const next = first ? `${formatDate(o.tomorrow!.date, 'weekday')} starts with ${first.title}.` : '';
  if (o.count > 0) return [`${o.count} ${o.count === 1 ? 'task' : 'tasks'}, ${formatMin(o.doneMin)} of planned work.`, next].filter(Boolean).join(' ');
  if (o.empty === 'no-hours') return 'No study time is set, so nothing can be planned.';
  return [o.empty === 'free' ? '' : 'This is a day off in your availability.', next].filter(Boolean).join(' ');
}
