// Runs every benchmark, one after the other, into one results file. Usage: node benchmarks/run-all.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { environment, resultsFile, round, saveSection } from './lib/common.mjs';

/** Above this one-minute load average the timings are marked as taken on a busy machine. */
const QUIET_LOAD = 1;

const loadBefore = round(os.loadavg()[0], 2);
const quiet = loadBefore <= QUIET_LOAD;
if (!quiet) console.warn(`Load average is ${loadBefore}: timings will be marked as taken on a busy machine.\n`);

const env = { ...process.env, BENCH_RESULTS: resultsFile() };
for (const script of ['scheduler', 'questions', 'planning', 'tracking', 'app-timings', 'actions', 'tasks', 'library', 'by-hand']) {
  console.log(`\n== ${script}`);
  execFileSync(process.execPath, [fileURLToPath(new URL(`./${script}.mjs`, import.meta.url))], { stdio: 'inherit', env });
}

const notMeasured = (id, unit, reason) => ({ id, value: null, unit, kind: null, reason });
saveSection('run', {
  environment: environment(),
  loadAverageBeforeRun: loadBefore,
  quietMachine: quiet,
});
saveSection('notMeasured', {
  metrics: [
    notMeasured('real/warwick-first-import', 's', 'needs a real signed-in Warwick account on Edge'),
    notMeasured('real/time-to-first-playable-lecture', 's', 'needs a real account and network'),
    notMeasured('real/manual-timetable-time', 's', 'needs people timing themselves'),
    notMeasured('real/user-time-saved', 'min', 'needs a study with real users'),
  ],
});
execFileSync(process.execPath, [fileURLToPath(new URL('./report.mjs', import.meta.url))], { stdio: 'inherit', env });
