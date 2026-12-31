/**
 * Deadline risk forecasting. OWNER: planner agent.
 * CONTRACT: used by Today, the Inbox and the minimum viable day.
 *
 * For every upcoming deadline (a sheet with a due date, or a Moodle assignment event that is
 * not already a sheet) this compares the work that must happen before it with the study time
 * that is really available, two ways:
 *  - best case, if deadline work goes first (earliest deadline first): `requiredMin` against
 *    `availableMin` (study time up to the date minus the work of earlier deadlines). Not fitting
 *    even then is 'impossible'.
 *  - as planned: when the current plan, which also carries the general catch-up, finishes the
 *    work (`planFinish`). Fitting only if prioritised is 'at-risk'.
 * Dates are never invented: sheets use their own due date, events their Moodle date. Work is an
 * estimate (the same model as the planner) and `workKnown` is false when it cannot be estimated.
 * This is separate from the overall catch-up target.
 */
import type { AppState, ISODate, Lecture, Module, ModuleId, MoodleEvent, Plan, ProblemSheet } from './types';
import { buildPlan, capacityFor, partsDoneMin } from './scheduler';
import { addDays, diffDays, toISODate } from './dates';
import { computeVelocity, lectureRemainingMin, sheetRemainingMin } from './velocity';

export interface DeadlineRisk {
  /** Stable id of the deadline: sheet id or `moodle-event:<id>`. */
  id: string;
  title: string;
  moduleId?: ModuleId;
  dueDate: ISODate;
  /** True when the date came from Moodle/user (not estimated). */
  confirmed: boolean;
  /** Minutes of work that must happen before the deadline (prerequisite lectures + the item itself). */
  requiredMin: number;
  /** Study minutes available from today up to the deadline. */
  availableMin: number;
  /** requiredMin - availableMin (>0 means it cannot fit as things stand). */
  shortfallMin: number;
  level: 'ok' | 'tight' | 'at-risk' | 'impossible' | 'overdue';
  /** Plain-English actions that would resolve the risk. */
  suggestions: string[];

  /* ---- additions (optional for consumers) ---- */
  kind?: 'sheet' | 'event';
  sheetId?: string;
  eventId?: number;
  url?: string;
  /** Minutes of unfinished prerequisite lectures and how many lectures that is. */
  prereqMin?: number;
  prereqLectures?: number;
  /** Minutes left on the item itself (0 for an event that is not a sheet: unknown). */
  itemMin?: number;
  /** False when the item's own work could not be estimated (a Moodle event with no sheet). */
  workKnown?: boolean;
  /** Study time before the date taken by deadlines that come earlier. */
  competingMin?: number;
  /** When the current plan finishes this work, or null if not within the plan. */
  planFinish?: ISODate | null;
  /** One plain sentence explaining the numbers. */
  detail?: string;
  /** One-click fixes the UI can apply. */
  fix?: { prioritiseModuleId?: ModuleId; extraMinPerDay?: number };
}

export interface RiskOptions {
  /** The current plan, if already built (saves a rebuild). */
  plan?: Plan;
  /** Simulate fixes for at-risk deadlines (default true). */
  simulate?: boolean;
}

const LEVEL_ORDER: Record<DeadlineRisk['level'], number> = { overdue: 0, impossible: 1, 'at-risk': 2, tight: 3, ok: 4 };
const EPS = 0.5;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/* ---------------- formatting (core has no UI helpers) ---------------- */

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function shortDay(d: ISODate): string {
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(y, m - 1, day);
  return `${DOW[dt.getDay()]} ${day} ${MON[m - 1]}`;
}

export function shortMinutes(min: number): string {
  const t = Math.max(0, Math.round(min));
  const h = Math.floor(t / 60);
  const m = t % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

const up5 = (x: number) => Math.max(5, Math.ceil(x / 5) * 5);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Local due date of a Moodle timestamp. A deadline at exactly midnight belongs to the day before. */
export function eventDueDate(dueISO: string): ISODate | null {
  const d = new Date(dueISO);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getHours() === 0 && d.getMinutes() === 0) d.setMinutes(-1);
  return toISODate(d);
}

