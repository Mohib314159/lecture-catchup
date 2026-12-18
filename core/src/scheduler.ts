/**
 * Adaptive catch-up scheduler.
 *
 * The plan is a pure function of (state, today). It is rebuilt from scratch every time the
 * dashboard renders, so missed work automatically rolls forward and the plan always
 * reflects what is actually left.
 *
 * How a day is filled
 * -------------------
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
 * 3. Sheets. A sheet becomes available once its prerequisite lecture is planned (same
 *    day allowed, after the lecture). Earliest due date first, then the module that is
 *    furthest behind. Sheets are split into blocks of at least minChunkMin.
 * 4. Spill-over. Unused lecture budget flows to sheets and vice versa, so a day is
 *    never left half-empty just because one kind of work is blocked.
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
  Velocity,
  WeeklyMinutes,
} from './types';
import { addDays, diffDays, targetDateOf, weekday } from './dates';
import { computeVelocity, lectureBaseMin, lectureRemainingMin, sheetRemainingMin } from './velocity';

const EPS = 0.5; // minutes
const PRIORITY_WEIGHT: Record<1 | 2 | 3, number> = { 1: 0.8, 2: 1, 3: 1.3 };
/** Max minutes one sheet takes per day when other sheets are also available (keeps days varied). */
const SHEET_DAILY_CAP = 150;
/** How far over the day's capacity a whole lecture may push the day. */
const CAPACITY_SLACK = 15;

interface LecWork {
  lecture: Lecture;
  module: Module;
  remaining: number;
  total: number; // full minutes for the remaining part when the block started (for fraction)
}

interface SheetWork {
  sheet: ProblemSheet;
  module: Module;
  remaining: number;
  total: number;
  /** Prerequisite lecture index within the module, already clamped to the module's last lecture. */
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
  /** Highest lecture index that is done or planned so far (sheets unlock against this). */
  unlockedIndex: number;
  lastTaskDate: ISODate | null;
}

export function capacityFor(date: ISODate, weekly: WeeklyMinutes, overrides: Record<ISODate, number>): number {
  const o = overrides[date];
  if (typeof o === 'number' && Number.isFinite(o)) return Math.max(0, o);
  return Math.max(0, weekly[weekday(date)] ?? 0);
}

