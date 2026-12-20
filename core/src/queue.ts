/**
 * Today's study queue: the plan's first day, plus the user's adjustments for today only.
 *
 * Adjustments live in `AppState.queue` ({ date, order, skipped, added }) and never touch the plan or the target:
 * the plan is rebuilt from the remaining work, so a skipped item simply shows up again tomorrow.
 * Every function here is pure: mutators take an AppState and return a new one (or the same one for a no-op).
 * Task keys are `${kind}:${refId}`; unlike PlanTask.id they do not change between days.
 */
import { buildPlan } from './scheduler';
import { lectureEstimateMin } from './next';
import { lectureProgress } from './velocity';
import type { AppState, ISODate, Lecture, Plan, PlanTask, ProblemSheet, TaskKind } from './types';

export type QueueAdjustments = NonNullable<AppState['queue']>;

export interface QueueItem {
  /** `${kind}:${refId}`. */
  key: string;
  kind: TaskKind;
  refId: string;
  moduleId: string;
  title: string;
  /** Planned study minutes for this block. */
  minutes: number;
  fraction: number;
  isPartial: boolean;
  url?: string;
  /** From the plan's first day (false = swapped in by the user). */
  planned: boolean;
}

export interface TodayQueue {
  items: QueueItem[];
  /** Skipped for today (still unfinished), in plan order. */
  skipped: QueueItem[];
  /** Sum of `items` minutes. */
  totalMin: number;
  /** Minutes available today according to the plan. */
  availableMin: number;
  /** availableMin - totalMin; negative means the queue overshoots today. */
  spareMin: number;
}

export const taskKey = (t: { kind: TaskKind; refId: string }): string => `${t.kind}:${t.refId}`;

function parseKey(key: string): { kind: TaskKind; refId: string } | undefined {
  const i = key.indexOf(':');
  if (i < 1) return undefined;
  const kind = key.slice(0, i);
  if (kind !== 'lecture' && kind !== 'sheet') return undefined;
  return { kind, refId: key.slice(i + 1) };
}

function findItem(s: AppState, kind: TaskKind, refId: string): Lecture | ProblemSheet | undefined {
  return kind === 'lecture' ? s.lectures.find((l) => l.id === refId) : s.sheets.find((x) => x.id === refId);
}

const isDone = (s: AppState, kind: TaskKind, refId: string): boolean => !!findItem(s, kind, refId)?.done;

function fromPlanTask(t: PlanTask): QueueItem {
  return {
    key: taskKey(t),
    kind: t.kind,
    refId: t.refId,
    moduleId: t.moduleId,
    title: t.title,
    minutes: t.minutes,
    fraction: t.fraction,
    isPartial: t.isPartial,
    url: t.url,
    planned: true,
  };
}

/** A queue item for any unfinished lecture or sheet (used for substitutes). Undefined if missing or done. */
export function queueItemFor(s: AppState, kind: TaskKind, refId: string): QueueItem | undefined {
  const it = findItem(s, kind, refId);
  if (!it || it.done) return undefined;
  if (kind === 'lecture') {
    const l = it as Lecture;
    const left = 1 - Math.min(0.95, Math.max(0, lectureProgress(l)));
    return {
      key: taskKey({ kind, refId }),
      kind,
      refId,
      moduleId: l.moduleId,
      title: l.title,
      minutes: Math.max(5, Math.round(lectureEstimateMin(s, l) * left)),
      fraction: 1,
      isPartial: false,
      url: l.url,
      planned: false,
    };
  }
  const sh = it as ProblemSheet;
  return {
    key: taskKey({ kind, refId }),
    kind,
    refId,
    moduleId: sh.moduleId,
    title: sh.title,
    minutes: Math.max(10, Math.round(sh.estMin * (1 - Math.min(0.95, Math.max(0, sh.progress || 0))))),
    fraction: 1,
    isPartial: false,
    url: sh.url,
    planned: false,
  };
}

/** The adjustments if they are for `today`, otherwise an empty set (stale adjustments are ignored). */
export function adjustmentsFor(s: AppState, today: ISODate): QueueAdjustments {
  const q = s.queue;
  if (q && q.date === today) {
    return { date: today, order: [...(q.order ?? [])], skipped: [...(q.skipped ?? [])], added: [...(q.added ?? [])] };
  }
  return { date: today, order: [], skipped: [], added: [] };
}