/** Lower-case title without punctuation and Moodle's "is due" style suffixes, for matching events to sheets. */
export function deadlineTitleKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s+(is due|due|closes|should be completed|deadline)\s*$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/* ---------------- deadline list ---------------- */

interface Deadline {
  id: string;
  kind: 'sheet' | 'event';
  title: string;
  module?: Module;
  dueDate: ISODate;
  sheet?: ProblemSheet;
  event?: MoodleEvent;
  url?: string;
  /** Lectures that must be done first (unfinished, with work left). */
  prereqs: Lecture[];
}

function collectDeadlines(state: AppState, today: ISODate, events: MoodleEvent[] | undefined): Deadline[] {
  const modules = new Map(state.modules.filter((m) => !m.archived).map((m) => [m.id, m]));
  const byCourse = new Map<number, Module>();
  for (const m of modules.values()) if (m.moodleCourseId !== undefined) byCourse.set(m.moodleCourseId, m);
  const lecturesOf = (moduleId: ModuleId) => state.lectures.filter((l) => l.moduleId === moduleId);
  const out: Deadline[] = [];
  const seen = new Set<string>();

  for (const s of state.sheets) {
    const m = modules.get(s.moduleId);
    if (!m || s.done || !s.dueDate || !ISO.test(s.dueDate) || seen.has(s.id)) continue;
    seen.add(s.id);
    const ls = lecturesOf(m.id);
    const last = ls.reduce((mx, l) => Math.max(mx, l.index), 0);
    const after = Math.max(0, Math.min(Number.isFinite(s.afterLecture) ? (s.afterLecture as number) : 0, last));
    const prereqs = after > 0 ? ls.filter((l) => !l.done && l.index <= after).sort((a, b) => a.index - b.index) : [];
    out.push({ id: s.id, kind: 'sheet', title: s.title, module: m, dueDate: s.dueDate, sheet: s, url: s.url, prereqs });
  }

  for (const ev of events ?? []) {
    if (!ev || typeof ev.id !== 'number' || !ev.dueISO) continue;
    if (ev.modulename && !['assign', 'quiz', 'workshop', 'lesson'].includes(ev.modulename)) continue;
    if (/\bopens?\s*$/i.test(ev.name)) continue; // an opening time is not a deadline
    const id = `moodle-event:${ev.id}`;
    if (seen.has(id)) continue;
    const due = eventDueDate(ev.dueISO);
    if (!due || diffDays(today, due) < 0) continue; // past events: submission status is unknown
    const m = ev.courseId !== undefined ? byCourse.get(ev.courseId) : undefined;
    const t = deadlineTitleKey(ev.name);
    const isSheet = state.sheets.some(
      (s) => (!!ev.url && s.url === ev.url) || (!!t && deadlineTitleKey(s.title) === t && (!m || s.moduleId === m.id)),
    );
    if (isSheet) continue;
    seen.add(id);
    // Prerequisites of an assignment are not known; lectures recorded before the date are the best estimate.
    const prereqs = m
      ? lecturesOf(m.id)
          .filter((l) => !l.done && l.recordedAt && toISODate(new Date(l.recordedAt)) < due)
          .sort((a, b) => a.index - b.index)
      : [];
    out.push({ id, kind: 'event', title: ev.name.replace(/\s+is due\s*$/i, ''), module: m, dueDate: due, event: ev, url: ev.url, prereqs });
  }
  return out;
}

/* ---------------- main ---------------- */

const cache = new WeakMap<AppState, Map<string, DeadlineRisk[]>>();
const planIds = new WeakMap<Plan, number>();
let nextPlanId = 1;
const planKey = (p?: Plan) => {
  if (!p) return 0;
  if (!planIds.has(p)) planIds.set(p, nextPlanId++);
  return planIds.get(p)!;
};

