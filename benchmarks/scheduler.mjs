// Times core's buildPlan (first plan and replans) on synthetic backlogs and checks every plan it produces.
// Usage: node benchmarks/scheduler.mjs      (core compute time only: not UI latency)
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { environment, loadTs, round, saveSection, stats } from './lib/common.mjs';
import { PLAN_CASES, addIsoDays, planState } from './fixtures/plan.mjs';

process.env.TZ = 'Europe/London';
const TODAY = '2026-12-23';
const RUNS = 3;
const SIZES = {
  '5-modules': { warmups: 50, first: 500, replan: 200 },
  '20-modules': { warmups: 10, first: 60, replan: 30 },
};

/** Problems with one plan, as short strings. Empty means every check passed. */
function check(core, state, plan) {
  const bad = [];
  const tasks = plan.days.flatMap((d) => d.tasks);
  const lecture = new Map(state.lectures.map((l) => [l.id, l]));
  const sheet = new Map(state.sheets.map((s) => [s.id, s]));
  const item = (t) => (t.kind === 'lecture' ? lecture.get(t.refId) : sheet.get(t.refId));
  const key = (t) => `${t.kind}:${t.refId}`;
  const doneToday = (t) => item(t).done && item(t).doneAt?.slice(0, 10) === plan.generatedFor && t.date === plan.generatedFor;

  for (const d of plan.days) {
    const doneMin = d.tasks.filter(doneToday).reduce((a, t) => a + t.minutes, 0);
    const fresh = d.tasks.filter((t) => !doneToday(t));
    const min = fresh.reduce((a, t) => a + t.minutes, 0);
    if (min > Math.max(0, d.capacityMin - doneMin) + fresh.length * 0.5 + 0.5) bad.push(`over capacity on ${d.date}: ${min} > ${d.capacityMin}`);
  }
  for (const t of tasks) if (item(t).done && !doneToday(t)) bad.push(`already done but scheduled: ${key(t)}`);

  const velocity = core.computeVelocity(state);
  const mods = new Map(state.modules.map((m) => [m.id, m]));
  const remaining = new Map();
  for (const l of state.lectures) if (!l.done) remaining.set(`lecture:${l.id}`, core.lectureRemainingMin(l, mods.get(l.moduleId), velocity[l.moduleId].lecture));
  for (const s of state.sheets) if (!s.done) remaining.set(`sheet:${s.id}`, core.sheetRemainingMin(s, velocity[s.moduleId].sheet));

  const first = new Map();
  const last = new Map();
  const planned = new Map();
  const blocks = new Map();
  tasks.forEach((t, i) => {
    if (!first.has(key(t))) first.set(key(t), i);
    last.set(key(t), i);
    planned.set(key(t), (planned.get(key(t)) ?? 0) + t.minutes);
    blocks.set(key(t), (blocks.get(key(t)) ?? 0) + 1);
  });
  const left = new Map((plan.unscheduled ?? []).map((u) => [`${u.kind}:${u.refId}`, u.remainingMin]));

  // Planned time plus reported leftover equals remaining time (whole-minute rounding allowed).
  for (const [k, r] of remaining) {
    if (r <= 0.5) continue;
    const got = (planned.get(k) ?? 0) + (left.get(k) ?? 0);
    if (Math.abs(got - r) > (blocks.get(k) ?? 0) + 1) bad.push(`time mismatch ${k}: ${round(got, 1)} of ${round(r, 1)} min`);
  }

  for (const s of state.sheets) {
    const k = `sheet:${s.id}`;
    if (!first.has(k)) continue;
    for (const l of state.lectures) {
      if (l.moduleId !== s.moduleId || l.done || l.index > (s.afterLecture ?? 0)) continue;
      const lk = `lecture:${l.id}`;
      if (!last.has(lk) ? remaining.get(lk) > 0.5 : last.get(lk) > first.get(k)) bad.push(`${k} before prerequisite ${lk}`);
    }
  }

  const order = new Map();
  for (const t of tasks) {
    if (t.kind !== 'lecture' || doneToday(t)) continue;
    const index = lecture.get(t.refId).index;
    if (index < (order.get(t.moduleId) ?? 0)) bad.push(`lecture out of order: ${t.refId}`);
    order.set(t.moduleId, index);
  }

  // A sheet planned after its due date must be marked late and mentioned in the warnings.
  for (const t of tasks) {
    const s = t.kind === 'sheet' ? sheet.get(t.refId) : undefined;
    if (s?.dueDate && !s.done && t.date > s.dueDate && !t.late) bad.push(`deadline missed without a flag: ${key(t)}`);
  }
  if (tasks.some((t) => t.late) && !plan.warnings.some((w) => /after (its|their) due date/.test(w))) bad.push('late tasks but no warning');
  if (plan.feasible === plan.shortfallMin > 0) bad.push('feasible and shortfall disagree');
  if (!plan.feasible && !left.size && !(plan.finishDate && plan.finishDate > plan.targetDate)) {
    bad.push('says it does not fit, but every item is planned and there is no finish date past the target');
  }
  if (plan.warnings.some((w) => w.includes('depend on lectures that are not in your backlog')) && ![...left.keys()].some((k) => k.startsWith('sheet:'))) {
    bad.push('warns that sheets depend on missing lectures, but no sheet is left unplanned');
  }
  return bad;
}

