// What one missed day does to a timetable, and how simple by-hand methods compare with the planner,
// on synthetic backlogs. No real course data. Usage: node benchmarks/planning.mjs
import { environment, loadTs, round, saveSection } from './lib/common.mjs';
import { PLAN_CASES, addIsoDays, planState } from './fixtures/plan.mjs';

process.env.TZ = 'Europe/London';
const TODAY = '2026-12-23';
const SEEDS = 40;
const core = await loadTs('core', 'core/src/index.ts');

const mid = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const range = (xs) => ({ median: round(mid(xs), 1), min: round(Math.min(...xs), 1), max: round(Math.max(...xs), 1) });
const key = (t) => `${t.kind}:${t.refId}`;

/** The same shape of backlog with a different seed. */
function backlog(seed) {
  const saved = PLAN_CASES['5-modules'].seed;
  PLAN_CASES['5-modules'].seed = seed;
  try {
    return planState('5-modules', TODAY);
  } finally {
    PLAN_CASES['5-modules'].seed = saved;
  }
}

/** item -> the days it is planned on, from `from` onwards. */
function daysOf(plan, from) {
  const out = new Map();
  for (const d of plan.days) {
    if (d.date < from) continue;
    for (const t of d.tasks) out.set(key(t), `${out.get(key(t)) ?? ''} ${d.date}`);
  }
  return out;
}

/** What is left to do, with the planner's own time estimates, so no method is given worse numbers. */
function work(state) {
  const velocity = core.computeVelocity(state);
  const mods = new Map(state.modules.map((m) => [m.id, m]));
  const lectures = state.lectures.filter((l) => !l.done).map((l) => ({ kind: 'lecture', id: l.id, moduleId: l.moduleId, index: l.index, min: core.lectureRemainingMin(l, mods.get(l.moduleId), velocity[l.moduleId].lecture) }));
  const sheets = state.sheets.filter((s) => !s.done).map((s) => ({ kind: 'sheet', id: s.id, moduleId: s.moduleId, index: s.afterLecture ?? 0, due: s.dueDate, min: core.sheetRemainingMin(s, velocity[s.moduleId].sheet) }));
  return { lectures, sheets };
}

/** Days with their free minutes, exactly as the planner sees them. */
const freeDays = (plan) => plan.days.map((d) => ({ date: d.date, free: d.capacityMin }));

// Three ways a person might plan without a tool. All use the same estimates and the same days.
const interleave = (w) => {
  const byModule = new Map();
  for (const t of [...w.lectures, ...w.sheets].sort((a, b) => a.index - b.index || (a.kind === 'lecture' ? -1 : 1))) byModule.set(t.moduleId, [...(byModule.get(t.moduleId) ?? []), t]);
  const out = [];
  for (let i = 0; [...byModule.values()].some((q) => i < q.length); i++) for (const q of byModule.values()) if (q[i]) out.push(q[i]);
  return out;
};
const METHODS = {
  // The same number of items every day, taking modules in turn.
  'same number of items a day': (w, days, target) => {
    const order = interleave(w);
    const usable = days.filter((d) => d.date <= target);
    const per = Math.ceil(order.length / usable.length);
    return order.map((t, i) => ({ ...t, date: usable[Math.floor(i / per)].date }));
  },
  // Fill each free day in turn, taking modules in turn.
  'fill each free day in order': (w, days) => fill(interleave(w), days),
  // Sheets with a deadline first, earliest first, then everything else. Ignores the lectures they need.
  'deadlines first': (w, days) => fill([...w.sheets.filter((s) => s.due).sort((a, b) => a.due.localeCompare(b.due)), ...interleave({ lectures: w.lectures, sheets: w.sheets.filter((s) => !s.due) })], days),
};
function fill(order, days) {
  const out = [];
  let d = 0;
  let used = 0;
  for (const t of order) {
    let left = t.min;
    while (left > 0.5 && d < days.length) {
      const take = Math.min(left, days[d].free - used);
      if (take > 0) { out.push({ ...t, date: days[d].date, min: take }); left -= take; used += take; }
      if (days[d].free - used < 0.5) { d++; used = 0; }
    }
  }
  return out;
}

