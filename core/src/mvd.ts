/**
 * Minimum viable day: "I only have N minutes today". Picks the highest-value realistic subset
 * of real tasks and shows what rolls forward and what that does to the finish date, the target
 * and deadlines. OWNER: planner agent.
 *
 * Value order (dependencies always come first):
 *  1. work for overdue / at-risk / impossible deadlines, earliest first, then tight ones:
 *     their unfinished prerequisite lectures, then the sheet itself;
 *  2. items already in progress (partly watched / partly done) on today's plan;
 *  3. the rest of today's plan, higher-priority modules first, then plan order.
 * The scheduler packs that list into today's minutes (AppState.mvd.taskIds are pinned to day 0):
 * a task that does not fit whole gets the rest of the time if that is a worthwhile block, and
 * then packing stops, so small easy tasks are never picked over the important ones.
 */
import type { AppState, ISODate, ModuleId, MoodleEvent, Plan, PlanTask, TaskKind } from './types';
import { buildPlan, partsDoneMin } from './scheduler';
import { deadlineRisks, shortDay, shortMinutes, type DeadlineRisk } from './risk';
import { diffDays, toISODate } from './dates';
import { computeVelocity, lectureProgress, lectureRemainingMin, sheetRemainingMin } from './velocity';

export type MvdReason = 'deadline' | 'in-progress' | 'priority' | 'plan';

export interface MvdPick {
  id: string;
  kind: TaskKind;
  refId: string;
  moduleId: ModuleId;
  title: string;
  minutes: number;
  isPartial: boolean;
  reason: MvdReason;
  /** For deadline work: the deadline it serves. */
  dueDate?: ISODate;
  deadlineTitle?: string;
}

export interface MvdRoll {
  kind: TaskKind;
  refId: string;
  moduleId: ModuleId;
  title: string;
  minutes: number;
}

export interface MvdOutcome {
  finishDate: ISODate | null;
  feasible: boolean;
  shortfallMin: number;
}

export interface MvdDeadline {
  id: string;
  title: string;
  moduleId?: ModuleId;
  dueDate: ISODate;
  before: DeadlineRisk['level'];
  after: DeadlineRisk['level'];
  note: string;
}

export interface MvdResult {
  date: ISODate;
  /** Minutes the user has left today. */
  minutes: number;
  /** Value for today's availability override: minutes left + work already done today. */
  overrideMin: number;
  doneTodayMin: number;
  picks: MvdPick[];
  /** Ordered ids for AppState.mvd.taskIds. */
  taskIds: string[];
  pickedMin: number;
  rollForward: MvdRoll[];
  rollForwardMin: number;
  targetDate: ISODate;
  before: MvdOutcome;
  after: MvdOutcome;
  /** Days the finish date moves (positive = later), or null if either plan does not finish. */
  finishShiftDays: number | null;
  /** Extra minutes per day that would win the target back (0 if it still fits). */
  extraMinPerDayAfter: number;
  /** Deadlines that are not comfortable after the change. */
  deadlines: MvdDeadline[];
  /** Plain-English effects, most important first. */
  notes: string[];
}

const EPS = 0.5;
const URGENT: DeadlineRisk['level'][] = ['overdue', 'impossible', 'at-risk'];

/** The state as it was before a minimum viable day was applied today (its pin and override removed). */
export function baseStateForMvd(state: AppState, today: ISODate): AppState {
  if (state.mvd?.date !== today) return state;
  const overrides = { ...state.availability.overrides };
  delete overrides[today];
  const { mvd: _mvd, ...rest } = state;
  return { ...rest, availability: { ...state.availability, overrides } };
}

function outcome(p: Plan): MvdOutcome {
  return { finishDate: p.finishDate, feasible: p.feasible, shortfallMin: p.shortfallMin };
}