export function deadlineRisks(state: AppState, today: ISODate, events?: MoodleEvent[], opts: RiskOptions = {}): DeadlineRisk[] {
  const simulate = opts.simulate !== false;
  const key = `${today}|${simulate}|${planKey(opts.plan)}|${events ? JSON.stringify(events.map((e) => [e?.id, e?.dueISO, e?.name, e?.courseId, e?.url, e?.modulename])) : ''}`;
  const hit = cache.get(state)?.get(key);
  if (hit) return hit;
  const res = compute(state, today, events, simulate, opts.plan);
  if (!cache.has(state)) cache.set(state, new Map());
  cache.get(state)!.set(key, res);
  return res;
}

function compute(state: AppState, today: ISODate, events: MoodleEvent[] | undefined, simulate: boolean, given?: Plan): DeadlineRisk[] {
  const deadlines = collectDeadlines(state, today, events);
  if (deadlines.length === 0) return [];

  const plan = given && given.generatedFor === today ? given : buildPlan(state, today);
  const velocity = computeVelocity(state);
  const modules = new Map(state.modules.map((m) => [m.id, m]));
  const weekly = state.availability.weekly;
  const overrides = state.availability.overrides ?? {};
  const busy = state.availability.busy ?? {};
  const mvdToday = state.mvd?.date === today;
  const revisit = new Map(plan.days.map((d) => [d.date, d.revisitMin ?? 0]));
  const capOn = (d: ISODate) => (mvdToday && d === today ? capacityFor(d, weekly, overrides) : capacityFor(d, weekly, overrides, busy)) - (revisit.get(d) ?? 0);

  const lectureMin = (l: Lecture) => {
    const m = modules.get(l.moduleId);
    if (!m || !(l.durationMin > 0)) return 0;
    const r = lectureRemainingMin(l, m, velocity[m.id]?.lecture ?? 1);
    return Number.isFinite(r) ? r : 0;
  };
  const sheetMin = (s: ProblemSheet) => {
    const r = sheetRemainingMin(s, velocity[s.moduleId]?.sheet ?? 1);
    return Number.isFinite(r) ? r : 0;
  };

  // Work done today already used part of today's time.
  const day0 = plan.days[0]?.date === today ? plan.days[0] : undefined;
  const parts = partsDoneMin(state, today);
  const doneToday = (day0?.tasks ?? [])
    .filter((t) => (t.kind === 'lecture' ? state.lectures.find((l) => l.id === t.refId)?.done : state.sheets.find((s) => s.id === t.refId)?.done))
    .reduce((a, t) => a + t.minutes, parts.lecture + parts.sheet);

  // When the current plan finishes each item (null if not within the plan).
  const lastDate = new Map<string, ISODate>();
  for (const d of plan.days) for (const t of d.tasks) lastDate.set(`${t.kind}:${t.refId}`, d.date);
  const unscheduled = new Set((plan.unscheduled ?? []).filter((u) => u.reason !== 'no-estimate').map((u) => `${u.kind}:${u.refId}`));
  const finishOf = (key: string, min: number): ISODate | null | undefined => {
    if (min <= EPS) return undefined; // nothing to do
    if (unscheduled.has(key)) return null;
    return lastDate.get(key) ?? null;
  };

  // Earliest deadline first, for the best-case comparison.
  const sorted = [...deadlines].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  const unitsOf = (d: Deadline) => {
    const u = new Map<string, number>();
    for (const l of d.prereqs) {
      const m = lectureMin(l);
      if (m > EPS) u.set(`lecture:${l.id}`, m);
    }
    if (d.sheet) {
      const m = sheetMin(d.sheet);
      if (m > EPS) u.set(`sheet:${d.sheet.id}`, m);
    }
    return u;
  };

  const out: DeadlineRisk[] = [];
  sorted.forEach((d, i) => {
    const units = unitsOf(d);
    const prereqUnits = [...units.entries()].filter(([k]) => k.startsWith('lecture:'));
    const prereqMin = prereqUnits.reduce((a, [, m]) => a + m, 0);
    const itemMin = d.sheet ? units.get(`sheet:${d.sheet.id}`) ?? 0 : 0;
    const requiredMin = prereqMin + itemMin;

    const competing = new Map<string, number>();
    for (const e of sorted.slice(0, i)) {
      if (diffDays(e.dueDate, d.dueDate) < 0) continue;
      for (const [k, m] of unitsOf(e)) if (!units.has(k)) competing.set(k, m);
    }
    const competingMin = [...competing.values()].reduce((a, b) => a + b, 0);

    const overdue = diffDays(today, d.dueDate) < 0;
    let rawCap = 0;
    if (!overdue) for (let x = today; diffDays(x, d.dueDate) >= 0; x = addDays(x, 1)) rawCap += capOn(x);
    rawCap = Math.max(0, rawCap - doneToday);
    const availableMin = Math.max(0, rawCap - competingMin);
    const shortfallMin = Math.max(0, requiredMin - availableMin);

    let planFinish: ISODate | null = null;
    let onTimeAsPlanned = true;
    for (const [k, m] of units) {
      const f = finishOf(k, m);
      if (f === undefined) continue;
      if (f === null) {
        onTimeAsPlanned = false;
        planFinish = null;
        break;
      }
      if (!planFinish || f > planFinish) planFinish = f;
      if (diffDays(f, d.dueDate) < 0) onTimeAsPlanned = false;
    }

    let level: DeadlineRisk['level'];
    if (overdue) level = 'overdue';
    else if (requiredMin <= EPS) level = 'ok';
    else if (shortfallMin >= 1) level = 'impossible';
    else if (!onTimeAsPlanned) level = 'at-risk';
    else if (planFinish === d.dueDate || requiredMin > 0.75 * availableMin) level = 'tight';
    else level = 'ok';

    const modName = d.module?.name;
    const workKnown = d.kind === 'sheet';
    const lecturesText = prereqUnits.length ? `${plural(prereqUnits.length, 'lecture')}${d.sheet ? ' + the sheet' : ''}` : d.sheet ? 'the sheet' : 'the assignment';
    let detail: string;
    if (overdue) detail = `Was due ${shortDay(d.dueDate)}; about ${shortMinutes(requiredMin)} of it is still open.`;
    else if (requiredMin <= EPS) detail = workKnown ? 'Nothing left to do for this.' : `Due ${shortDay(d.dueDate)}. Its work is not estimated: add it as a sheet to plan for it.`;
    else
      detail = `Needs about ${shortMinutes(requiredMin)} (${lecturesText}); ${availableMin >= 1 ? `about ${shortMinutes(availableMin)} of` : 'no'} study time ${competingMin > EPS ? 'is left ' : ''}before ${shortDay(d.dueDate)}${competingMin > EPS ? ' after earlier deadlines' : ''}.`;

    const suggestions: string[] = [];
    const fix: DeadlineRisk['fix'] = {};
    const daysLeft = overdue ? 0 : diffDays(today, d.dueDate) + 1;
    if (level === 'overdue') {
      suggestions.push(
        planFinish ? `If it still needs doing, it is planned to finish ${shortDay(planFinish)}.` : 'If it still needs doing, it is not in the plan yet.',
        'If it no longer matters, clear its due date in Modules.',
      );
    } else if (level === 'impossible') {
      const perDay = up5(shortfallMin / Math.max(1, daysLeft));
      suggestions.push(`Add about ${shortMinutes(perDay)} a day until ${shortDay(d.dueDate)}${daysLeft > 1 ? ` (${daysLeft} days)` : ''}.`);
      fix.extraMinPerDay = perDay;
      if (d.module && (d.module.priority ?? 2) < 3 && !onTimeAsPlanned) {
        suggestions.push(`Prioritise ${d.module.name} so this comes first.`);
        fix.prioritiseModuleId = d.module.id;
      }
      suggestions.push(`Reduce scope: about ${shortMinutes(shortfallMin)} won't fit, so start with the parts that count most.`);
    } else if (level === 'at-risk') {
      const found = simulate ? simulateFix(state, today, d, units) : null;
      if (found?.prioritise && d.module) {
        suggestions.push(`Prioritise ${d.module.name} (set it to high): then it is done by ${shortDay(d.dueDate)}.`);
        fix.prioritiseModuleId = d.module.id;
      }
      if (found?.extra) {
        suggestions.push(`${found.prioritise ? 'Or add' : 'Add'} ${shortMinutes(found.extra)} a day until ${shortDay(d.dueDate)}.`);
        fix.extraMinPerDay = found.extra;
      }
      if (!found?.prioritise && !found?.extra) {
        if (d.module && (d.module.priority ?? 2) < 3) {
          suggestions.push(`Prioritise ${d.module.name}: it fits only if this work comes first.`);
          fix.prioritiseModuleId = d.module.id;
        } else suggestions.push('It fits only if this work comes first: start it before other modules.');
      }
    } else if (level === 'tight' && modName) {
      suggestions.push(`Little slack: keep ${modName} going each day until ${shortDay(d.dueDate)}.`);
    }
    if (!workKnown && !overdue && requiredMin > EPS) suggestions.push('Add it as a sheet with an estimate to include its own work.');

    const r: DeadlineRisk = {
      id: d.id,
      title: d.title,
      dueDate: d.dueDate,
      confirmed: true,
      requiredMin: Math.round(requiredMin),
      availableMin: Math.round(availableMin),
      shortfallMin: Math.round(shortfallMin),
      level,
      suggestions,
      kind: d.kind,
      prereqMin: Math.round(prereqMin),
      prereqLectures: prereqUnits.length,
      itemMin: Math.round(itemMin),
      workKnown,
      competingMin: Math.round(competingMin),
      planFinish,
      detail,
    };
    if (d.module) r.moduleId = d.module.id;
    if (d.sheet) r.sheetId = d.sheet.id;
    if (d.event) r.eventId = d.event.id;
    if (d.url) r.url = d.url;
    if (fix.prioritiseModuleId || fix.extraMinPerDay) r.fix = fix;
    out.push(r);
  });

  out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  return out;
}