/**
 * Build today's queue. Pass `plan` to reuse an already-built plan.
 * Rules: stale adjustments ignored; done or deleted tasks dropped; tasks the plan added since the last
 * adjustment go to the end; substitutes keep the position they were given.
 * A minimum-viable-day selection for today (state.mvd) limits the planned tasks to the chosen ones.
 */
export function buildQueue(s: AppState, today: ISODate, plan?: Plan): TodayQueue {
  const p = plan ?? buildPlan(s, today);
  const day = p.days[0];
  const dayTasks = day && day.date === today ? day.tasks : [];
  let planned = dayTasks.filter((t) => !isDone(s, t.kind, t.refId));
  if (s.mvd && s.mvd.date === today && s.mvd.taskIds.length > 0) {
    const chosen = planned.filter((t) => s.mvd!.taskIds.includes(t.id));
    if (chosen.length > 0) planned = chosen;
  }
  const byKey = new Map<string, QueueItem>();
  for (const t of planned) {
    const k = taskKey(t);
    if (!byKey.has(k)) byKey.set(k, fromPlanTask(t));
  }
  const adj = adjustmentsFor(s, today);
  for (const k of adj.added ?? []) {
    const parsed = parseKey(k);
    if (!parsed || byKey.has(k)) continue;
    const item = queueItemFor(s, parsed.kind, parsed.refId);
    if (item) byKey.set(k, item);
  }
  const skippedSet = new Set(adj.skipped);
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const k of adj.order) {
    if (byKey.has(k) && !seen.has(k)) {
      ordered.push(k);
      seen.add(k);
    }
  }
  for (const k of byKey.keys()) if (!seen.has(k)) ordered.push(k);
  const items = ordered.filter((k) => !skippedSet.has(k)).map((k) => byKey.get(k)!);
  const skipped = [...byKey.keys()].filter((k) => skippedSet.has(k)).map((k) => byKey.get(k)!);
  const totalMin = items.reduce((a, i) => a + i.minutes, 0);
  const availableMin = day && day.date === today ? day.capacityMin : 0;
  return { items, skipped, totalMin, availableMin, spareMin: availableMin - totalMin };
}

/* ------------------------------ mutators ------------------------------ */

function withQueue(s: AppState, adj: QueueAdjustments): AppState {
  return { ...s, queue: adj };
}

/** Move an item to a new position (0-based, clamped) in the visible queue. */
export function moveInQueue(s: AppState, today: ISODate, key: string, toIndex: number, plan?: Plan): AppState {
  const q = buildQueue(s, today, plan);
  const keys = q.items.map((i) => i.key);
  const from = keys.indexOf(key);
  if (from < 0) return s;
  const to = Math.max(0, Math.min(keys.length - 1, Math.round(toIndex)));
  if (to === from) return s;
  keys.splice(from, 1);
  keys.splice(to, 0, key);
  const adj = adjustmentsFor(s, today);
  return withQueue(s, { ...adj, order: [...keys, ...q.skipped.map((i) => i.key)] });
}

/** Move an item one step up (-1) or down (+1). */
export function nudgeInQueue(s: AppState, today: ISODate, key: string, delta: -1 | 1, plan?: Plan): AppState {
  const idx = buildQueue(s, today, plan).items.findIndex((i) => i.key === key);
  return idx < 0 ? s : moveInQueue(s, today, key, idx + delta, plan);
}

/** Hide an item from today's queue. It is not removed from the plan; tomorrow's plan includes it again. */
export function skipForToday(s: AppState, today: ISODate, key: string, plan?: Plan): AppState {
  const q = buildQueue(s, today, plan);
  if (!q.items.some((i) => i.key === key)) return s;
  const adj = adjustmentsFor(s, today);
  const order = q.items.map((i) => i.key);
  return withQueue(s, { ...adj, order: [...order, ...q.skipped.map((i) => i.key)], skipped: [...adj.skipped, key] });
}

/** Bring a skipped item back at the end of today's queue. */
export function unskip(s: AppState, today: ISODate, key: string, plan?: Plan): AppState {
  const q = buildQueue(s, today, plan);
  if (!q.skipped.some((i) => i.key === key)) return s;
  const adj = adjustmentsFor(s, today);
  const order = [...q.items.map((i) => i.key), key];
  return withQueue(s, { ...adj, order, skipped: adj.skipped.filter((k) => k !== key) });
}

