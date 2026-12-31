/**
 * Minimum-disruption replanning.
 *
 * buildPlan() on its own starts from nothing each time, so one missed day used to reshuffle most of the plan. Given
 * the plan the student last saw (state.kept), this keeps every block where it was and only finds room for what has
 * none: work that was missed, new items, and blocks on days that have lost time. In order of preference it
 *   1. uses spare time on a day the item is allowed on,
 *   2. moves a sheet with no deadline out of the way (nothing depends on a sheet),
 *   3. takes the slot of a later lecture of the same module, which then needs one itself, or of other work.
 * What an item is allowed: after everything it needs, before everything that needs it, by its deadline if possible.
 *
 * Returns the blocks for buildPlan() to lay out, or null when keeping the plan does not work out and a fresh one
 * should be made. Pure and deterministic; replanning a replanned plan changes nothing.
 */
import type { AppState, ISODate, KeptPlan, Plan, TaskKind } from './types';

export interface ReplanItem {
  kind: TaskKind;
  refId: string;
  moduleId: string;
  /** Minutes left. */
  min: number;
  /** Lecture index, or the lecture a sheet comes after (0 = none). */
  index: number;
  /** Day number of the deadline, today = 0. May be negative. */
  due?: number;
}

export interface ReplanBlock {
  item: ReplanItem;
  day: number;
  min: number;
}

export interface ReplanInput {
  items: ReplanItem[];
  /** Minutes that can be planned per day from today on. */
  caps: number[];
  /** Blocks of the kept plan, as day numbers (negative = already past). */
  kept: { key: string; day: number; min: number }[];
  minChunk: number;
}

const EPS = 0.5;
/** Estimates drift as the pace is learned. Within this share the blocks stretch in place; beyond it, extra time is found. */
const DRIFT = 0.2;
/** A kept day this far over its time is left alone: estimates are not that exact. buildPlan() trims the minutes to fit. */
export const overBy = (cap: number) => Math.max(5, cap * 0.05);
/** How often one item may be asked to move before the plan is made afresh. */
const MAX_MOVES = 3;

export const itemKey = (kind: TaskKind, refId: string) => `${kind}:${refId}`;

/** Settings that ask for a different plan. Free time is not one: losing an evening should not reshuffle the month. */
export function keptPlanKey(state: AppState): string {
  const s = state.settings;
  const mods = state.modules.map((m) => [m.id, m.priority ?? 2, m.playbackSpeed, m.overhead, m.archived ? 1 : 0]);
  return JSON.stringify([s.startDate, s.targetWeeks, s.lectureBand, s.sheetBand, s.minChunkMin, s.bufferDays, state.availability.weekly, mods, ...(s.countRevisit ? [s.countRevisit] : [])]);
}

/**
 * The plan in the form it is saved in. Finished work is not in it, except that an item finished since the plan was
 * last saved holds its place in the day: un-ticking it puts it back there. The planner passes over it until then.
 */
export function keepPlan(state: AppState, plan: Plan): KeptPlan {
  const done = new Set([...state.lectures.filter((l) => l.done).map((l) => itemKey('lecture', l.id)), ...state.sheets.filter((s) => s.done).map((s) => itemKey('sheet', s.id))]);
  const items: KeptPlan['items'] = [];
  for (const d of plan.days) for (const t of d.tasks) if (!done.has(itemKey(t.kind, t.refId))) items.push([itemKey(t.kind, t.refId), d.date, t.minutes]);
  const key = keptPlanKey(state);
  const before = Array.isArray(state.kept?.items) && state.kept.key === key ? state.kept.items : [];
  before.forEach((held, n) => {
    const [k, date] = held;
    if (!done.has(k) || date < plan.generatedFor) return;
    // Behind whatever was just before it that day, else at the front of the day.
    let at = -1;
    for (let i = n - 1; i >= 0 && at < 0; i--) if (before[i][1] === date) at = items.findIndex((x) => x[0] === before[i][0] && x[1] === date);
    if (at < 0) at = items.findIndex((x) => x[1] >= date) - 1;
    if (at < -1) at = items.length - 1;
    items.splice(at + 1, 0, held);
  });
  return { key, items, day: plan.generatedFor };
}

/** Made for a day that has not come yet: the clock was wrong and has been put right, or the laptop flew west. */
export const isAhead = (kept: KeptPlan | undefined, today: ISODate): boolean => !!kept?.day && kept.day > today;