/** The same checks for every method. */
function score(blocks, w, days) {
  const load = new Map();
  const first = new Map();
  const last = new Map();
  blocks.forEach((b, i) => {
    load.set(b.date, (load.get(b.date) ?? 0) + b.min);
    const k = `${b.kind}:${b.id}`;
    if (!first.has(k)) first.set(k, i);
    last.set(k, i);
    b.k = k;
  });
  const free = new Map(days.map((d) => [d.date, d.free]));
  const over = [...load].map(([date, min]) => min - (free.get(date) ?? 0)).filter((m) => m > 5);
  const lastDate = new Map(blocks.map((b) => [b.k, b.date]));
  const early = w.sheets.filter((s) => first.has(`sheet:${s.id}`) && w.lectures.some((l) => l.moduleId === s.moduleId && l.index <= s.index && (last.get(`lecture:${l.id}`) ?? Infinity) > first.get(`sheet:${s.id}`))).length;
  const late = w.sheets.filter((s) => s.due && s.due >= TODAY && (lastDate.get(`sheet:${s.id}`) ?? '9999') > s.due).length;
  return { overloadedDays: over.length, overloadMin: over.reduce((a, b) => a + b, 0), sheetsBeforeLectures: early, missedDeadlines: late, dueAhead: w.sheets.filter((s) => s.due && s.due >= TODAY).length };
}

const missed = { rows: [], onDay: [], moved: [], share: [], slip: [] };
const scores = {};
for (let seed = 1; seed <= SEEDS; seed++) {
  const state = backlog(9000 + seed);
  const plan = core.buildPlan(state, TODAY);
  const tomorrow = addIsoDays(TODAY, 1);
  // The student does nothing today: tomorrow the planner starts again from what is left.
  const after = core.buildPlan(state, tomorrow);
  const before = daysOf(plan, TODAY);
  const now = daysOf(after, tomorrow);
  const moved = [...before].filter(([k, days]) => now.get(k) !== days).length;
  missed.rows.push(before.size);
  missed.onDay.push(new Set(plan.days.find((d) => d.date === TODAY)?.tasks.map(key)).size);
  missed.moved.push(moved);
  missed.share.push((100 * moved) / before.size);
  missed.slip.push((Date.parse(after.finishDate) - Date.parse(plan.finishDate)) / 86_400_000);

  const w = work(state);
  const days = freeDays(plan);
  const target = plan.finishDate;
  const planned = plan.days.flatMap((d) => d.tasks.map((t) => ({ kind: t.kind, id: t.refId, moduleId: t.moduleId, date: d.date, min: t.minutes })));
  const all = { 'Catch-up planner': planned, ...Object.fromEntries(Object.entries(METHODS).map(([name, f]) => [name, f(w, days, target)])) };
  for (const [name, blocks] of Object.entries(all)) (scores[name] ??= []).push(score(blocks, w, days));
}
if (process.env.DEBUG) console.log(JSON.stringify({ missed, scores }, null, 1).slice(0, 4000));

const fixture = `${SEEDS} generated backlogs, each 5 modules, 153 lectures, 50 sheets, part done`;
const base = { kind: 'observed-synthetic', fixture, seed: `9001 to ${9000 + SEEDS}`, warmups: null, iterations: SEEDS };
const metrics = [
  { id: 'missed-day/items-planned', ...base, unit: 'items', ...range(missed.rows) },
  // The least a person could do: only find new days for what was missed.
  { id: 'missed-day/items-on-that-day', ...base, unit: 'items', ...range(missed.onDay) },
  { id: 'missed-day/items-that-change-day', ...base, unit: 'items', ...range(missed.moved) },
  { id: 'missed-day/share-that-changes-day', ...base, unit: '%', ...range(missed.share) },
  { id: 'missed-day/finish-moves', ...base, unit: 'days', ...range(missed.slip) },
];
for (const [name, list] of Object.entries(scores)) {
  const m = { id: `method/${name}`, ...base, unit: 'per plan' };
  for (const k of Object.keys(list[0])) m[k] = range(list.map((s) => s[k]));
  metrics.push(m);
}
for (const m of metrics) console.log(m.id, JSON.stringify(Object.fromEntries(Object.entries(m).filter(([k]) => !['id', 'kind', 'fixture', 'seed', 'warmups', 'iterations'].includes(k)))));
saveSection('planning', {
  note: 'Synthetic backlogs. The by-hand methods are simple rules written for this comparison, given the same time estimates and free time as the planner. They are not observations of real students.',
  environment: environment(),
  metrics,
});
