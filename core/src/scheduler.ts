/**
 * Adaptive catch-up scheduler.
 *
 * The plan is a pure function of (state, today), worked out every time the dashboard renders, so
 * missed work automatically rolls forward and the plan always reflects what is actually left.
 * Once a plan has been shown it is kept (state.kept) and only what has to move does: see
 * replan.ts. What follows is how a plan is made from nothing.
 *
 * How a day is filled
 * -------------------
 * 0. Capacity. The weekly pattern, or that date's override, minus calendar busy time
 *    (availability.busy), never below 0. On a "minimum viable day" (state.mvd for today) the
 *    override is the user's real availability, so busy time is not taken off again.
 * 1. Pace. For each day we work out the share of the remaining work that day must carry
 *    to finish by the goal date (target minus buffer days), weighted by how much time is
 *    available that day. If that share fits inside the comfort bands' lower ends, the
 *    day gets the lower ends (finish early, keep slack). If it needs more, the day moves
 *    up through the bands. Only when even the upper ends are not enough does the day
 *    stretch towards the full available time. Past the goal date every day is used fully.
 * 2. Lectures. Modules are interleaved so they progress in proportion to what each has
 *    left (all modules finish around the same time), high-priority modules a bit faster,
 *    and modules with a problem sheet due soon get their lectures pulled forward.
 *    Lectures are kept whole unless a single one is longer than the day's lecture budget.
 * 3. Sheets. A sheet becomes available once every lecture up to its prerequisite
 *    (afterLecture) is done or planned (same day allowed, after the lecture). Earliest due
 *    date first, then the module that is furthest behind. Sheets are split into blocks of at
 *    least minChunkMin.
 * 4. Spill-over. Unused lecture budget flows to sheets and vice versa, so a day is
 *    never left half-empty just because one kind of work is blocked.
 *
 * Invariants (see core/test/invariants.test.ts): a day's new work never exceeds its capacity;
 * every unfinished item is either planned or listed in `unscheduled`; task ids are unique;
 * a sheet never comes before its prerequisite lectures; `feasible` is never true while
 * `shortfallMin` > 0.
 *
 * Work completed today stays in today's list (and counts against today's budget), so
 * ticking items off doesn't make the day refill itself.
 */
import type {
  AppState,
  ISODate,
  Lecture,
  Module,
  ModuleForecast,
  ModuleId,
  Plan,
  PlanDay,
  PlanOptions,
  PlanSettings,
  PlanTask,
  ProblemSheet,
  TaskKind,
  UnscheduledItem,
  Velocity,
  WeeklyMinutes,
} from './types';
import { addDays, diffDays, targetDateOf, weekday } from './dates';
import { isAhead, itemKey, keptPlanKey, replan, type ReplanItem } from './replan';
import { revisitMinutes } from './revisit';
import { computeVelocity, lectureDoneMin, lectureRemainingMin, sheetDoneMin, sheetRemainingMin } from './velocity';

const EPS = 0.5; // minutes
const PRIORITY_WEIGHT: Record<1 | 2 | 3, number> = { 1: 0.8, 2: 1, 3: 1.3 };
/** Max minutes one sheet takes per day when other sheets are also available (keeps days varied). */
const SHEET_DAILY_CAP = 150;
/** Smallest lecture block worth planning on its own, in minutes. */
const MIN_LECTURE_BLOCK = 20;
/** A deadline whose remaining work needs at least this share of the study time before it goes first (earliest due first). */
const URGENT_SHARE = 1 / 3;

interface LecWork {
  lecture: Lecture;
  module: Module;
  remaining: number;
  total: number; // minutes left when planning started (for fraction)
}

interface SheetWork {
  sheet: ProblemSheet;
  module: Module;
  remaining: number;
  total: number;
  /** Prerequisite lecture index within the module, clamped to the module's last lecture (0 = none). */
  after: number;
  order: number;
  /** Plan day on which the sheet became available (-1 = already available today). */
  unlockedAt: number | null;
  /** after / module's lecture count: older material sorts first among sheets available from the start. */
  depth: number;
}

interface ModState {
  module: Module;
  queue: LecWork[]; // remaining lectures in index order
  plannedLectureMin: number;
  remainingLectureMinAtStart: number;
  /** Every lecture of the module in index order. */
  order: { id: string; index: number }[];
  /** Lectures that are done, fully watched, without an estimate, or completely planned. */
  satisfied: Set<string>;
  ptr: number;
  /** Index of the first lecture that is not satisfied (Infinity when all are). Sheets with after < frontier are unlocked. */
  frontier: number;
  lastTaskDate: ISODate | null;
}

/**
 * Study minutes available on a date: the override if set, else the weekly pattern, minus
 * calendar busy minutes if given. Never negative.
 */
export function capacityFor(
  date: ISODate,
  weekly: WeeklyMinutes,
  overrides: Record<ISODate, number>,
  busy?: Record<ISODate, number>,
): number {
  const o = overrides?.[date];
  const w = weekly?.[weekday(date)];
  const base = typeof o === 'number' && Number.isFinite(o) ? o : typeof w === 'number' && Number.isFinite(w) ? w : 0;
  const b = busy?.[date];
  const minus = typeof b === 'number' && Number.isFinite(b) && b > 0 ? b : 0;
  return Math.max(0, base - minus);
}

/** Splits a PlanTask id (`${kind}:${refId}:${date}`) into its parts. refId may itself contain ':'. */
export function parsePlanTaskId(id: string): { kind: TaskKind; refId: string; date: ISODate } | null {
  const m = /^(lecture|sheet):(.+):(\d{4}-\d{2}-\d{2})$/.exec(id);
  return m ? { kind: m[1] as TaskKind, refId: m[2], date: m[3] } : null;
}

/** Minutes of today that went on parts of things ticked off (whole ones are in the plan's first day). */
export function partsDoneMin(state: Pick<AppState, 'doneParts'>, today: ISODate): Record<TaskKind, number> {
  const p = state.doneParts?.date === today ? state.doneParts : undefined;
  return { lecture: validMinutes(p?.lecture) ? p!.lecture : 0, sheet: validMinutes(p?.sheet) ? p!.sheet : 0 };
}