function scenarios(core, caseName) {
  const base = planState(caseName, TODAY);
  const size = SIZES[caseName];
  const planned = core.buildPlan(base, TODAY).days[0].tasks.find((t) => t.kind === 'lecture');
  const changed = structuredClone(base);
  for (let i = 0; i < 5; i++) changed.availability.overrides[addIsoDays(TODAY, i)] = i % 2 ? 0 : 120;
  const completed = structuredClone(base);
  Object.assign(completed.lectures.find((l) => l.id === planned.refId), { done: true, watchedFraction: 1, doneAt: `${TODAY}T11:00:00.000Z`, actualMin: 40 });
  return [
    { name: 'first plan', state: base, today: TODAY, iterations: size.first },
    { name: 'replan after a missed day', state: base, today: addIsoDays(TODAY, 1), iterations: size.replan },
    { name: 'replan after availability changed', state: changed, today: TODAY, iterations: size.replan },
    { name: 'replan after a lecture was completed', state: completed, today: TODAY, iterations: size.replan },
  ];
}

/** One case in this process: warm up, time, then check each produced plan. */
async function child(caseName) {
  const core = await loadTs('core', 'core/src/index.ts');
  const out = scenarios(core, caseName).map((sc) => {
    for (let i = 0; i < SIZES[caseName].warmups; i++) core.buildPlan(sc.state, sc.today);
    const ms = [];
    const violations = new Set();
    let reference;
    let plan;
    let identical = true;
    for (let i = 0; i < sc.iterations; i++) {
      const t0 = process.hrtime.bigint();
      plan = core.buildPlan(sc.state, sc.today);
      ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
      for (const v of check(core, sc.state, plan)) violations.add(v);
      const json = JSON.stringify(plan);
      reference ??= json;
      identical &&= json === reference;
    }
    return {
      scenario: sc.name,
      warmups: SIZES[caseName].warmups,
      iterations: sc.iterations,
      ms: stats(ms),
      plansChecked: sc.iterations,
      identicalPlans: identical,
      violations: [...violations],
      plan: {
        days: plan.days.length,
        feasible: plan.feasible,
        shortfallMin: plan.shortfallMin,
        unscheduledItems: plan.unscheduled.length,
        sheetsFlaggedLate: new Set(plan.days.flatMap((d) => d.tasks).filter((t) => t.late).map((t) => t.refId)).size,
      },
    };
  });
  process.stdout.write(JSON.stringify(out));
}

async function main() {
  const env = environment();
  const metrics = [];
  for (const [caseName, c] of Object.entries(PLAN_CASES)) {
    const runs = [];
    for (let run = 0; run < RUNS; run++) {
      const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--child', caseName], { encoding: 'utf8', maxBuffer: 1e8, env: process.env });
      runs.push(JSON.parse(out));
    }
    runs[0].forEach((first, i) => {
      const per = runs.map((r) => r[i].ms);
      const medians = per.map((p) => p.median).sort((a, b) => a - b);
      const value = { median: medians[1], p95: Math.max(...per.map((p) => p.p95)), max: Math.max(...per.map((p) => p.max)), min: Math.min(...per.map((p) => p.min)) };
      const violations = [...new Set(runs.flatMap((r) => r[i].violations))];
      metrics.push({
        id: `scheduler/${caseName}/${first.scenario}`,
        kind: 'observed-synthetic',
        fixture: `${c.modules} modules, ${c.lectures} lectures, ${c.sheets} sheets`,
        seed: c.seed,
        warmups: first.warmups,
        iterations: first.iterations,
        processes: RUNS,
        unit: 'ms',
        value,
        perProcess: per,
        plansChecked: runs.reduce((a, r) => a + r[i].plansChecked, 0),
        identicalPlans: runs.every((r) => r[i].identicalPlans),
        violationCount: violations.length,
        violations: violations.slice(0, 20),
        plan: first.plan,
      });
      console.log(
        `${caseName.padEnd(11)} ${first.scenario.padEnd(38)} median ${value.median} ms (runs ${per.map((p) => p.median).join(', ')})  p95 ${value.p95}  max ${value.max}  violations ${violations.length}`,
      );
      for (const v of violations.slice(0, 5)) console.log(`    ${v}`);
    });
  }
  saveSection('scheduler', {
    note: 'Core compute time in Node, not UI latency. median = median of the three per-process medians; p95 and max = worst process.',
    today: TODAY,
    environment: { ...env, loadAverageAtEnd: environment().loadAverage },
    metrics,
  });
}

if (process.argv[2] === '--child') await child(process.argv[3]);
else await main();