/** Same blocks on the same days (minutes may drift with the estimates). */
export function sameKeptPlan(a: KeptPlan | undefined, b: KeptPlan): boolean {
  return !!a && a.key === b.key && !(b.day && isAhead(a, b.day)) && a.items.length === b.items.length && a.items.every(([k, d, m], i) => k === b.items[i][0] && d === b.items[i][1] && Math.abs(m - b.items[i][2]) <= 5);
}

export function replan({ items, caps, kept, minChunk }: ReplanInput): ReplanBlock[] | null {
  const byKey = new Map(items.map((i) => [itemKey(i.kind, i.refId), i]));
  const on = new Map<ReplanItem, Map<number, number>>(items.map((i) => [i, new Map()]));
  const load = caps.map(() => 0);
  const moves = new Map<ReplanItem, number>();
  const waiting = new Map<ReplanItem, number>();

  const add = (i: ReplanItem, day: number, min: number) => {
    on.get(i)!.set(day, (on.get(i)!.get(day) ?? 0) + min);
    load[day] += min;
  };
  const take = (i: ReplanItem, day: number) => {
    const min = on.get(i)!.get(day) ?? 0;
    on.get(i)!.delete(day);
    load[day] -= min;
    return min;
  };
  const wait = (i: ReplanItem, min: number) => waiting.set(i, (waiting.get(i) ?? 0) + min);
  const free = (day: number) => caps[day] - load[day];
  const first = (i: ReplanItem) => Math.min(Infinity, ...on.get(i)!.keys());
  const last = (i: ReplanItem) => Math.max(-1, ...on.get(i)!.keys());

  /* What comes before and after what. */
  const lectures = new Map<string, ReplanItem[]>();
  const sheets = new Map<string, ReplanItem[]>();
  for (const i of items) {
    const m = i.kind === 'lecture' ? lectures : sheets;
    m.set(i.moduleId, [...(m.get(i.moduleId) ?? []), i]);
  }
  for (const list of lectures.values()) list.sort((a, b) => a.index - b.index);
  const place = new Map<ReplanItem, number>();
  for (const list of lectures.values()) list.forEach((l, n) => place.set(l, n));

  /** Days an item may go on, given where the rest is now: [after what it needs, before what needs it, deadline]. */
  const window = (i: ReplanItem): { lo: number; hi: number; due: number } => {
    const ls = lectures.get(i.moduleId) ?? [];
    let lo = 0;
    let hi = caps.length - 1;
    let due = i.due !== undefined && i.due >= 0 ? i.due : Infinity;
    if (i.kind === 'sheet') {
      for (const l of ls) if (l.index <= i.index) lo = Math.max(lo, last(l));
      return { lo, hi, due };
    }
    const n = place.get(i)!;
    for (let k = 0; k < n; k++) lo = Math.max(lo, last(ls[k]));
    for (let k = n + 1; k < ls.length; k++) hi = Math.min(hi, first(ls[k]));
    for (const s of sheets.get(i.moduleId) ?? []) {
      if (s.index < i.index) continue;
      hi = Math.min(hi, first(s));
      if (s.due !== undefined && s.due >= 0) due = Math.min(due, s.due);
    }
    return { lo, hi, due };
  };

  /* 1. Keep what can be kept. */
  const future = new Map<ReplanItem, { day: number; min: number }[]>();
  for (const b of kept) {
    const i = byKey.get(b.key);
    if (i && b.day >= 0 && b.day < caps.length && caps[b.day] > 0) future.set(i, [...(future.get(i) ?? []), b]);
  }
  for (const i of items) {
    const blocks = (future.get(i) ?? []).sort((a, b) => a.day - b.day);
    const planned = blocks.reduce((n, b) => n + b.min, 0);
    if (planned <= EPS) {
      wait(i, i.min);
      continue;
    }
    const drift = Math.abs(i.min - planned) <= planned * DRIFT;
    let left = i.min;
    if (drift || i.kind === 'lecture') for (const b of blocks) add(i, b.day, (i.min * b.min) / planned);
    else {
      // Part done already: the first blocks are the ones that are finished.
      for (const b of [...blocks].reverse()) {
        const min = Math.min(left, b.min);
        if (min > EPS) add(i, b.day, min);
        left -= min;
      }
      if (left > EPS) wait(i, left);
    }
  }
  // Blocks that are now in the wrong order (a lecture was added, a sheet's lecture changed).
  for (const ls of lectures.values()) {
    let at = -1;
    for (const l of ls) {
      if (!on.get(l)!.size) continue;
      if (first(l) < at) for (const d of [...on.get(l)!.keys()]) wait(l, take(l, d));
      else at = last(l);
    }
  }
  for (const s of items) {
    if (s.kind !== 'sheet') continue;
    const { lo } = window(s);
    for (const d of [...on.get(s)!.keys()]) if (d < lo) wait(s, take(s, d));
  }

  /** A sheet with no deadline ahead, or one that still has `after` days in hand. */
  const loose = (i: ReplanItem) => i.kind === 'sheet' && (i.due === undefined || i.due < 0);
  const cost = (i: ReplanItem) => (moves.get(i) ? 0 : 1);
  const evict = (i: ReplanItem, day: number) => {
    // Several blocks moved for one reason count once.
    if (!waiting.has(i)) moves.set(i, (moves.get(i) ?? 0) + 1);
    wait(i, take(i, day));
  };

  /* 2. Days that have less time than they were planned for. */
  for (let d = 0; d < caps.length; d++) {
    while (free(d) < -(caps[d] > 0 ? overBy(caps[d]) : 0) - EPS) {
      const here = items.filter((i) => on.get(i)!.has(d));
      const over = -free(d);
      const enough = (i: ReplanItem) => (on.get(i)!.get(d)! >= over - EPS ? 0 : 1);
      here.sort((a, b) => Number(!loose(a)) - Number(!loose(b)) || Number(a.kind === 'lecture') - Number(b.kind === 'lecture') || cost(a) - cost(b) || enough(a) - enough(b) || (b.due ?? Infinity) - (a.due ?? Infinity) || b.index - a.index || on.get(a)!.get(d)! - on.get(b)!.get(d)!);
      const out = here[0];
      const min = on.get(out)!.get(d)!;
      // A sheet can give up part of its time and stay on the day.
      if (out.kind === 'sheet' && min - over >= minChunk) {
        take(out, d);
        add(out, d, min - over);
        wait(out, over);
        moves.set(out, (moves.get(out) ?? 0) + 1);
      } else evict(out, d);
    }
  }

  /* 3. Find a place for everything that has none. */
  const order = (a: ReplanItem, b: ReplanItem) => {
    const wa = window(a);
    const wb = window(b);
    return Math.min(wa.due, wa.hi) - Math.min(wb.due, wb.hi) || Number(a.kind === 'sheet') - Number(b.kind === 'sheet') || a.index - b.index || (itemKey(a.kind, a.refId) < itemKey(b.kind, b.refId) ? -1 : 1);
  };
  const biggest = Math.max(0, ...caps);
  if (!settle()) return null;

  /* 4. A sheet that will miss its deadline gets one try at an earlier place. */
  const isLate = (i: ReplanItem) => i.kind === 'sheet' && i.due !== undefined && i.due >= 0 && last(i) > i.due;
  for (const i of items.filter(isLate).sort((a, b) => a.due! - b.due!)) {
    if (!isLate(i)) continue;
    const before = items.filter(isLate).length;
    const saved = { on: new Map([...on].map(([k, v]) => [k, new Map(v)])), load: [...load], moves: new Map(moves) };
    for (const d of [...on.get(i)!.keys()]) if (d > i.due!) evict(i, d);
    const min = waiting.get(i)!;
    waiting.delete(i);
    const { lo } = window(i);
    const found = spare(i, min, lo, i.due!) || makeRoom(i, min, lo, i.due!, true);
    if (found && settle() && items.filter(isLate).length < before) continue;
    waiting.clear();
    for (const [k, v] of saved.on) on.set(k, v);
    saved.load.forEach((m, d) => (load[d] = m));
    moves.clear();
    for (const [k, n] of saved.moves) moves.set(k, n);
  }

  // The rule buildPlan() relies on, checked rather than assumed.
  for (const i of items) if (first(i) < window(i).lo) return null;
  const out: ReplanBlock[] = [];
  for (const [item, days] of on) for (const [day, m] of days) out.push({ item, day, min: m });
  return out.sort((a, b) => a.day - b.day);

  /** Find a place for everything in `waiting`, and for whatever that pushes out. False when it does not work out. */
  function settle(): boolean {
    for (let guard = items.length * 4 + 50; waiting.size; guard--) {
      if (guard <= 0) return false;
      // Lectures of a module in order, so that each knows where the one before it went.
      const ready = [...waiting.keys()].filter((i) => !(lectures.get(i.moduleId) ?? []).some((l) => l !== i && waiting.has(l) && l.index <= i.index && (i.kind === 'sheet' || place.get(l)! < place.get(i)!)));
      const i = ready.sort(order)[0];
      if (!i) return false;
      const min = waiting.get(i)!;
      waiting.delete(i);
      const { lo, hi, due } = window(i);
      const by = Math.min(hi, due);
      if (spare(i, min, lo, by) || makeRoom(i, min, lo, by) || makeRoom(i, min, lo, by, true) || spare(i, min, lo, hi) || makeRoom(i, min, lo, hi, true) || unblock(i, min)) continue;
      return false;
    }
    return true;
  }

  /** Spare time from `lo` to `hi`: the first day it fits whole, else a sheet (or a very long lecture) in parts. */
  function spare(i: ReplanItem, min: number, lo: number, hi: number): boolean {
    // Joining a block of the same item keeps it on the days it already has.
    for (const d of on.get(i)!.keys()) if (d >= lo && d <= hi && free(d) >= min - EPS) return add(i, d, min), true;
    for (let d = lo; d <= hi; d++) if (free(d) >= min - EPS) return add(i, d, min), true;
    if (i.kind === 'lecture' && min <= biggest) return false;
    const parts: [number, number][] = [];
    let left = min;
    for (let d = lo; d <= hi && left > EPS; d++) {
      let part = Math.min(left, free(d));
      if (left - part > EPS && left - part < minChunk) part = left - minChunk;
      if (part < Math.min(minChunk, left) - EPS) continue;
      parts.push([d, part]);
      left -= part;
    }
    if (left > EPS) return false;
    for (const [d, part] of parts) add(i, d, part);
    return true;
  }

  /**
   * Clear enough of one day, moving as few items as possible. First only sheets without a deadline; `anything` also
   * takes later lectures of the same module, sheets whose deadline is further off, and last other modules' lectures,
   * which tend to push others along.
   */
  function makeRoom(i: ReplanItem, min: number, lo: number, hi: number, anything = false): boolean {
    if (loose(i)) return false;
    const price = (x: ReplanItem, d: number): number => {
      const again = moves.get(x) ?? 0;
      if (again >= MAX_MOVES) return Infinity;
      if (loose(x)) return again ? 0.1 : 1;
      if (!anything) return Infinity;
      const step = 0.5 * again;
      if (x.kind === 'sheet') return x.due! > d + 1 ? 2 + step : Infinity;
      if (x.moduleId === i.moduleId) return i.kind === 'lecture' && place.get(x)! > place.get(i)! ? 1.5 + step : Infinity;
      return 4 + step;
    };
    let best: { d: number; out: ReplanItem[]; price: number } | null = null;
    for (let d = lo; d <= hi; d++) {
      if (caps[d] < min - EPS) continue;
      const here = items
        .filter((x) => x !== i && on.get(x)!.has(d))
        .map((x) => ({ x, p: price(x, d), m: on.get(x)!.get(d)! }))
        .filter((c) => c.p < Infinity)
        .sort((a, b) => a.p - b.p || b.m - a.m);
      let need = min - free(d);
      const out: typeof here = [];
      for (const c of here) {
        if (need <= EPS) break;
        out.push(c);
        need -= c.m;
      }
      if (need > EPS) continue;
      // Put back what turned out not to be needed, dearest first.
      for (const c of [...out].reverse()) if (need + c.m <= EPS) (out.splice(out.indexOf(c), 1), (need += c.m));
      const total = out.reduce((n, c) => n + c.p, 0);
      if (!best || total < best.price) best = { d, out: out.map((c) => c.x), price: total };
    }
    if (!best) return false;
    for (const x of best.out) evict(x, best.d);
    add(i, best.d, min);
    return true;
  }

  /** Ask what has to come after `i` to look for a later day, so that `i` gets more days to choose from. */
  function unblock(i: ReplanItem, min: number): boolean {
    if (i.kind !== 'lecture') return false;
    const { lo, hi } = window(i);
    const after = [...(lectures.get(i.moduleId) ?? []).slice(place.get(i)! + 1), ...(sheets.get(i.moduleId) ?? []).filter((s) => s.index >= i.index)];
    const blockers = after.filter((x) => first(x) <= hi);
    if (!blockers.length || blockers.some((x) => (moves.get(x) ?? 0) >= MAX_MOVES)) return false;
    for (const x of blockers) for (const d of [...on.get(x)!.keys()]) evict(x, d);
    const wider = window(i).hi;
    return spare(i, min, lo, wider) || makeRoom(i, min, lo, wider) || unblock(i, min);
  }
}