/** The local calendar date of a full timestamp (doneAt). */
export function isoDateOf(dt?: string): ISODate | undefined {
  if (!dt) return undefined;
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return dt.slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function round(x: number): number {
  return Math.round(x);
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}

const validMinutes = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
const idx = (l: Lecture) => (Number.isFinite(l.index) ? l.index : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The plan from today on. With a kept plan (state.kept) as little of it moves as possible; it is made afresh when
 * the settings behind it changed, when the caller asks "what if", or when keeping it would miss a deadline or the
 * target date that a fresh plan makes. One made for a later day (the clock was wrong) or with nothing in it still
 * ahead (weeks away) is not kept.
 */
export function buildPlan(state: AppState, today: ISODate, opts: PlanOptions = {}): Plan {
  const whatIf = opts.fresh || opts.settingsOverride || opts.weeklyOverride || opts.speedOverride;
  const keep = !whatIf && Array.isArray(state.kept?.items) && !isAhead(state.kept, today) && state.kept.key === keptPlanKey(state);
  const kept = keep ? layOut(state, today, opts, true) : null;
  const late = (p: Plan) => new Set(p.days.flatMap((d) => d.tasks.filter((t) => t.late).map((t) => t.refId))).size;
  if (kept?.feasible && !late(kept)) return kept;
  const fresh = layOut(state, today, opts, false)!;
  if (!kept) return fresh;
  const worse = late(kept) > late(fresh) || (fresh.feasible && !kept.feasible) || (kept.unscheduled?.length ?? 0) > (fresh.unscheduled?.length ?? 0);
  return worse ? fresh : kept;
}

/** Null only when `keep` is set and the kept plan cannot be carried on. */
function layOut(state: AppState, today: ISODate, opts: PlanOptions, keep: boolean): Plan | null {
  const settings: PlanSettings = { ...state.settings, ...(opts.settingsOverride ?? {}) };
  const weekly = opts.weeklyOverride ?? state.availability.weekly;
  const overrides = state.availability.overrides ?? {};
  const busy = state.availability.busy ?? {};
  const velocity: Record<ModuleId, Velocity> = opts.velocity ?? computeVelocity(state);
  const maxDays = Number.isFinite(opts.maxDays) && (opts.maxDays as number) > 0 ? Math.floor(opts.maxDays as number) : 180;
  const [L0, L1] = orderedBand(settings.lectureBand);
  const [S0, S1] = orderedBand(settings.sheetBand);

  const targetDate = targetDateOf(settings.startDate, settings.targetWeeks);
  const goalDate = maxDate(today, addDays(targetDate, -Math.max(0, settings.bufferDays || 0)));
  const warnings: string[] = [];
  if (diffDays(today, targetDate) < 0) warnings.push('Your target date has passed. Set a new target in Settings.');

  // A minimum viable day applies to today only; its override is real availability (busy time already counted).
  const mvd = state.mvd && state.mvd.date === today ? state.mvd : undefined;

  /* ---------------- capacity by day index (prefix sums) ---------------- */

  const horizon = Math.max(maxDays, diffDays(today, targetDate) + 1, diffDays(today, goalDate) + 1, 14);
  const caps: number[] = [];
  const busyMins: number[] = [];
  for (let i = 0; i < horizon; i++) {
    const date = addDays(today, i);
    const gross = capacityFor(date, weekly, overrides);
    const net = mvd && i === 0 ? gross : capacityFor(date, weekly, overrides, busy);
    caps.push(net);
    busyMins.push(gross - net);
  }
  // A short day is for what was picked for it, so nothing is taken off that one.
  const revisitMins = settings.countRevisit
    ? revisitMinutes(state, today, settings.countRevisit, mvd ? [0, ...caps.slice(1)] : caps, (id) => velocity[id]?.sheet ?? 1)
    : [];
  revisitMins.forEach((min, i) => (caps[i] -= min));
  const prefix: number[] = [0];
  for (const c of caps) prefix.push(prefix[prefix.length - 1] + c);
  // With no day long enough for the shortest block, the longest day is one: a little a day is still a plan.
  const minChunk = Math.max(10, Math.min(settings.minChunkMin || 30, Math.max(...caps) || Infinity));

  /** Capacity summed over day indexes [from, to], inclusive, clamped to the horizon. */
  const capSum = (from: number, to: number) => {
    const a = Math.max(0, from);
    const b = Math.min(caps.length - 1, to);
    return b < a ? 0 : prefix[b + 1] - prefix[a];
  };

  const modules = state.modules.filter((m) => !m.archived);
  const moduleById = new Map(modules.map((m) => [m.id, m]));
  const speedOf = (m: Module) => opts.speedOverride?.[m.id] ?? m.playbackSpeed;
  const vOf = (id: ModuleId) => velocity[id] ?? { lecture: 1, sheet: 1, samples: 0 };

  const lectures = dedupeById(state.lectures);
  const sheets = dedupeById(state.sheets);
  const duplicates = state.lectures.length - lectures.length + (state.sheets.length - sheets.length);
  if (duplicates > 0) warnings.push(`${plural(duplicates, 'duplicate item')} (same id) ignored. Check Modules for repeated imports.`);

  /* ---------------- remaining work ---------------- */

  const noEstimate: UnscheduledItem[] = [];
  const mods = new Map<ModuleId, ModState>();
  for (const m of modules) {
    const ls = lectures.filter((l) => l.moduleId === m.id).sort((a, b) => idx(a) - idx(b));
    const queue: LecWork[] = [];
    const satisfied = new Set<string>();
    for (const l of ls) {
      if (l.done) {
        satisfied.add(l.id);
        continue;
      }
      const r = validMinutes(l.durationMin) ? lectureRemainingMin(l, m, vOf(m.id).lecture, speedOf(m)) : NaN;
      if (!Number.isFinite(r)) {
        // No usable duration: reported, and it does not block the sheets after it.
        satisfied.add(l.id);
        noEstimate.push({ kind: 'lecture', refId: l.id, moduleId: m.id, title: l.title, remainingMin: 0, reason: 'no-estimate' });
        continue;
      }
      // A lecture that is not done but has nothing left (fully watched) still unlocks its sheets.
      if (r <= EPS) {
        satisfied.add(l.id);
        continue;
      }
      queue.push({ lecture: l, module: m, remaining: r, total: r });
    }
    const ms: ModState = {
      module: m,
      queue,
      plannedLectureMin: 0,
      remainingLectureMinAtStart: queue.reduce((a, w) => a + w.remaining, 0),
      order: ls.map((l) => ({ id: l.id, index: idx(l) })),
      satisfied,
      ptr: 0,
      frontier: 0,
      lastTaskDate: null,
    };
    advance(ms);
    mods.set(m.id, ms);
  }

  const lastIndexOf = (moduleId: ModuleId) =>
    lectures.filter((l) => l.moduleId === moduleId).reduce((mx, l) => Math.max(mx, idx(l)), 0);

  let order = 0;
  const sheetsLeft: SheetWork[] = [];
  for (const s of sheets) {
    const m = moduleById.get(s.moduleId);
    if (!m || s.done) continue;
    if (!validMinutes(s.estMin)) {
      noEstimate.push({ kind: 'sheet', refId: s.id, moduleId: m.id, title: s.title, remainingMin: 0, reason: 'no-estimate' });
      continue;
    }
    const r = sheetRemainingMin(s, vOf(m.id).sheet);
    if (!(r > EPS)) continue; // nothing left, just not ticked
    const last = lastIndexOf(m.id);
    const after = Math.max(0, Math.min(Number.isFinite(s.afterLecture) ? (s.afterLecture as number) : 0, last));
    sheetsLeft.push({ sheet: s, module: m, remaining: r, total: r, after, order: order++, unlockedAt: null, depth: last > 0 ? after / last : 0 });
  }
  for (const w of sheetsLeft) if (isUnlocked(w, mods)) w.unlockedAt = -1;

  if (noEstimate.length > 0) {
    warnings.push(`${plural(noEstimate.length, 'item')} ${noEstimate.length === 1 ? 'has' : 'have'} no time estimate, so ${noEstimate.length === 1 ? 'it is' : 'they are'} not planned. Add a duration in Modules.`);
  }

  const remainingLectureMin = [...mods.values()].reduce((a, ms) => a + ms.remainingLectureMinAtStart, 0);
  const remainingSheetMin = sheetsLeft.reduce((a, w) => a + w.remaining, 0);
  const remainingMin = remainingLectureMin + remainingSheetMin;

  /* ---------------- capacity ---------------- */

  const targetIdx = diffDays(today, targetDate);
  const goalIdx = diffDays(today, goalDate);
  const capToTarget = capSum(0, targetIdx);
  if (capSum(0, 13) === 0 && remainingMin > 0) {
    warnings.push('No study time is set for the next two weeks. Add hours in Settings.');
  }

  /* ---------------- today's completed work stays on today ---------------- */

  const day0Done: PlanTask[] = [];
  for (const l of lectures) {
    const m = moduleById.get(l.moduleId);
    if (!m || !l.done || isoDateOf(l.doneAt) !== today) continue;
    const min = lectureDoneMin(l, m, vOf(m.id).lecture, speedOf(m));
    if (min !== null) day0Done.push(task(today, 'lecture', l.id, m.id, l.title, min, 1, false, l.url));
  }
  for (const s of sheets) {
    const m = moduleById.get(s.moduleId);
    if (!m || !s.done || isoDateOf(s.doneAt) !== today) continue;
    day0Done.push(task(today, 'sheet', s.id, m.id, s.title, sheetDoneMin(s, vOf(m.id).sheet), 1, false, s.url));
  }

  const parts = partsDoneMin(state, today);

  /* ---------------- pinned tasks (minimum viable day) ---------------- */

  const pins = (mvd?.taskIds ?? []).map(parsePlanTaskId).filter((p): p is NonNullable<typeof p> => !!p);
  const lectureById = new Map(lectures.map((l) => [l.id, l]));

  /* ---------------- blocks carried over from the kept plan ---------------- */

  const given = keep ? carryOver() : new Map<number, { kind: TaskKind; refId: string; min: number }[]>();
  if (!given) return null;

  /* ---------------- day loop ---------------- */

  const sheetsPlanned = new Map<ModuleId, number>();
  const dayIndexOf = (date: ISODate) => diffDays(today, date);
  const days: PlanDay[] = [];
  let lecLeft = remainingLectureMin;
  let sheetLeft = remainingSheetMin;
  let scheduledAfterTarget = 0;
  let stuck = false;
  const lateSheets = new Set<string>();

  for (let i = 0; i < maxDays; i++) {
    const date = addDays(today, i);
    const cap = caps[i];
    const overTarget = diffDays(targetDate, date) > 0;
    const day: PlanDay = { date, tasks: [], lectureMin: 0, sheetMin: 0, capacityMin: cap, overTarget };
    if (busyMins[i] > 0) day.busyMin = round(busyMins[i]);
    if (revisitMins[i] >= 1) day.revisitMin = round(revisitMins[i]);

    let usedL = i === 0 ? parts.lecture : 0;
    let usedS = i === 0 ? parts.sheet : 0;
    if (i === 0) {
      for (const t of day0Done) {
        day.tasks.push(t);
        if (t.kind === 'lecture') usedL += t.minutes;
        else usedS += t.minutes;
      }
    }

    if (lecLeft + sheetLeft <= EPS) {
      if (day.tasks.length) {
        finalizeDay(day, isDoneTask, keep);
        days.push(day);
      }
      break;
    }

    if (given.has(i)) {
      const doneToday = usedL + usedS;
      for (const b of given.get(i)!) {
        if (b.kind === 'lecture') {
          const ms = mods.get(lectureById.get(b.refId)!.moduleId)!;
          if (ms.queue[0]?.lecture.id !== b.refId) return null;
          placeLecture(day, ms, ms.queue[0], Math.min(b.min, ms.queue[0].remaining), date);
          usedL += b.min;
        } else {
          placeSheet(day, sheetsLeft.find((w) => w.sheet.id === b.refId)!, b.min, date, lateSheets);
          usedS += b.min;
        }
      }
      // A kept day may be a few minutes over (replan.ts, overBy). Show what fits.
      const fits = Math.min(1, (cap - doneToday) / Math.max(EPS, usedL + usedS - doneToday));
      if (fits < 1) for (const t of day.tasks) if (!isDoneTask(t)) t.minutes *= Math.max(0, fits);
      countLeft();
      if (overTarget) scheduledAfterTarget += usedL + usedS - doneToday;
    } else if (cap > 0 && !keep) {
      const doneToday = usedL + usedS;

      // 0. Minimum viable day: the chosen tasks go first, in the chosen order.
      if (i === 0 && pins.length) {
        const [pl, ps] = placePinned(day, date, cap - usedL - usedS);
        usedL += pl;
        usedS += ps;
      }

      // 1. Pace for the day.
      const capRest = capSum(i, goalIdx);
      const need = i <= goalIdx && capRest > 0 ? ((lecLeft + sheetLeft) * cap) / capRest : Infinity;
      let [tL, tS] = dayTargets(need, L0, L1, S0, S1, lecLeft, sheetLeft);
      // Work for sheets that are due keeps pace even if that is more than the usual band.
      const [dl, ds] = deadlinePace(i, cap);
      const wantL = Math.max(tL, dl);
      const wantS = Math.max(tS, ds);
      if (wantL + wantS <= cap) {
        tL = wantL;
        tS = wantS;
      } else if (dl + ds >= cap) {
        // Never plan beyond what is available.
        const k = cap / Math.max(EPS, dl + ds);
        tL = dl * k;
        tS = ds * k;
      } else {
        // Keep the deadline pace, trim the rest.
        const k = (cap - dl - ds) / (wantL - dl + (wantS - ds));
        tL = dl + (wantL - dl) * k;
        tS = ds + (wantS - ds) * k;
      }
      const dayBudget = tL + tS;

      // 2. Lectures up to the lecture target.
      usedL += fillLectures(day, date, tL - usedL, cap - usedL - usedS, minChunk);

      // 3. Sheets up to the sheet target, plus any lecture budget left unused.
      const sheetBudget = Math.max(0, dayBudget - usedL - usedS);
      const capLeft = cap - usedL - usedS;
      usedS += fillSheets(day, date, Math.min(sheetBudget, capLeft), capLeft, minChunk, lateSheets);

      // 4. Sheet budget left unused (blocked or exhausted) flows back to lectures.
      const spare = Math.min(dayBudget, cap) - usedL - usedS;
      if (spare >= minChunk) {
        usedL += fillLectures(day, date, spare, cap - usedL - usedS, minChunk);
        // ...which may unlock more sheets.
        const spare2 = Math.min(dayBudget, cap) - usedL - usedS;
        if (spare2 >= minChunk) usedS += fillSheets(day, date, spare2, cap - usedL - usedS, minChunk, lateSheets);
      }

      const newWork = usedL + usedS - doneToday;
      countLeft();
      if (overTarget) scheduledAfterTarget += newWork;
    }

    finalizeDay(day, isDoneTask, keep);
    days.push(day);

    // Stuck: sheets remain but can never unlock and no lectures are left to plan.
    if (lecLeft <= EPS && sheetLeft > EPS && !sheetsLeft.some((w) => w.remaining > EPS && isUnlocked(w, mods))) {
      warnings.push('Some sheets depend on lectures that are not in your modules. Check their "after lecture" setting.');
      stuck = true;
      break;
    }
  }

  // Drop trailing empty days (after the last task), keep empty days in between (days off).
  while (days.length > 1 && days[days.length - 1].tasks.length === 0) days.pop();

  const lastTaskDay = [...days].reverse().find((d) => d.tasks.some((t) => !isDoneTask(t)));
  const finished = lecLeft + sheetLeft <= EPS;
  const finishDate = finished ? (lastTaskDay?.date ?? null) : null;
  if (!finished && remainingMin > EPS && !stuck) {
    warnings.push(`At the current pace not everything fits in the next ${maxDays} days.`);
  }
  if (!finished) scheduledAfterTarget += lecLeft + sheetLeft;

  const feasible = finished ? !finishDate || diffDays(finishDate, targetDate) >= 0 : false;
  // Never report "infeasible" with a zero shortfall (or the reverse).
  const shortfallMin = feasible ? 0 : Math.max(1, round(scheduledAfterTarget));
  const studyDaysToTarget = countDays(0, targetIdx);
  const extraMinPerDayNeeded = feasible
    ? 0
    : Math.ceil(shortfallMin / Math.max(1, studyDaysToTarget || Math.max(1, targetIdx + 1)));

  if (lateSheets.size > 0) {
    const names = [...lateSheets].slice(0, 2).join(', ');
    warnings.push(
      lateSheets.size === 1
        ? `${names} is planned after its due date.`
        : `${lateSheets.size} sheets are planned after their due dates (${names}${lateSheets.size > 2 ? ', …' : ''}).`,
    );
  }

  /* ---------------- unscheduled work ---------------- */

  const unscheduled: UnscheduledItem[] = [];
  const leftReason: UnscheduledItem['reason'] = capSum(0, maxDays - 1) <= 0 ? 'no-capacity' : 'horizon';
  for (const ms of mods.values()) {
    for (const w of ms.queue) {
      if (w.remaining <= EPS) continue;
      unscheduled.push({ kind: 'lecture', refId: w.lecture.id, moduleId: ms.module.id, title: w.lecture.title, remainingMin: Math.max(1, round(w.remaining)), reason: leftReason });
    }
  }
  for (const w of sheetsLeft) {
    if (w.remaining <= EPS) continue;
    const reason = stuck && !isUnlocked(w, mods) ? 'blocked' : leftReason;
    unscheduled.push({ kind: 'sheet', refId: w.sheet.id, moduleId: w.module.id, title: w.sheet.title, remainingMin: Math.max(1, round(w.remaining)), reason });
  }
  unscheduled.push(...noEstimate);

  /* ---------------- per-module forecast ---------------- */

  const forecasts: ModuleForecast[] = modules.map((m) => {
    const ls = lectures.filter((l) => l.moduleId === m.id);
    const ss = sheets.filter((s) => s.moduleId === m.id);
    const ms = mods.get(m.id)!;
    const left = ls.filter((l) => !l.done);
    const unplanned =
      ms.queue.reduce((a, w) => a + w.remaining, 0) +
      sheetsLeft.filter((w) => w.module.id === m.id).reduce((a, w) => a + w.remaining, 0);
    return {
      moduleId: m.id,
      totalLectures: ls.length,
      doneLectures: ls.length - left.length,
      remainingLectures: left.length,
      remainingLectureMin: round(ms.remainingLectureMinAtStart),
      totalSheets: ss.length,
      doneSheets: ss.filter((s) => s.done).length,
      // The two always add up to the rounded whole, so no page is a minute out.
      remainingSheetMin: round(ms.remainingLectureMinAtStart + sheetsLeft.filter((w) => w.module.id === m.id).reduce((a, w) => a + w.total, 0)) - round(ms.remainingLectureMinAtStart),
      finishDate: ms.lastTaskDate,
      // On track only if all of the module's work is planned and lands by the target.
      onTrack: unplanned > EPS ? false : ms.lastTaskDate === null ? true : diffDays(ms.lastTaskDate, targetDate) >= 0,
    };
  });

  // Time already used today is not time left: ticking work off as planned must not look like more slack.
  const usedToday = parts.lecture + parts.sheet + day0Done.reduce((n, t) => n + t.minutes, 0);
  const capLeft = Math.max(0, capToTarget - Math.min(caps[0] ?? 0, usedToday));

  return {
    generatedFor: today,
    targetDate,
    finishDate,
    feasible,
    shortfallMin,
    extraMinPerDayNeeded,
    days,
    modules: forecasts,
    totals: {
      remainingMin: round(remainingMin),
      remainingLectureMin: round(remainingLectureMin),
      remainingSheetMin: round(remainingMin) - round(remainingLectureMin),
      capacityToTargetMin: round(capLeft),
    },
    loadFactor: capLeft > 0 ? remainingMin / capLeft : remainingMin > 0 ? 99 : 0,
    warnings,
    unscheduled,
  };

  /* ---------------- helpers that need closure state ---------------- */

  /** An item within EPS of done counts as done: otherwise the crumbs of several items add up to "work left" that
   * nothing can plan, and a plan that fits is called impossible. */
  function countLeft() {
    const left = (w: { remaining: number }) => (w.remaining > EPS ? w.remaining : 0);
    lecLeft = [...mods.values()].reduce((a, ms) => a + ms.queue.reduce((b, w) => b + left(w), 0), 0);
    sheetLeft = sheetsLeft.reduce((a, w) => a + left(w), 0);
  }

  /** The kept plan with room found for what was missed (core/replan.ts), by day number, in the order to place it. */
  function carryOver(): Map<number, { kind: TaskKind; refId: string; min: number }[]> | null {
    const items: ReplanItem[] = [
      ...[...mods.values()].flatMap((ms) => ms.queue.map((w, n) => ({ kind: 'lecture' as const, refId: w.lecture.id, moduleId: ms.module.id, min: w.remaining, index: idx(w.lecture) + n * 1e-6 }))),
      ...sheetsLeft.map((w) => ({
        kind: 'sheet' as const,
        refId: w.sheet.id,
        moduleId: w.module.id,
        min: w.remaining,
        index: w.after + 1e-3,
        due: w.sheet.dueDate ? diffDays(today, w.sheet.dueDate) : undefined,
      })),
    ];
    const free = [...caps];
    free[0] = Math.max(0, free[0] - parts.lecture - parts.sheet - day0Done.reduce((n, t) => n + t.minutes, 0));
    let kept = state.kept!.items.map(([key, date, min]) => ({ key, day: diffDays(today, date), min })).filter((b) => Number.isInteger(b.day) && b.min > 0);
    // After weeks away none of it is still ahead, so there is nothing to keep: make a plan at the usual pace again.
    const open = new Set(items.map((i) => itemKey(i.kind, i.refId)));
    if (!kept.some((b) => b.day >= 0 && open.has(b.key))) return null;
    if (mvd) {
      // Today is what was chosen for the short day; the rest of today's work has to find another one.
      let left = free[0];
      const chosen = pins.flatMap((p) => {
        const i = items.find((x) => x.kind === p.kind && x.refId === p.refId);
        const min = i ? Math.min(i.min, left) : 0;
        left -= min;
        return min > EPS ? [{ key: itemKey(p.kind, p.refId), day: 0, min }] : [];
      });
      kept = [...chosen, ...kept.filter((b) => b.day !== 0)];
      free[0] -= left;
    }
    const blocks = replan({ items, caps: free, kept, minChunk });
    if (!blocks) return null;
    const out = new Map<number, { kind: TaskKind; refId: string; min: number }[]>();
    // The order of the day stays as it was shown. A lecture that joins goes before the next ones of its module.
    const shownAt = new Map(kept.map((b, n) => [`${b.key} ${b.day}`, n]));
    const at = new Map(blocks.map((b) => [b, shownAt.get(`${itemKey(b.item.kind, b.item.refId)} ${b.day}`) ?? kept.length]));
    for (const b of blocks) {
      if (b.item.kind !== 'lecture') continue;
      for (const c of blocks) if (c.day === b.day && c.item.kind === 'lecture' && c.item.moduleId === b.item.moduleId && c.item.index > b.item.index) at.set(b, Math.min(at.get(b)!, at.get(c)!));
    }
    blocks.sort((a, b) => a.day - b.day || Number(a.item.kind === 'sheet') - Number(b.item.kind === 'sheet') || at.get(a)! - at.get(b)! || a.item.index - b.item.index);
    for (const b of blocks) out.set(b.day, [...(out.get(b.day) ?? []), { kind: b.item.kind, refId: b.item.refId, min: b.min }]);
    return out;
  }

  function countDays(from: number, to: number): number {
    let c = 0;
    for (let i = Math.max(0, from); i <= Math.min(caps.length - 1, to); i++) if (caps[i] > 0) c++;
    return c;
  }

  function isDoneTask(t: PlanTask): boolean {
    if (t.kind === 'lecture') return !!lectureById.get(t.refId)?.done;
    return !!sheets.find((s) => s.id === t.refId)?.done;
  }

  /** Put `minutes` of a lecture on the day (merging with an existing block of it), unlocking sheets when it completes. */
  function placeLecture(day: PlanDay, ms: ModState, w: LecWork, minutes: number, date: ISODate) {
    const fraction = w.total > 0 ? minutes / w.total : 1;
    const existing = day.tasks.find((t) => t.kind === 'lecture' && t.refId === w.lecture.id);
    if (existing) {
      const startRem = w.remaining + existing.minutes;
      existing.minutes += minutes;
      existing.fraction += fraction;
      w.remaining -= minutes;
      existing.isPartial = startRem < w.total - EPS || w.remaining > EPS;
    } else {
      const partial = minutes < w.remaining - EPS || w.remaining < w.total - EPS;
      day.tasks.push(task(date, 'lecture', w.lecture.id, ms.module.id, w.lecture.title, minutes, fraction, partial, w.lecture.url));
      w.remaining -= minutes;
    }
    ms.plannedLectureMin += minutes;
    ms.lastTaskDate = date;
    if (w.remaining <= EPS) {
      ms.queue.shift();
      ms.satisfied.add(w.lecture.id);
      advance(ms);
      for (const sw of sheetsLeft) {
        if (sw.unlockedAt === null && sw.module.id === ms.module.id && isUnlocked(sw, mods)) sw.unlockedAt = dayIndexOf(date);
      }
    }
  }

  /** Put `minutes` of a sheet on the day (merging with an existing block of it). */
  function placeSheet(day: PlanDay, w: SheetWork, minutes: number, date: ISODate, late: Set<string>) {
    const isLate = !!w.sheet.dueDate && diffDays(w.sheet.dueDate, date) > 0;
    if (isLate) late.add(w.sheet.title + ` (${w.module.name})`);
    const fraction = w.total > 0 ? minutes / w.total : 1;
    const existing = day.tasks.find((t) => t.kind === 'sheet' && t.refId === w.sheet.id);
    if (existing) {
      const startRem = w.remaining + existing.minutes;
      existing.minutes += minutes;
      existing.fraction += fraction;
      w.remaining -= minutes;
      existing.isPartial = startRem < w.total - EPS || w.remaining > EPS;
    } else {
      const partial = minutes < w.remaining - EPS || w.remaining < w.total - EPS;
      const t = task(date, 'sheet', w.sheet.id, w.module.id, w.sheet.title, minutes, fraction, partial, w.sheet.url);
      if (isLate) t.late = true;
      day.tasks.push(t);
      w.remaining -= minutes;
    }
    sheetsPlanned.set(w.module.id, (sheetsPlanned.get(w.module.id) ?? 0) + minutes);
    const ms = mods.get(w.module.id);
    if (ms) ms.lastTaskDate = date;
  }

  /**
   * Minimum viable day: place the chosen tasks in order. A task that does not fit whole gets the
   * rest of the day if that is a worthwhile block; then placing stops (no skipping ahead to
   * smaller, easier tasks). Tasks that are done or no longer next in line are skipped.
   */
  function placePinned(day: PlanDay, date: ISODate, capLeft: number): [number, number] {
    let left = capLeft;
    let l = 0;
    let s = 0;
    for (const p of pins) {
      if (left < 1) break;
      if (p.kind === 'lecture') {
        const lec = lectureById.get(p.refId);
        const ms = lec ? mods.get(lec.moduleId) : undefined;
        const w = ms?.queue[0];
        if (!ms || !w || w.lecture.id !== p.refId) continue;
        const minutes = Math.min(w.remaining, left);
        if (minutes < Math.min(MIN_LECTURE_BLOCK, w.remaining) - EPS) break;
        placeLecture(day, ms, w, minutes, date);
        left -= minutes;
        l += minutes;
        if (w.remaining > EPS) break;
      } else {
        const w = sheetsLeft.find((x) => x.sheet.id === p.refId);
        if (!w || w.remaining <= EPS || !isUnlocked(w, mods)) continue;
        const minutes = Math.min(w.remaining, left);
        if (minutes < Math.min(minChunk, w.remaining) - EPS) break;
        placeSheet(day, w, minutes, date, lateSheets);
        left -= minutes;
        s += minutes;
        if (w.remaining > EPS) break;
      }
    }
    return [l, s];
  }

  function fillLectures(day: PlanDay, date: ISODate, budget: number, capLeft: number, minChunk: number): number {
    let used = 0;
    for (let guard = 0; guard < 500; guard++) {
      const room = budget - used;
      const hard = capLeft - used; // capacity is a hard limit
      if (room < Math.min(minChunk, MIN_LECTURE_BLOCK) || hard < EPS) break;
      const ms = pickModule(date);
      if (!ms) break;
      const w = ms.queue[0];
      let minutes: number;
      if (w.remaining <= room + w.remaining / 2 && w.remaining <= hard) {
        // Whole lecture fits (allowing it to run up to half over the lecture target, never over capacity).
        if (w.remaining > room && used > 0 && w.remaining - room > room) break;
        minutes = w.remaining;
      } else if (w.remaining > room && room >= minChunk && w.remaining > budget) {
        // A single lecture longer than the whole budget: split it.
        minutes = Math.min(room, hard);
      } else {
        break;
      }
      if (minutes < EPS) break;
      placeLecture(day, ms, w, minutes, date);
      used += minutes;
    }
    return used;
  }

  function fillSheets(day: PlanDay, date: ISODate, budget: number, hardLeft: number, minChunk: number, late: Set<string>): number {
    let used = 0;
    const usedToday = new Map<string, number>();
    for (const t of day.tasks) if (t.kind === 'sheet') usedToday.set(t.refId, (usedToday.get(t.refId) ?? 0) + t.minutes);
    // A sheet due soon that needs a large share of the time left is not held to the per-sheet daily cap.
    const i = dayIndexOf(date);
    const urgentSheet = (w: SheetWork) => {
      const d = w.sheet.dueDate ? dayIndexOf(w.sheet.dueDate) : NaN;
      if (!Number.isFinite(d) || d < i) return false;
      const room = capSum(i, d);
      return room <= 0 || w.remaining / room >= URGENT_SHARE;
    };
    for (let guard = 0; guard < 500; guard++) {
      const room = budget - used;
      if (room < Math.min(minChunk, 20)) break;
      const eligible = sheetsLeft.filter((w) => w.remaining > EPS && isUnlocked(w, mods));
      if (eligible.length === 0) break;
      eligible.sort(
        (a, b) =>
          dueKey(a) - dueKey(b) ||
          (a.unlockedAt ?? 0) - (b.unlockedAt ?? 0) ||
          a.depth - b.depth ||
          (sheetsPlanned.get(a.module.id) ?? 0) - (sheetsPlanned.get(b.module.id) ?? 0) ||
          a.order - b.order,
      );
      // Prefer a sheet that hasn't hit today's per-sheet cap.
      const pick =
        eligible.find((w) => (usedToday.get(w.sheet.id) ?? 0) < SHEET_DAILY_CAP || urgentSheet(w)) ??
        (eligible.length === 1 ? eligible[0] : undefined);
      if (!pick) break;
      const already = usedToday.get(pick.sheet.id) ?? 0;
      const capForThis = eligible.length > 1 && !urgentSheet(pick) ? Math.max(minChunk, SHEET_DAILY_CAP - already) : Infinity;
      let minutes = Math.min(pick.remaining, room, capForThis);
      // Don't leave a sliver behind: finish the sheet if the rest is smaller than a chunk (and still fits the day).
      if (
        pick.remaining - minutes < minChunk &&
        pick.remaining - minutes > EPS &&
        pick.remaining <= room + minChunk / 2 &&
        pick.remaining <= hardLeft - used
      ) {
        minutes = pick.remaining;
      }
      if (minutes < Math.min(minChunk, pick.remaining) - EPS) break;
      placeSheet(day, pick, minutes, date, late);
      used += minutes;
      usedToday.set(pick.sheet.id, already + minutes);
    }
    return used;
  }

  /** Unfinished sheets with a due date from day `i` on, earliest first, with the prerequisite lecture minutes still to plan. */
  function dueChains(i: number): { w: SheetWork; dueIdx: number; lec: number }[] {
    const out: { w: SheetWork; dueIdx: number; lec: number }[] = [];
    const counted = new Map<ModuleId, number>();
    const due = sheetsLeft
      .map((w) => ({ w, dueIdx: w.sheet.dueDate ? dayIndexOf(w.sheet.dueDate) : NaN }))
      .filter((x) => x.w.remaining > EPS && Number.isFinite(x.dueIdx) && x.dueIdx >= i)
      .sort((a, b) => a.dueIdx - b.dueIdx || a.w.order - b.w.order);
    for (const { w, dueIdx } of due) {
      const ms = mods.get(w.module.id);
      let lec = 0;
      if (ms && w.after >= ms.frontier) {
        const from = counted.get(ms.module.id) ?? -Infinity;
        for (const q of ms.queue) if (idx(q.lecture) <= w.after && idx(q.lecture) > from) lec += q.remaining;
        counted.set(ms.module.id, Math.max(from, w.after));
      }
      out.push({ w, dueIdx, lec });
    }
    return out;
  }

  /** Lecture and sheet minutes needed on day `i` so that every due sheet (and its lectures) is done by its date. */
  function deadlinePace(i: number, cap: number): [number, number] {
    let l = 0;
    let s = 0;
    let before = 0; // work of earlier deadlines competes for the same days
    for (const { w, dueIdx, lec } of dueChains(i)) {
      before += lec + w.remaining;
      const room = capSum(i, dueIdx);
      if (room <= 0) continue;
      const share = Math.min(1, before / room) * cap;
      const work = lec + w.remaining;
      if (work <= EPS) continue;
      l = Math.max(l, (share * lec) / work);
      s = Math.max(s, (share * w.remaining) / work);
    }
    return [l, s];
  }

  function pickModule(date: ISODate): ModState | null {
    let best: ModState | null = null;
    let bestKey = Infinity;
    const i = dayIndexOf(date);
    // Modules whose due sheet needs a large share of the time left go first, earliest due first.
    const urgent = new Map<ModuleId, number>();
    let before = 0;
    for (const { w, dueIdx, lec } of dueChains(i)) {
      before += lec + w.remaining;
      const room = capSum(i, dueIdx);
      if (lec > EPS && !urgent.has(w.module.id) && (room <= 0 || before / room >= URGENT_SHARE)) urgent.set(w.module.id, dueIdx);
    }
    for (const ms of mods.values()) {
      if (ms.queue.length === 0) continue;
      const next = ms.queue[0].remaining;
      const denom = Math.max(1, ms.remainingLectureMinAtStart) * PRIORITY_WEIGHT[ms.module.priority ?? 2];
      let key = (ms.plannedLectureMin + next / 2) / denom;
      // Pull lectures forward when a sheet that needs them is due soon.
      const due = sheetsLeft
        .filter((w) => w.module.id === ms.module.id && w.remaining > EPS && w.sheet.dueDate && w.after >= ms.frontier)
        .map((w) => diffDays(date, w.sheet.dueDate as string))
        .sort((a, b) => a - b)[0];
      if (due !== undefined && due <= 10) key *= Math.max(0.05, (due + 1) / 11);
      const u = urgent.get(ms.module.id);
      if (u !== undefined) key = -1e6 + u * 1e3 + key;
      if (key < bestKey - 1e-9 || (Math.abs(key - bestKey) < 1e-9 && best && ms.module.id < best.module.id)) {
        best = ms;
        bestKey = key;
      }
    }
    return best;
  }
}

/* ------------------------------------------------------------------ */

function advance(ms: ModState) {
  while (ms.ptr < ms.order.length && ms.satisfied.has(ms.order[ms.ptr].id)) ms.ptr++;
  ms.frontier = ms.ptr < ms.order.length ? ms.order[ms.ptr].index : Infinity;
}

function isUnlocked(w: SheetWork, mods: Map<ModuleId, ModState>): boolean {
  if (w.after <= 0) return true;
  const ms = mods.get(w.module.id);
  if (!ms) return true;
  return w.after < ms.frontier;
}

function dueKey(w: SheetWork): number {
  // Sheets with a due date first, earliest first; undated sheets after.
  const t = w.sheet.dueDate ? Date.parse(w.sheet.dueDate) : NaN;
  return Number.isFinite(t) ? t / 86_400_000 : 1e9;
}

function dayTargets(
  need: number,
  L0: number,
  L1: number,
  S0: number,
  S1: number,
  lecLeft: number,
  sheetLeft: number,
): [number, number] {
  const lo = L0 + S0;
  const hi = L1 + S1;
  if (need <= lo) return [L0, S0];
  if (need <= hi) {
    const t = hi > lo ? (need - lo) / (hi - lo) : 1;
    return [L0 + t * (L1 - L0), S0 + t * (S1 - S0)];
  }
  // Stretch beyond the comfort bands, in proportion to what is left of each kind.
  const extra = Number.isFinite(need) ? need - hi : 24 * 60;
  const total = lecLeft + sheetLeft;
  const fl = total > 0 ? lecLeft / total : 0.5;
  return [L1 + extra * fl, S1 + extra * (1 - fl)];
}

function finalizeDay(day: PlanDay, isDone: (t: PlanTask) => boolean, keep: boolean) {
  // Read like a real day: lectures first, grouped by module in first-appearance order, then sheets. Finished work goes
  // ahead of it all. A new day carries on with the module just worked on; a kept one stays in the order it was shown.
  const done = new Set(day.tasks.filter(isDone));
  const firstSeen = new Map<string, number>();
  day.tasks.forEach((t, i) => {
    const k = `${t.kind}:${t.moduleId}`;
    if (!(keep && done.has(t)) && !firstSeen.has(k)) firstSeen.set(k, i);
  });
  const pos = new Map(day.tasks.map((t, i) => [t, i]));
  const group = (t: PlanTask) => (done.has(t) ? -1 : firstSeen.get(`${t.kind}:${t.moduleId}`)!);
  day.tasks.sort(
    (a, b) =>
      Number(done.has(b)) - Number(done.has(a)) ||
      (a.kind === b.kind ? 0 : a.kind === 'lecture' ? -1 : 1) ||
      group(a) - group(b) ||
      pos.get(a)! - pos.get(b)!,
  );
  const raw = day.tasks.map((t) => t.minutes);
  for (const t of day.tasks) {
    t.minutes = Math.max(1, Math.round(t.minutes));
    t.fraction = Math.min(1, Math.round(t.fraction * 1000) / 1000);
  }
  // Whole minutes must not add up to more than the day has (e.g. three 20.4-minute blocks in 61).
  const cap = Math.floor(day.capacityMin + 1e-9);
  let excess = day.tasks.reduce((a, t) => a + t.minutes, 0) - cap;
  if (excess > 0 && raw.reduce((a, b) => a + b, 0) <= day.capacityMin + EPS) {
    const ups = day.tasks
      .map((t, i) => ({ t, up: t.minutes - raw[i] }))
      .filter((x) => x.up > 0 && x.t.minutes > 1)
      .sort((a, b) => b.up - a.up);
    for (const x of ups) {
      if (excess <= 0) break;
      x.t.minutes -= 1;
      excess--;
    }
  }
  day.lectureMin = day.tasks.filter((t) => t.kind === 'lecture').reduce((a, t) => a + t.minutes, 0);
  day.sheetMin = day.tasks.filter((t) => t.kind === 'sheet').reduce((a, t) => a + t.minutes, 0);
}

function task(
  date: ISODate,
  kind: 'lecture' | 'sheet',
  refId: string,
  moduleId: ModuleId,
  title: string,
  minutes: number,
  fraction: number,
  isPartial: boolean,
  url?: string,
): PlanTask {
  const t: PlanTask = { id: `${kind}:${refId}:${date}`, date, kind, refId, moduleId, title, minutes, fraction, isPartial };
  if (url) t.url = url;
  return t;
}

function orderedBand(b: [number, number]): [number, number] {
  const lo = Math.max(0, Math.min(b[0], b[1]) || 0);
  const hi = Math.max(lo, b[0] || 0, b[1] || 0);
  return [lo, hi];
}

function maxDate(a: ISODate, b: ISODate): ISODate {
  return diffDays(a, b) >= 0 ? b : a;
}

/** Capacity summed over [from, to], inclusive (0 if to < from). Pass `busy` to subtract calendar time. */
export function sumCapacity(
  from: ISODate,
  to: ISODate,
  weekly: WeeklyMinutes,
  overrides: Record<ISODate, number>,
  busy?: Record<ISODate, number>,
): number {
  const n = diffDays(from, to);
  let total = 0;
  for (let i = 0; i <= n; i++) total += capacityFor(addDays(from, i), weekly, overrides, busy);
  return total;
}