export function minimumViableDay(
  state: AppState,
  today: ISODate,
  minutes: number,
  opts: { events?: MoodleEvent[]; activeRef?: { kind: TaskKind; refId: string } } = {},
): MvdResult {
  const left = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0));
  const base = baseStateForMvd(state, today);
  const plan0 = buildPlan(base, today);
  const risks0 = deadlineRisks(base, today, opts.events, { plan: plan0, simulate: false });
  const velocity = computeVelocity(base);
  const modules = new Map(base.modules.filter((m) => !m.archived).map((m) => [m.id, m]));
  const lectureById = new Map(base.lectures.map((l) => [l.id, l]));
  const sheetById = new Map(base.sheets.map((s) => [s.id, s]));

  const hasWork = (kind: TaskKind, refId: string): boolean => {
    if (kind === 'lecture') {
      const l = lectureById.get(refId);
      const m = l && modules.get(l.moduleId);
      if (!l || !m || l.done || !(l.durationMin > 0)) return false;
      return lectureRemainingMin(l, m, velocity[m.id]?.lecture ?? 1) > EPS;
    }
    const s = sheetById.get(refId);
    if (!s || !modules.has(s.moduleId) || s.done || !(s.estMin > 0)) return false;
    return sheetRemainingMin(s, velocity[s.moduleId]?.sheet ?? 1) > EPS;
  };

  /* ---------------- candidates in value order ---------------- */

  interface Cand {
    kind: TaskKind;
    refId: string;
    reason: MvdReason;
    dueDate?: ISODate;
    deadlineTitle?: string;
  }
  const cands: Cand[] = [];
  const inList = new Set<string>();
  const key = (kind: TaskKind, refId: string) => `${kind}:${refId}`;

  const lecturesBefore = (moduleId: string, maxIndex: number, inclusive: boolean) =>
    base.lectures
      .filter((l) => l.moduleId === moduleId && (inclusive ? l.index <= maxIndex : l.index < maxIndex))
      .sort((a, b) => a.index - b.index);

  const push = (c: Cand) => {
    const k = key(c.kind, c.refId);
    if (inList.has(k) || !hasWork(c.kind, c.refId)) return;
    // Dependencies first: earlier lectures of the module; for a sheet, every lecture up to its prerequisite.
    if (c.kind === 'lecture') {
      const l = lectureById.get(c.refId)!;
      for (const p of lecturesBefore(l.moduleId, l.index, false)) push({ ...c, kind: 'lecture', refId: p.id });
    } else {
      const s = sheetById.get(c.refId)!;
      const last = base.lectures.filter((l) => l.moduleId === s.moduleId).reduce((mx, l) => Math.max(mx, l.index), 0);
      const after = Math.min(Number.isFinite(s.afterLecture) ? (s.afterLecture as number) : 0, last);
      if (after > 0) for (const p of lecturesBefore(s.moduleId, after, true)) push({ ...c, kind: 'lecture', refId: p.id });
    }
    if (inList.has(k)) return;
    inList.add(k);
    cands.push(c);
  };

  // 1. Deadline work: urgent ones earliest first, then tight ones.
  const byDue = (a: DeadlineRisk, b: DeadlineRisk) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id);
  const urgent = risks0.filter((r) => URGENT.includes(r.level)).sort(byDue);
  const tight = risks0.filter((r) => r.level === 'tight').sort(byDue);
  for (const r of [...urgent, ...tight]) {
    const extra = { reason: 'deadline' as const, dueDate: r.dueDate, deadlineTitle: r.title };
    if (r.sheetId) push({ kind: 'sheet', refId: r.sheetId, ...extra });
    else if (r.moduleId) {
      // Event deadline: its estimated prerequisite lectures (recorded before the date).
      const due = r.dueDate;
      for (const l of base.lectures
        .filter((x) => x.moduleId === r.moduleId && !x.done && x.recordedAt && toISODate(new Date(x.recordedAt)) < due)
        .sort((a, b) => a.index - b.index)) {
        push({ kind: 'lecture', refId: l.id, ...extra });
      }
    }
  }

  // 2. In progress, from today's plan (and the task the timer is on).
  const day0 = plan0.days[0]?.date === today ? plan0.days[0] : undefined;
  const open = (day0?.tasks ?? []).filter((t) => hasWork(t.kind, t.refId));
  const progressed = (t: { kind: TaskKind; refId: string }) => {
    if (opts.activeRef && opts.activeRef.kind === t.kind && opts.activeRef.refId === t.refId) return true;
    if (t.kind === 'lecture') {
      const w = (() => { const l = lectureById.get(t.refId); return l ? lectureProgress(l) : 0; })();
      return w > 0.02 && w < 0.98;
    }
    const s = sheetById.get(t.refId);
    return !!s && ((s.progress > 0.02 && s.progress < 0.98) || !!s.questions?.some((q) => q.status !== 'not-started'));
  };
  if (opts.activeRef && hasWork(opts.activeRef.kind, opts.activeRef.refId)) push({ ...opts.activeRef, reason: 'in-progress' });
  for (const t of open) if (progressed(t)) push({ kind: t.kind, refId: t.refId, reason: 'in-progress' });

  // 3. The rest of today's plan: higher priority first, then plan order.
  const prio = (t: PlanTask) => modules.get(t.moduleId)?.priority ?? 2;
  const rest = open.map((t, i) => ({ t, i })).sort((a, b) => prio(b.t) - prio(a.t) || a.i - b.i);
  for (const { t } of rest) push({ kind: t.kind, refId: t.refId, reason: prio(t) === 3 ? 'priority' : 'plan' });

  /* ---------------- pack with the scheduler ---------------- */

  const partsMin = partsDoneMin(base, today);
  const doneTodayMin = (day0?.tasks ?? [])
    .filter((t) => (t.kind === 'lecture' ? lectureById.get(t.refId)?.done : sheetById.get(t.refId)?.done))
    .reduce((a, t) => a + t.minutes, partsMin.lecture + partsMin.sheet);
  const overrideMin = left + doneTodayMin;
  const pinIds = cands.map((c) => `${c.kind}:${c.refId}:${today}`);
  const preview: AppState = {
    ...base,
    availability: { ...base.availability, overrides: { ...base.availability.overrides, [today]: overrideMin } },
    mvd: { date: today, minutes: left, taskIds: pinIds },
  };
  const plan1 = buildPlan(preview, today);
  const day1 = plan1.days[0]?.date === today ? plan1.days[0] : undefined;
  const candIdx = new Map(cands.map((c, i) => [key(c.kind, c.refId), i]));
  const placed = (day1?.tasks ?? [])
    .filter((t) => !(t.kind === 'lecture' ? lectureById.get(t.refId)?.done : sheetById.get(t.refId)?.done))
    .sort((a, b) => (candIdx.get(key(a.kind, a.refId)) ?? 1e9) - (candIdx.get(key(b.kind, b.refId)) ?? 1e9));
  const picks: MvdPick[] = placed.map((t) => {
    const c = cands[candIdx.get(key(t.kind, t.refId)) ?? -1];
    const p: MvdPick = { id: t.id, kind: t.kind, refId: t.refId, moduleId: t.moduleId, title: t.title, minutes: t.minutes, isPartial: t.isPartial, reason: c?.reason ?? 'plan' };
    if (c?.dueDate) p.dueDate = c.dueDate;
    if (c?.deadlineTitle) p.deadlineTitle = c.deadlineTitle;
    return p;
  });
  const taskIds = picks.map((p) => p.id);
  // The stored pin list must reproduce the preview exactly.
  const applied: AppState = { ...preview, mvd: { date: today, minutes: left, taskIds } };
  const plan2 = buildPlan(applied, today);

  /* ---------------- what rolls forward ---------------- */

  const pickedBy = new Map<string, number>();
  for (const p of picks) pickedBy.set(key(p.kind, p.refId), (pickedBy.get(key(p.kind, p.refId)) ?? 0) + p.minutes);
  const rollForward: MvdRoll[] = [];
  for (const t of open) {
    const rest = t.minutes - (pickedBy.get(key(t.kind, t.refId)) ?? 0);
    if (rest >= 1) rollForward.push({ kind: t.kind, refId: t.refId, moduleId: t.moduleId, title: t.title, minutes: rest });
  }

  /* ---------------- effects ---------------- */

  const before = outcome(plan0);
  const after = outcome(plan2);
  const finishShiftDays = before.finishDate && after.finishDate ? diffDays(before.finishDate, after.finishDate) : null;
  const risks2 = deadlineRisks(applied, today, opts.events, { plan: plan2, simulate: false });
  const beforeLevel = new Map(risks0.map((r) => [r.id, r.level]));
  const deadlines: MvdDeadline[] = [];
  for (const r of risks2) {
    if (r.level === 'ok') continue;
    const was = beforeLevel.get(r.id) ?? 'ok';
    let note: string;
    if (r.level === 'overdue') note = `Was due ${shortDay(r.dueDate)}.`;
    else if (r.level === 'impossible') note = `Still doesn't fit before ${shortDay(r.dueDate)}: about ${shortMinutes(r.shortfallMin)} short.`;
    else if (r.level === 'at-risk') note = was === 'at-risk' ? `Still at risk for ${shortDay(r.dueDate)}.` : `Now lands after ${shortDay(r.dueDate)} as planned.`;
    else note = `Fits, with little slack before ${shortDay(r.dueDate)}.`;
    const d: MvdDeadline = { id: r.id, title: r.title, dueDate: r.dueDate, before: was, after: r.level, note };
    if (r.moduleId) d.moduleId = r.moduleId;
    deadlines.push(d);
  }

  const notes: string[] = [];
  if (left === 0) notes.push('Today becomes a day off. Its work moves to the coming days.');
  if (before.finishDate && after.finishDate) {
    if (finishShiftDays && finishShiftDays > 0) notes.push(`Finish moves from ${shortDay(before.finishDate)} to ${shortDay(after.finishDate)}.`);
    else notes.push(`Finish date stays ${shortDay(after.finishDate)}.`);
  } else if (!after.finishDate && before.finishDate) {
    notes.push('Not everything fits in the planning window any more.');
  }
  if (before.feasible && !after.feasible) {
    notes.push(`This pushes the finish past your target (${shortDay(plan2.targetDate)}). Winning it back needs about ${shortMinutes(plan2.extraMinPerDayNeeded)} more a day.`);
  } else if (after.feasible) {
    notes.push(`Still on track for your target (${shortDay(plan2.targetDate)}).`);
  } else {
    notes.push(`The target (${shortDay(plan2.targetDate)}) was already out of reach; about ${shortMinutes(after.shortfallMin)} lands after it.`);
  }
  for (const d of deadlines) if (d.after === 'impossible' || (d.after === 'at-risk' && d.before !== 'at-risk')) notes.push(`${d.title}: ${d.note}`);

  return {
    date: today,
    minutes: left,
    overrideMin,
    doneTodayMin,
    picks,
    taskIds,
    pickedMin: picks.reduce((a, p) => a + p.minutes, 0),
    rollForward,
    rollForwardMin: rollForward.reduce((a, r) => a + r.minutes, 0),
    targetDate: plan2.targetDate,
    before,
    after,
    finishShiftDays,
    extraMinPerDayAfter: after.feasible ? 0 : plan2.extraMinPerDayNeeded,
    deadlines,
    notes,
  };
}

/** Pure version of "apply": today's override plus the pinned tasks. */
export function withMvd(state: AppState, r: Pick<MvdResult, 'date' | 'minutes' | 'overrideMin' | 'taskIds'>): AppState {
  return {
    ...state,
    availability: { ...state.availability, overrides: { ...state.availability.overrides, [r.date]: r.overrideMin } },
    mvd: { date: r.date, minutes: r.minutes, taskIds: r.taskIds },
  };
}
