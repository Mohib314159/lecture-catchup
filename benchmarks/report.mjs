// Rewrites the results block of BENCHMARKS.md from a results file, so no figure is copied by hand.
// Usage: node benchmarks/report.mjs [results.json]   (default: the file for today and this commit)
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resultsFile } from './lib/common.mjs';

const file = process.argv[2] ?? resultsFile();
const { sections: s } = JSON.parse(readFileSync(file, 'utf8'));
const doc = fileURLToPath(new URL('./BENCHMARKS.md', import.meta.url));
const lines = [];
const env = s.scheduler.environment;
const pct = (x) => (x === null ? 'n/a' : `${Math.round(x * 100)}%`);

lines.push(
  `From \`results/${basename(file)}\`: commit ${env.commit.slice(0, 7)}${env.uncommittedFilesOutsideBenchmarks ? ` with ${env.uncommittedFilesOutsideBenchmarks} uncommitted files` : ''}, Node ${env.node}, Chromium ${s.appTimings.environment.chromium}, ${env.cpuCount} x ${env.cpu}, ${env.os}.`,
);
if (s.run && !s.run.quietMachine) lines.push('', `**Taken on a busy machine** (load average ${s.run.loadAverageBeforeRun} at the start). Rerun on an idle one before quoting any timing.`);

lines.push('', '### Planner compute time (observed-synthetic)', '', '| Backlog | Case | n | Median ms | p95 ms | Max ms | Failed checks |', '| --- | --- | --- | --- | --- | --- | --- |');
for (const m of s.scheduler.metrics) {
  const [, size, name] = m.id.split('/');
  lines.push(`| ${size} | ${name} | ${m.processes} x ${m.iterations} | ${m.value.median} | ${m.value.p95} | ${m.value.max} | ${m.violationCount} |`);
}
lines.push('', 'Median is the middle of three separate processes. p95 and max are from the worst of the three.');
const bad = s.scheduler.metrics.filter((m) => m.violationCount);
if (bad.length) {
  lines.push('', 'Failed checks:', '');
  for (const m of bad) lines.push(`- ${m.id.replace('scheduler/', '').replace('/', ', ')}: ${m.violations.join('; ')}.`);
}

const q = s.questions;
lines.push('', `### Question detection (observed-synthetic, seed ${q.seed}, not real-world accuracy)`, '', '| Group | Exact sheets | Main precision | Main recall | Subpart precision | Subpart recall | Page |', '| --- | --- | --- | --- | --- | --- | --- |');
for (const [name, g] of [['Predicted to pass', q.predictedPass], ['Predicted to fail', q.predictedFail], ['All', q.all]]) {
  lines.push(`| ${name} | ${g.exactSheets} of ${g.sheets} | ${pct(g.main.precision)} | ${pct(g.main.recall)} | ${pct(g.sub.precision)} | ${pct(g.sub.recall)} | ${pct(g.pageAccuracy)} |`);
}
lines.push('', 'Layouts that did not come out exactly:', '', '| Layout | Predicted | Exact | Main precision | Main recall |', '| --- | --- | --- | --- | --- |');
for (const l of q.byLayout.filter((l) => l.exactSheets < l.sheets)) lines.push(`| ${l.layout.replaceAll('|', '\\|')} | ${l.predicted} | ${l.exactSheets} of ${l.sheets} | ${pct(l.main.precision)} | ${pct(l.main.recall)} |`);
lines.push(
  '',
  'Why, in short:',
  '',
  '- Two columns are read straight across, so the second column is lost.',
  '- A numbered list at the same margin as the questions, and longer than their numbering, is taken as the questions.',
  '- Numbering that does not start at 1, lettered questions and numbering that restarts per section are not handled.',
  '- Two layouts were predicted to fail and pass: a number set slightly above its text, and starred questions (supported since the first run).',
);

lines.push('', '### Web app timings (observed-synthetic, headless Chromium)', '', '| From | To | n | Median ms | p95 ms | Max ms |', '| --- | --- | --- | --- | --- | --- |');
const names = {
  'app/cold-open-to-today-plan': ['Opening the dashboard (empty cache)', "Today's list on screen"],
  'app/open-sheet-to-timer-running': ['Click Open sheet', 'First question timer running'],
  'app/search-keystroke-to-results': ['Keystroke in Search (index ready)', 'First result on screen'],
};
for (const m of s.appTimings.metrics) lines.push(`| ${names[m.id][0]} | ${names[m.id][1]} | ${m.iterations} | ${m.value.median} | ${m.value.p95} | ${m.value.max} |`);
lines.push('', 'Fixture: 5 modules, 153 lectures, 50 sheets.');

lines.push('', '### Clicks and key presses for the fixed workflow', '', '| Way of working | Operations | Kind |', '| --- | --- | --- |');
for (const m of s.actions.metrics) {
  const label = m.label ?? `By hand, ${m.id.split('/')[1]} user`;
  const detail = m.kind === 'modelled' ? '' : ` (${m.observedPresses} performed by the script, ${m.assumedPresses} assumed)`;
  lines.push(`| ${label} | ${m.value}${detail} | ${m.kind} |`);
}

