// Replanning after a missed day: starting again, keeping the plan (core/src/replan.ts), and the best possible answer.
// Made-up backlogs only. Usage: node benchmarks/replanning/run.mjs    (about a minute)
// The exact part needs a free solver, not a dependency of the app: npm install --no-save highs@1.16.1
import { writeFileSync } from 'node:fs';
import { loadTs, rng, round } from '../lib/common.mjs';
import { PLAN_CASES, addIsoDays, planState } from '../fixtures/plan.mjs';

process.env.TZ = 'Europe/London';
const TODAY = '2026-12-23';
const TOMORROW = addIsoDays(TODAY, 1);
const SEEDS = 40;
const core = await loadTs('core', 'core/src/index.ts');

const key = (t) => `${t.kind}:${t.refId}`;
const range = (xs) => { const s = [...xs].sort((a, b) => a - b); return { median: round(s[Math.floor(s.length / 2)], 1), min: round(s[0], 1), max: round(s.at(-1), 1) }; };
const total = (xs) => xs.reduce((a, b) => a + b, 0);
/** item -> the days it is on. */
const daysOf = (plan, from) => {
  const out = new Map();
  for (const d of plan.days) if (d.date >= from) for (const t of d.tasks) out.set(key(t), `${out.get(key(t)) ?? ''} ${d.date}`);
  return out;
};
/** Sheets planned after a deadline that has not passed yet. */
const lateSheets = (state, plan) => {
  const due = new Map(state.sheets.map((s) => [s.id, s.dueDate ?? '']));
  return new Set(plan.days.flatMap((d) => d.tasks.filter((t) => t.kind === 'sheet' && due.get(t.refId) >= plan.generatedFor && d.date > due.get(t.refId)).map((t) => t.refId))).size;
};
const overloaded = (plan) => plan.days.filter((d) => d.tasks.reduce((n, t) => n + t.minutes, 0) > d.capacityMin + 1).length;
const backlog = (name, seed) => { PLAN_CASES[name].seed = seed; return planState(name, TODAY); };
const PLANNERS = { again: (state, plan, day) => core.buildPlan(state, day), keep: (state, plan, day) => core.buildPlan({ ...state, kept: core.keepPlan(state, plan) }, day) };

/* 1. One missed day. */
const missed = {};
for (let seed = 9001; seed < 9001 + SEEDS; seed++) {
  const state = backlog('5-modules', seed);
  const plan = core.buildPlan(state, TODAY);
  const before = daysOf(plan, TODAY);
  const onDay = new Set(plan.days[0].tasks.map(key));
  for (const [name, run] of Object.entries(PLANNERS)) {
    const after = run(state, plan, TOMORROW);
    const now = daysOf(after, TOMORROW);
    const moved = [...before].filter(([k, d]) => now.get(k) !== d).map(([k]) => k);
    const row = { planned: before.size, missed: onDay.size, moved: moved.length, movedWithoutBeingMissed: moved.filter((k) => !onDay.has(k)).length, lateSheets: lateSheets(state, after), overloadedDays: overloaded(after), finishMovesDays: (Date.parse(after.finishDate) - Date.parse(plan.finishDate)) / 86_400_000 };
    for (const [k, v] of Object.entries(row)) ((missed[name] ??= {})[k] ??= []).push(v);
  }
}

/* 2. A whole catch-up by a made-up student: 15% of days missed, 60 to 105% of the rest done, 0.85 to 1.25 times as long as planned. */
const whole = {};
for (let seed = 9001; seed < 9001 + SEEDS; seed++) {
  for (const name of Object.keys(PLANNERS)) {
    let state = backlog('5-modules', seed);
    const r = rng(seed * 7 + 1);
    let last = null;
    let moved = 0;
    let soon = 0;
    let late = 0;
    let day = 0;
    for (; day < 100 && [...state.lectures, ...state.sheets].some((x) => !x.done); day++) {
      const today = addIsoDays(TODAY, day);
      const plan = core.buildPlan(state, today);
      if (last) {
        const now = daysOf(plan, today);
        for (const [k, d] of last) {
          const first = d.trim().slice(0, 10);
          if (first < today || !now.has(k) || now.get(k) === d) continue; // missed work has to move
          moved++;
          if (first < addIsoDays(today, 7)) soon++;
        }
      }
      if (name === 'keep') state = { ...state, kept: core.keepPlan(state, plan) };
      const [miss, share, slow] = [r() < 0.15, 0.6 + r() * 0.45, 0.85 + r() * 0.4];
      const tasks = plan.days.find((d) => d.date === today)?.tasks ?? [];
      let left = miss ? 0 : total(tasks.map((t) => t.minutes)) * share;
      const doneAt = `${today}T15:00:00.000Z`;
      for (const t of tasks) {
        const min = t.minutes * slow;
        if (left < min * 0.95) break;
        left -= min;
        const step = (was) => { const f = t.isPartial ? was + t.fraction * (1 - was) : 1; return f > 0.985 ? 1 : f; };
        const patch = (x) => { const f = step(t.kind === 'lecture' ? x.watchedFraction : x.progress); return { ...x, [t.kind === 'lecture' ? 'watchedFraction' : 'progress']: f, ...(f === 1 ? { done: true, doneAt } : {}) }; };
        const list = t.kind === 'lecture' ? 'lectures' : 'sheets';
        state = { ...state, [list]: state[list].map((x) => (x.id === t.refId ? patch(x) : x)), sessions: [...state.sessions, { id: `${day}-${t.id}`, date: today, kind: t.kind, refId: t.refId, moduleId: t.moduleId, minutes: min, source: 'extension' }] };
      }
      late += state.sheets.filter((x) => !x.done && x.dueDate === today).length;
      const open = new Set([...state.lectures.filter((l) => !l.done).map((l) => `lecture:${l.id}`), ...state.sheets.filter((x) => !x.done).map((x) => `sheet:${x.id}`)]);
      last = new Map([...daysOf(plan, today)].filter(([k]) => open.has(k)));
    }
    const row = { movedPerDay: moved / day, movedWithinAWeekPerDay: soon / day, sheetsLate: late, daysToFinish: day };
    for (const [k, v] of Object.entries(row)) ((whole[name] ??= {})[k] ??= []).push(v);
  }
}