/** Unfinished tasks that could replace something today and are not in the visible queue: the earliest such lecture of each module, plus every sheet. Tasks already skipped today are included. */
export function substituteCandidates(s: AppState, today: ISODate, plan?: Plan): QueueItem[] {
  const q = buildQueue(s, today, plan);
  const inQueue = new Set(q.items.map((i) => i.key));
  const out: QueueItem[] = [];
  const archived = new Set(s.modules.filter((m) => m.archived).map((m) => m.id));
  const nextLecture = new Map<string, Lecture>();
  for (const l of s.lectures) {
    if (l.done || archived.has(l.moduleId) || inQueue.has(taskKey({ kind: 'lecture', refId: l.id }))) continue;
    const cur = nextLecture.get(l.moduleId);
    if (!cur || l.index < cur.index) nextLecture.set(l.moduleId, l);
  }
  for (const l of nextLecture.values()) {
    const it = queueItemFor(s, 'lecture', l.id);
    if (it) out.push(it);
  }
  for (const sh of s.sheets) {
    if (sh.done || archived.has(sh.moduleId)) continue;
    if (inQueue.has(taskKey({ kind: 'sheet', refId: sh.id }))) continue;
    const it = queueItemFor(s, 'sheet', sh.id);
    if (it) out.push(it);
  }
  return out;
}

/**
 * Swap `key` for another unfinished task: the new task takes its position and the old one is skipped for today.
 * Returns the same state if either side is invalid.
 */
export function substitute(s: AppState, today: ISODate, key: string, withKeyStr: string, plan?: Plan): AppState {
  const q = buildQueue(s, today, plan);
  const keys = q.items.map((i) => i.key);
  const at = keys.indexOf(key);
  const parsed = parseKey(withKeyStr);
  if (at < 0 || !parsed || key === withKeyStr || keys.includes(withKeyStr)) return s;
  if (!queueItemFor(s, parsed.kind, parsed.refId)) return s;
  const adj = adjustmentsFor(s, today);
  const wasSkipped = q.skipped.some((i) => i.key === withKeyStr);
  // A previously skipped task is part of today's plan or substitutes already; anything else is a new substitute.
  const added = wasSkipped ? adj.added ?? [] : [...(adj.added ?? []), withKeyStr];
  const order = [...keys];
  order.splice(at, 1, withKeyStr);
  return withQueue(s, {
    date: today,
    order: [...order, ...q.skipped.map((i) => i.key).filter((k) => k !== withKeyStr), key],
    skipped: [...adj.skipped.filter((k) => k !== withKeyStr), key],
    added,
  });
}

/**
 * "Do something else now": make `key` (any unfinished task, in the queue, skipped or not) the first item.
 * Everything else keeps its relative order, so the day's target is untouched.
 */
export function doNow(s: AppState, today: ISODate, key: string, plan?: Plan): AppState {
  const parsed = parseKey(key);
  if (!parsed) return s;
  const q = buildQueue(s, today, plan);
  const adj = adjustmentsFor(s, today);
  const inVisible = q.items.some((i) => i.key === key);
  const inSkipped = q.skipped.some((i) => i.key === key);
  let added = adj.added ?? [];
  if (!inVisible && !inSkipped) {
    if (!queueItemFor(s, parsed.kind, parsed.refId)) return s;
    added = [...added, key];
  }
  const rest = q.items.map((i) => i.key).filter((k) => k !== key);
  return withQueue(s, {
    date: today,
    order: [key, ...rest, ...q.skipped.map((i) => i.key).filter((k) => k !== key)],
    skipped: adj.skipped.filter((k) => k !== key),
    added,
  });
}

/** Forget today's adjustments and go back to the plan's own order. */
export function resetQueue(s: AppState): AppState {
  if (!s.queue) return s;
  const { queue: _drop, ...rest } = s;
  void _drop;
  return rest as AppState;
}

/**
 * Drop adjustments for earlier days. Optional housekeeping: buildQueue already ignores stale ones.
 */
export function pruneQueue(s: AppState, today: ISODate): AppState {
  return s.queue && s.queue.date !== today ? resetQueue(s) : s;
}