/* ---------------- fix simulation for at-risk deadlines ---------------- */

/** True if every unit of the deadline is fully planned within the days up to its due date. */
function fitsBy(state: AppState, today: ISODate, d: Deadline, units: Map<string, number>): boolean {
  const days = diffDays(today, d.dueDate) + 1;
  const p = buildPlan(state, today, { maxDays: Math.max(1, days) });
  const left = new Set((p.unscheduled ?? []).map((u) => `${u.kind}:${u.refId}`));
  for (const k of units.keys()) if (left.has(k)) return false;
  return true;
}

function withExtraTime(state: AppState, today: ISODate, until: ISODate, extra: number): AppState {
  const overrides = { ...state.availability.overrides };
  for (let x = today; diffDays(x, until) >= 0; x = addDays(x, 1)) {
    overrides[x] = capacityFor(x, state.availability.weekly, state.availability.overrides ?? {}) + extra;
  }
  return { ...state, availability: { ...state.availability, overrides } };
}

function simulateFix(state: AppState, today: ISODate, d: Deadline, units: Map<string, number>): { prioritise: boolean; extra?: number } {
  let prioritise = false;
  if (d.module && (d.module.priority ?? 2) < 3) {
    const s2 = { ...state, modules: state.modules.map((m) => (m.id === d.module!.id ? { ...m, priority: 3 as const } : m)) };
    prioritise = fitsBy(s2, today, d, units);
  }
  // Smallest daily top-up (on the base state) that makes it fit; bisection over a short ladder.
  const ladder = [15, 30, 45, 60, 90, 120];
  let lo = 0;
  let hi = ladder.length - 1;
  if (!fitsBy(withExtraTime(state, today, d.dueDate, ladder[hi]), today, d, units)) return { prioritise };
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fitsBy(withExtraTime(state, today, d.dueDate, ladder[mid]), today, d, units)) hi = mid;
    else lo = mid + 1;
  }
  return { prioritise, extra: ladder[hi] };
}