/* 3. Small backlogs against the best possible answer: fewest late sheets, then fewest items moved. */
let exact = null;
const highs = await import('highs').then((m) => m.default(), () => null);
if (!highs) console.log('highs is not installed: skipping the exact part');
else {
  PLAN_CASES.small = { modules: 3, lectures: 24, sheets: 9, targetWeeks: 2, seed: 1 };
  const rows = [];
  for (let seed = 401; seed < 401 + SEEDS; seed++) {
    const full = backlog('small', seed);
    const state = { ...full, availability: { ...full.availability, weekly: full.availability.weekly.map((m) => m * 0.6) } };
    const plan = core.buildPlan(state, TODAY);
    const before = daysOf(plan, TODAY);
    const row = { items: before.size };
    let keep;
    for (const [name, run] of Object.entries(PLANNERS)) {
      const after = run(state, plan, TOMORROW);
      const now = daysOf(after, TOMORROW);
      row[name] = { moved: [...before].filter(([k, d]) => now.get(k) !== d).length, late: lateSheets(state, after) };
      if (name === 'keep') keep = after;
    }
    const best = highs.solve(program(state, before, keep), { time_limit: 20 });
    if (best.Status !== 'Optimal') continue;
    row.best = { moved: Math.round(best.ObjectiveValue % 1000), late: Math.floor(best.ObjectiveValue / 1000 + 1e-6) };
    rows.push(row);
  }
  exact = { solved: rows.length, of: SEEDS, items: range(rows.map((r) => r.items)), ...Object.fromEntries(['again', 'keep', 'best'].map((n) => [n, { moved: total(rows.map((r) => r[n].moved)), late: total(rows.map((r) => r[n].late)) }])), keepIsBest: rows.filter((r) => r.keep.moved === r.best.moved && r.keep.late === r.best.late).length };
}

/** The same items, minutes, days and rules as a mixed-integer program (y minutes, z on this day, m moved, l late). */
function program(state, before, plan) {
  const days = plan.days.map((d) => d.date);
  const min = new Map();
  for (const d of plan.days) for (const t of d.tasks) min.set(key(t), (min.get(key(t)) ?? 0) + t.minutes);
  const items = [...min.keys()];
  const at = new Map(items.map((k, i) => [k, i]));
  const lectures = new Map(state.lectures.map((l) => [`lecture:${l.id}`, l]));
  const sheets = new Map(state.sheets.map((s) => [`sheet:${s.id}`, s]));
  const goal = [];
  const rules = [];
  const yesNo = [];
  const sum = (f) => days.map((_, d) => f(d)).join(' + ');
  items.forEach((k, i) => {
    const m = min.get(k);
    const was = (before.get(k) ?? '').trim().split(' ').filter(Boolean);
    const lecture = lectures.get(k);
    const sheet = sheets.get(k);
    goal.push(`m${i}`);
    yesNo.push(`m${i}`);
    if (was.some((d) => d < TOMORROW)) rules.push(`m${i} = 1`);
    rules.push(`${sum((d) => `y${i}_${d}`)} = ${m}`);
    days.forEach((date, d) => {
      yesNo.push(`z${i}_${d}`);
      rules.push(`y${i}_${d} - ${m} z${i}_${d} <= 0`, `y${i}_${d} - ${lecture ? m : Math.min(m, 25)} z${i}_${d} >= 0`);
      rules.push(was.includes(date) ? `m${i} + z${i}_${d} >= 1` : `m${i} - z${i}_${d} >= 0`);
    });
    const mod = (lecture ?? sheet).moduleId;
    for (const [j, l] of lectures) {
      if (!at.has(j) || j === k || l.moduleId !== mod || !(lecture ? l.index < lecture.index : l.index <= (sheet.afterLecture ?? 0))) continue;
      days.forEach((_, d) => rules.push(`${min.get(j)} z${i}_${d} - ${days.slice(0, d + 1).map((_, e) => `y${at.get(j)}_${e}`).join(' - ')} <= 0`));
    }
    if (sheet?.dueDate >= TOMORROW) {
      goal.push(`1000 l${i}`);
      yesNo.push(`l${i}`);
      days.forEach((date, d) => date > sheet.dueDate && rules.push(`z${i}_${d} - l${i} <= 0`));
    }
  });
  plan.days.forEach((d, n) => rules.push(`${items.map((_, i) => `y${i}_${n}`).join(' + ')} <= ${d.capacityMin && d.capacityMin + core.overBy(d.capacityMin)}`));
  return `Minimize\n obj: ${goal.join(' + ')}\nSubject To\n${rules.map((r, n) => ` c${n}: ${r}`).join('\n')}\nBinary\n ${yesNo.join(' ')}\nEnd`;
}

const table = (o) => Object.fromEntries(Object.entries(o).map(([n, r]) => [n, Object.fromEntries(Object.entries(r).map(([k, v]) => [k, range(v)]))]));
const results = { kind: 'observed-synthetic', backlogs: SEEDS, missedDay: table(missed), wholeCatchUp: table(whole), exact };
writeFileSync(new URL('./results.json', import.meta.url), `${JSON.stringify(results, null, 1)}\n`);
console.log(JSON.stringify(results, null, 1));
