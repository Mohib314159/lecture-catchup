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

const text = readFileSync(doc, 'utf8');
const out = text.replace(/(<!-- results:start -->\n)[\s\S]*?(<!-- results:end -->)/, (_, a, b) => `${a}${lines.join('\n')}\n${b}`);
writeFileSync(doc, out);
console.log(`Updated ${doc} from ${file}`);