function isoDateOf(dt?: string): ISODate | undefined {
  if (!dt) return undefined;
  // doneAt is a full ISO timestamp; convert to the local calendar date.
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

export function buildPlan(state: AppState, today: ISODate, opts: PlanOptions = {}): Plan {
  const settings: PlanSettings = { ...state.settings, ...(opts.settingsOverride ?? {}) };
  const weekly = opts.weeklyOverride ?? state.availability.weekly;
  const overrides = state.availability.overrides ?? {};
  const velocity: Record<ModuleId, Velocity> = opts.velocity ?? computeVelocity(state);
  const maxDays = opts.maxDays ?? 180;
  const minChunk = Math.max(10, settings.minChunkMin || 30);
  const [L0, L1] = orderedBand(settings.lectureBand);
  const [S0, S1] = orderedBand(settings.sheetBand);

  const targetDate = targetDateOf(settings.startDate, settings.targetWeeks);
  const goalDate = maxDate(today, addDays(targetDate, -Math.max(0, settings.bufferDays || 0)));
  const warnings: string[] = [];
  if (diffDays(today, targetDate) < 0) warnings.push('Your target date has passed. Set a new target in Settings.');

  const modules = state.modules.filter((m) => !m.archived);
  const moduleById = new Map(modules.map((m) => [m.id, m]));
  const speedOf = (m: Module) => opts.speedOverride?.[m.id] ?? m.playbackSpeed;
  const vOf = (id: ModuleId) => velocity[id] ?? { lecture: 1, sheet: 1, samples: 0 };

  /* ---------------- remaining work ---------------- */

  const mods = new Map<ModuleId, ModState>();
  for (const m of modules) {
    const lectures = state.lectures
      .filter((l) => l.moduleId === m.id)
      .sort((a, b) => a.index - b.index);
    const doneMax = lectures.filter((l) => l.done).reduce((mx, l) => Math.max(mx, l.index), 0);
    const queue: LecWork[] = lectures
      .filter((l) => !l.done)
      .map((l) => {
        const r = lectureRemainingMin(l, m, vOf(m.id).lecture, speedOf(m));
        return { lecture: l, module: m, remaining: r, total: r };
      })
      .filter((w) => w.remaining > EPS);
    // A lecture that is not done but has nothing left (fully watched) still unlocks its sheets.
    const unlocked = Math.max(
      doneMax,
      ...lectures.filter((l) => !l.done && lectureRemainingMin(l, m, 1, speedOf(m)) <= EPS).map((l) => l.index),
      0,
    );
    mods.set(m.id, {
      module: m,
      queue,
      plannedLectureMin: 0,
      remainingLectureMinAtStart: queue.reduce((a, w) => a + w.remaining, 0),
      unlockedIndex: unlocked,
      lastTaskDate: null,
    });
  }

  const lastIndexOf = (moduleId: ModuleId) =>
    state.lectures.filter((l) => l.moduleId === moduleId).reduce((mx, l) => Math.max(mx, l.index), 0);

  let order = 0;
  const sheetsLeft: SheetWork[] = state.sheets
    .filter((s) => moduleById.has(s.moduleId) && !s.done)
    .map((s) => {
      const m = moduleById.get(s.moduleId)!;
      const r = sheetRemainingMin(s, vOf(m.id).sheet);
      const last = lastIndexOf(m.id);
      const after = Math.min(s.afterLecture ?? 0, last);
      return { sheet: s, module: m, remaining: r, total: r, after, order: order++, unlockedAt: null, depth: last > 0 ? after / last : 0 };
    })
    .filter((w) => w.remaining > EPS);

  for (const w of sheetsLeft) if (isUnlocked(w, mods)) w.unlockedAt = -1;

  const remainingLectureMin = [...mods.values()].reduce((a, ms) => a + ms.remainingLectureMinAtStart, 0);
  const remainingSheetMin = sheetsLeft.reduce((a, w) => a + w.remaining, 0);
  const remainingMin = remainingLectureMin + remainingSheetMin;

  /* ---------------- capacity ---------------- */

  const capToTarget = sumCapacity(today, targetDate, weekly, overrides);
  if (sumCapacity(today, addDays(today, 13), weekly, overrides) === 0 && remainingMin > 0) {
    warnings.push('No study time is set for the next two weeks. Add hours in Settings.');
  }

  /* ---------------- today's completed work stays on today ---------------- */

  const day0Done: PlanTask[] = [];
  for (const l of state.lectures) {
    const m = moduleById.get(l.moduleId);
    if (!m || !l.done || isoDateOf(l.doneAt) !== today) continue;
    day0Done.push(task(today, 'lecture', l.id, m.id, l.title, lectureBaseMin(l, m, speedOf(m)), 1, false, l.url));
  }
  for (const s of state.sheets) {
    const m = moduleById.get(s.moduleId);
    if (!m || !s.done || isoDateOf(s.doneAt) !== today) continue;
    day0Done.push(task(today, 'sheet', s.id, m.id, s.title, s.estMin, 1, false, s.url));
  }

  /* ---------------- day loop ---------------- */

  const sheetsPlanned = new Map<ModuleId, number>();
  const dayIndexOf = (date: ISODate) => diffDays(today, date);
  const days: PlanDay[] = [];
  let lecLeft = remainingLectureMin;
  let sheetLeft = remainingSheetMin;
  let scheduledAfterTarget = 0;
  const lateSheets = new Set<string>();

  for (let i = 0; i < maxDays; i++) {
    const date = addDays(today, i);
    const cap = capacityFor(date, weekly, overrides);
    const overTarget = diffDays(targetDate, date) > 0;
    const day: PlanDay = { date, tasks: [], lectureMin: 0, sheetMin: 0, capacityMin: cap, overTarget };

    let usedL = 0;
    let usedS = 0;
    if (i === 0) {
      for (const t of day0Done) {
        day.tasks.push(t);
        if (t.kind === 'lecture') usedL += t.minutes;
        else usedS += t.minutes;
      }
    }

    if (lecLeft + sheetLeft <= EPS) {
      if (day.tasks.length) finalizeDay(day, usedL, usedS);
      if (day.tasks.length) days.push(day);
      break;
    }

    if (cap > 0) {
      // 1. Pace for the day.
      const capRest = sumCapacity(date, goalDate, weekly, overrides);
      const need = diffDays(date, goalDate) >= 0 && capRest > 0 ? ((lecLeft + sheetLeft) * cap) / capRest : Infinity;
      let [tL, tS] = dayTargets(need, L0, L1, S0, S1, lecLeft, sheetLeft);
      // Never plan beyond what is available.
      if (tL + tS > cap) {
        const k = cap / (tL + tS);
        tL *= k;
        tS *= k;
      }
      const dayBudget = tL + tS;

      // 2. Lectures up to the lecture target.
      const lec = fillLectures(day, mods, date, tL - usedL, cap - usedL - usedS, minChunk, sheetsLeft);
      usedL += lec;

      // 3. Sheets up to the sheet target, plus any lecture budget left unused.
      const sheetBudget = Math.max(0, dayBudget - usedL - usedS);
      const sh = fillSheets(day, sheetsLeft, mods, date, Math.min(sheetBudget, cap - usedL - usedS), minChunk, lateSheets);
      usedS += sh;

      // 4. Sheet budget left unused (blocked or exhausted) flows back to lectures.
      const spare = Math.min(dayBudget, cap) - usedL - usedS;
      if (spare >= minChunk) {
        const more = fillLectures(day, mods, date, spare, cap - usedL - usedS, minChunk, sheetsLeft);
        usedL += more;
        // ...which may unlock more sheets.
        const spare2 = Math.min(dayBudget, cap) - usedL - usedS;
        if (spare2 >= minChunk) usedS += fillSheets(day, sheetsLeft, mods, date, spare2, minChunk, lateSheets);
      }

      const plannedL = day.tasks.filter((t) => t.kind === 'lecture').reduce((a, t) => a + t.minutes, 0);
      const plannedS = day.tasks.filter((t) => t.kind === 'sheet').reduce((a, t) => a + t.minutes, 0);
      const doneToday = i === 0 ? day0Done.reduce((a, t) => a + t.minutes, 0) : 0;
      const newWork = plannedL + plannedS - doneToday;
      lecLeft = [...mods.values()].reduce((a, ms) => a + ms.queue.reduce((b, w) => b + w.remaining, 0), 0);
      sheetLeft = sheetsLeft.reduce((a, w) => a + w.remaining, 0);
      if (overTarget) scheduledAfterTarget += newWork;
    }

    finalizeDay(day, usedL, usedS);
    days.push(day);

    // Stuck: sheets remain but can never unlock (prerequisite lecture missing) and no lectures left.
    if (lecLeft <= EPS && sheetLeft > EPS && !sheetsLeft.some((w) => w.remaining > EPS && isUnlocked(w, mods))) {
      warnings.push('Some sheets depend on lectures that are not in your backlog. Check their "after lecture" setting.');
      break;
    }
  }

  // Drop trailing empty days (after the last task), keep empty days in between (days off).
  while (days.length > 1 && days[days.length - 1].tasks.length === 0) days.pop();

  const lastTaskDay = [...days].reverse().find((d) => d.tasks.some((t) => !isDoneTask(t, state)));
  const finished = lecLeft + sheetLeft <= EPS;
  const finishDate = finished ? (lastTaskDay?.date ?? (remainingMin > EPS ? null : null)) : null;
  if (!finished && remainingMin > EPS) {
    warnings.push(`At the current pace not everything fits in the next ${maxDays} days.`);
    scheduledAfterTarget += lecLeft + sheetLeft;
  }

  const feasible = finished ? !finishDate || diffDays(finishDate, targetDate) >= 0 : false;
  const shortfallMin = feasible ? 0 : round(scheduledAfterTarget);
  const studyDaysToTarget = countStudyDays(today, targetDate, weekly, overrides);
  const extraMinPerDayNeeded = feasible
    ? 0
    : Math.ceil(shortfallMin / Math.max(1, studyDaysToTarget || Math.max(1, diffDays(today, targetDate) + 1)));

  if (lateSheets.size > 0) {
    const names = [...lateSheets].slice(0, 2).join(', ');
    warnings.push(
      lateSheets.size === 1
        ? `${names} is planned after its due date.`
        : `${lateSheets.size} sheets are planned after their due dates (${names}${lateSheets.size > 2 ? ', …' : ''}).`,
    );
  }

  /* ---------------- per-module forecast ---------------- */

  const forecasts: ModuleForecast[] = modules.map((m) => {
    const ls = state.lectures.filter((l) => l.moduleId === m.id);
    const ss = state.sheets.filter((s) => s.moduleId === m.id);
    const ms = mods.get(m.id)!;
    const left = ls.filter((l) => !l.done);
    return {
      moduleId: m.id,
      totalLectures: ls.length,
      doneLectures: ls.length - left.length,
      remainingLectures: left.length,
      remainingLectureMin: round(ms.remainingLectureMinAtStart),
      totalSheets: ss.length,
      doneSheets: ss.filter((s) => s.done).length,
      remainingSheetMin: round(
        sheetsLeft.filter((w) => w.module.id === m.id).reduce((a, w) => a + w.total, 0),
      ),
      finishDate: ms.lastTaskDate,
      onTrack: ms.lastTaskDate === null ? (left.length === 0 || ms.queue.length === 0) && finished : diffDays(ms.lastTaskDate, targetDate) >= 0,
    };
  });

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
      remainingSheetMin: round(remainingSheetMin),
      capacityToTargetMin: round(capToTarget),
    },
    loadFactor: capToTarget > 0 ? remainingMin / capToTarget : remainingMin > 0 ? 99 : 0,
    warnings,
  };

  /* ---------------- helpers that need closure state ---------------- */

  function fillLectures(
    day: PlanDay,
    mods: Map<ModuleId, ModState>,
    date: ISODate,
    budget: number,
    capLeft: number,
    minChunk: number,
    sheets: SheetWork[],
  ): number {
    let used = 0;
    // Guard against pathological loops.
    for (let guard = 0; guard < 500; guard++) {
      const room = budget - used;
      const hard = capLeft - used + CAPACITY_SLACK;
      if (room < Math.min(minChunk, 20)) break;
      const ms = pickModule(mods, date, sheets);
      if (!ms) break;
      const w = ms.queue[0];
      let minutes: number;
      if (w.remaining <= room + w.remaining / 2 && w.remaining <= hard) {
        // Whole lecture fits (allowing it to run up to half over the lecture target).
        if (w.remaining > room && used > 0 && w.remaining - room > room) break;
        minutes = w.remaining;
      } else if (w.remaining > room && room >= minChunk && w.remaining > budget) {
        // A single lecture longer than the whole budget: split it.
        minutes = Math.min(room, hard);
      } else {
        break;
      }
      if (minutes < EPS) break;
      const fraction = w.total > 0 ? minutes / w.total : 1;
      const partial = minutes < w.remaining - EPS || w.remaining < w.total - EPS;
      day.tasks.push(
        task(date, 'lecture', w.lecture.id, ms.module.id, w.lecture.title, minutes, fraction, partial, w.lecture.url),
      );
      w.remaining -= minutes;
      used += minutes;
      ms.plannedLectureMin += minutes;
      ms.lastTaskDate = date;
      if (w.remaining <= EPS) {
        ms.queue.shift();
        ms.unlockedIndex = Math.max(ms.unlockedIndex, w.lecture.index);
        for (const sw of sheets) {
          if (sw.unlockedAt === null && sw.module.id === ms.module.id && sw.after <= ms.unlockedIndex) sw.unlockedAt = dayIndexOf(date);
        }
      }
    }
    return used;
  }

  function fillSheets(
    day: PlanDay,
    sheets: SheetWork[],
    mods: Map<ModuleId, ModState>,
    date: ISODate,
    budget: number,
    minChunk: number,
    late: Set<string>,
  ): number {
    let used = 0;
    const usedToday = new Map<string, number>();
    for (let guard = 0; guard < 500; guard++) {
      const room = budget - used;
      if (room < Math.min(minChunk, 20)) break;
      const eligible = sheets.filter((w) => w.remaining > EPS && isUnlocked(w, mods));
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
        eligible.find((w) => (usedToday.get(w.sheet.id) ?? 0) < SHEET_DAILY_CAP) ??
        (eligible.length === 1 ? eligible[0] : undefined);
      if (!pick) break;
      const already = usedToday.get(pick.sheet.id) ?? 0;
      const capForThis = eligible.length > 1 ? Math.max(minChunk, SHEET_DAILY_CAP - already) : Infinity;
      let minutes = Math.min(pick.remaining, room, capForThis);
      // Don't leave a sliver behind: finish the sheet if the rest is smaller than a chunk.
      if (pick.remaining - minutes < minChunk && pick.remaining - minutes > EPS && pick.remaining <= room + minChunk / 2) {
        minutes = pick.remaining;
      }
      if (minutes < Math.min(minChunk, pick.remaining) - EPS) break;
      const isLate = !!pick.sheet.dueDate && diffDays(pick.sheet.dueDate, date) > 0;
      if (isLate) late.add(pick.sheet.title + ` (${pick.module.name})`);
      const fraction = pick.total > 0 ? minutes / pick.total : 1;
      const partial = minutes < pick.remaining - EPS || pick.remaining < pick.total - EPS;
      // Merge with an existing block of the same sheet today.
      const existing = day.tasks.find((t) => t.kind === 'sheet' && t.refId === pick.sheet.id && t.date === date);
      if (existing) {
        existing.minutes += minutes;
        existing.fraction += fraction;
        existing.isPartial = existing.isPartial && minutes < pick.remaining - EPS;
      } else {
        const t = task(date, 'sheet', pick.sheet.id, pick.module.id, pick.sheet.title, minutes, fraction, partial, pick.sheet.url);
        if (isLate) t.late = true;
        day.tasks.push(t);
      }
      pick.remaining -= minutes;
      used += minutes;
      usedToday.set(pick.sheet.id, already + minutes);
      sheetsPlanned.set(pick.module.id, (sheetsPlanned.get(pick.module.id) ?? 0) + minutes);
      const ms = mods.get(pick.module.id);
      if (ms) ms.lastTaskDate = date;
    }
    return used;
  }

  function pickModule(mods: Map<ModuleId, ModState>, date: ISODate, sheets: SheetWork[]): ModState | null {
    let best: ModState | null = null;
    let bestKey = Infinity;
    for (const ms of mods.values()) {
      if (ms.queue.length === 0) continue;
      const next = ms.queue[0].remaining;
      const denom = Math.max(1, ms.remainingLectureMinAtStart) * PRIORITY_WEIGHT[ms.module.priority ?? 2];
      let key = (ms.plannedLectureMin + next / 2) / denom;
      // Pull lectures forward when a sheet that needs them is due soon.
      const due = sheets
        .filter((w) => w.module.id === ms.module.id && w.remaining > EPS && w.sheet.dueDate && w.after > ms.unlockedIndex)
        .map((w) => diffDays(date, w.sheet.dueDate as string))
        .sort((a, b) => a - b)[0];
      if (due !== undefined && due <= 10) key *= Math.max(0.05, (due + 1) / 11);
      if (key < bestKey - 1e-9 || (Math.abs(key - bestKey) < 1e-9 && best && ms.module.id < best.module.id)) {
        best = ms;
        bestKey = key;
      }
    }
    return best;
  }
}