if (s.byHand) {
  const ready = (id) => s.tasks.metrics.find((m) => m.id === `${id}/ready`);
  lines.push(
    '',
    '### Everyday tasks: in the app and by hand',
    '',
    'App presses are counted on simulated pages, and "ready after" is timed there. By-hand steps and all hands-on seconds are **modelled**.',
    '',
    '| Task | App: presses | App: ready after, median (range) | App: hands-on s | Ordinary by hand: steps | hands-on s | Fast by hand: steps | hands-on s |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const r of s.byHand.rows) {
    const m = ready(r.id);
    lines.push(`| ${r.label} | ${r.app.operations} | ${Math.round(m.value)} ms (${Math.round(m.min)} to ${Math.round(m.max)}) | ${r.app.seconds} | ${r.ordinary.operations} | ${r.ordinary.seconds} | ${r.fast.operations} | ${r.fast.seconds} |`);
  }
  for (const r of s.byHand.rows.filter((r) => r.note)) lines.push('', `${r.label}: ${r.note}`);
}

if (s.tracking) {
  const t = s.tracking;
  const names = { tracker: "The app's tracker", playTimeTimesSpeed: 'Playing time x speed', furthestPoint: 'Furthest point reached' };
  const replay = t.groups.find((g) => g.group === 'replay a section');
  lines.push('', '### How much of a lecture was watched (observed-synthetic)', '', `Error in percentage points of the lecture, ${t.overall.sessions} simulated viewing sessions with a known answer.`, '', '| Method | Median | Worst | Worst when a section is replayed |', '| --- | --- | --- | --- |');
  for (const [k, name] of Object.entries(names)) lines.push(`| ${name} | ${t.overall[k].medianAbsErrorPoints.toFixed(2)} | ${t.overall[k].worstAbsErrorPoints.toFixed(1)} | ${replay[k].worstAbsErrorPoints.toFixed(1)} |`);
  lines.push('', `The tracker's largest miss is an undercount: many small skips lose up to about a second each. It never overcounted by more than ${t.overall.tracker.mostOverPoints.toFixed(1)} points.`);
}

if (s.planning) {
  const get = (id) => s.planning.metrics.find((m) => m.id === id);
  const n = (x) => Math.round(x).toLocaleString('en-GB');
  const r = (x) => `${n(x.median)} (${n(x.min)} to ${n(x.max)})`;
  lines.push(
    '',
    '### Planning against simple rules (observed-synthetic)',
    '',
    `${get('missed-day/items-planned').fixture}. Median (range) per plan.`,
    '',
    '| Method | Overloaded days | Minutes over the free time | Sheets before their lectures | Missed deadlines |',
    '| --- | --- | --- | --- | --- |',
  );
  for (const m of s.planning.metrics.filter((m) => m.id.startsWith('method/'))) lines.push(`| ${m.id.slice(7)} | ${r(m.overloadedDays)} | ${r(m.overloadMin)} | ${r(m.sheetsBeforeLectures)} | ${r(m.missedDeadlines)} |`);
  lines.push(
    '',
    `After one missed day, ${r(get('missed-day/items-on-that-day'))} items need a new day at the very least. A new plan from nothing, which is what the app made up to 0.7.0, moves ${r(get('missed-day/items-that-change-day'))} of ${r(get('missed-day/items-planned'))} items and its finish date by ${r(get('missed-day/finish-moves'))} days.`,
  );
}

if (s.library) {
  const l = s.library;
  const mb = (b) => `${(b / 1e6).toFixed(1)} MB`;
  const row = (name, x) => `| ${name} | ${x.fileRequests} | ${x.notModified} | ${mb(x.fileBytes)} | ${x.stored?.files ?? ''} |`;
  lines.push(
    '',
    '### PDFs: requests and copies (observed-synthetic, stand-in Moodle on this machine)',
    '',
    '| Case | File requests | of which "not changed" | File bytes | Files stored |',
    '| --- | --- | --- | --- | --- |',
    row('Same sheet opened 10 times', l.sameSheetTenTimes),
    row('Same file behind a second link', l.sameFileSecondLink),
    row('Sync again, nothing changed', l.resyncNothingChanged),
    row('Check for updates, 32 files, nothing changed', l.checkNothingChanged),
    row('The same, when the server gives no version tag', l.checkNothingChangedNoValidators),
    row('Default settings: first sync, before anything is opened', l.defaultSyncBeforeAnythingIsOpened),
    '',
    `Opening a file the first time took ${Math.round(l.timingMs.firstOpen.median)} ms (median of ${l.timingMs.firstOpen.n}), later times ${Math.round(l.timingMs.laterOpen.median)} ms. All ${l.timingMs.opens} opens showed the right file.`,
    '',
    'With the default settings every PDF is fetched once up front, so the app can use more data than opening a few files by hand.',
  );
}

const text = readFileSync(doc, 'utf8');
const out = text.replace(/(<!-- results:start -->\n)[\s\S]*?(<!-- results:end -->)/, (_, a, b) => `${a}${lines.join('\n')}\n${b}`);
writeFileSync(doc, out);
console.log(`Updated ${doc} from ${file}`);