/* ------------------------------------------------------------------ */

function isUnlocked(w: SheetWork, mods: Map<ModuleId, ModState>): boolean {
  const ms = mods.get(w.module.id);
  if (!ms) return true;
  return w.after <= ms.unlockedIndex;
}

function dueKey(w: SheetWork): number {
  // Sheets with a due date first, earliest first; undated sheets after.
  return w.sheet.dueDate ? Date.parse(w.sheet.dueDate) / 86_400_000 : 1e9;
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

function finalizeDay(day: PlanDay, _usedL: number, _usedS: number) {
  // Read like a real day: lectures first, grouped by module in first-appearance order, then sheets.
  const firstSeen = new Map<string, number>();
  day.tasks.forEach((t, i) => {
    const k = `${t.kind}:${t.moduleId}`;
    if (!firstSeen.has(k)) firstSeen.set(k, i);
  });
  const pos = new Map(day.tasks.map((t, i) => [t, i]));
  day.tasks.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === 'lecture' ? -1 : 1) ||
      (firstSeen.get(`${a.kind}:${a.moduleId}`)! - firstSeen.get(`${b.kind}:${b.moduleId}`)!) ||
      pos.get(a)! - pos.get(b)!,
  );
  for (const t of day.tasks) {
    t.minutes = Math.max(1, Math.round(t.minutes));
    t.fraction = Math.min(1, Math.round(t.fraction * 1000) / 1000);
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

function isDoneTask(t: PlanTask, state: AppState): boolean {
  if (t.kind === 'lecture') return !!state.lectures.find((l) => l.id === t.refId)?.done;
  return !!state.sheets.find((s) => s.id === t.refId)?.done;
}

function orderedBand(b: [number, number]): [number, number] {
  const lo = Math.max(0, Math.min(b[0], b[1]));
  const hi = Math.max(lo, b[0], b[1]);
  return [lo, hi];
}

function maxDate(a: ISODate, b: ISODate): ISODate {
  return diffDays(a, b) >= 0 ? b : a;
}

export function sumCapacity(from: ISODate, to: ISODate, weekly: WeeklyMinutes, overrides: Record<ISODate, number>): number {
  const n = diffDays(from, to);
  let total = 0;
  for (let i = 0; i <= n; i++) total += capacityFor(addDays(from, i), weekly, overrides);
  return total;
}

function countStudyDays(from: ISODate, to: ISODate, weekly: WeeklyMinutes, overrides: Record<ISODate, number>): number {
  const n = diffDays(from, to);
  let c = 0;
  for (let i = 0; i <= n; i++) if (capacityFor(addDays(from, i), weekly, overrides) > 0) c++;
  return c;
}
