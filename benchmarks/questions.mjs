// Precision and recall of core's detectQuestions on hand-built synthetic layouts.
// This is NOT accuracy on real sheets. Usage: node benchmarks/questions.mjs
import { environment, loadTs, round, saveSection } from './lib/common.mjs';
import { SHEET_SEED, sheetFixtures } from './fixtures/sheets.mjs';

// The app's line grouping lives next to browser-only imports: stub those out.
const stubs = {
  name: 'stubs',
  setup(b) {
    b.onResolve({ filter: /(lib\/pdf|state\/library)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const openPdf = () => {}; export const getResourceBlob = () => {};' }));
  },
};

const app = await loadTs('lines', 'web/src/integrations/pdf/detect-questions.ts', [stubs]);
const { detectQuestions } = await loadTs('core', 'core/src/index.ts');

const sheets = sheetFixtures();
const isSub = (label) => label.includes('(');

const start = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 20);
/** Labels found where they really are: the label exists and its text, when it has any, opens like the true question. */
function rightOnes(truth, found) {
  const want = new Map(truth.map((q) => [q.label, q]));
  return new Set(
    found.filter((f) => want.has(f.label) && (!f.text || !want.get(f.label).opens || start(f.text) === start(want.get(f.label).opens))).map((f) => f.label),
  );
}

const tally = () => ({ sheets: 0, exact: 0, main: { truth: 0, found: 0, correct: 0 }, sub: { truth: 0, found: 0, correct: 0 }, pageChecked: 0, pageRight: 0 });
function add(t, truth, found) {
  t.sheets++;
  const want = new Map(truth.map((q) => [q.label, q.page]));
  const right = rightOnes(truth, found);
  const got = new Map(found.map((q) => [q.label, q.page]));
  for (const [kind, test] of [['main', (l) => !isSub(l)], ['sub', isSub]]) {
    t[kind].truth += [...want.keys()].filter(test).length;
    t[kind].found += [...got.keys()].filter(test).length;
    t[kind].correct += [...right].filter(test).length;
  }
  for (const [label, page] of got) {
    if (!right.has(label)) continue;
    t.pageChecked++;
    if (want.get(label) === page) t.pageRight++;
  }
  if (want.size === got.size && [...want].every(([l, p]) => right.has(l) && got.get(l) === p)) t.exact++;
}
const ratio = (a, b) => (b ? round(a / b) : null);
const summary = (t) => ({
  sheets: t.sheets,
  exactSheets: t.exact,
  main: { ...t.main, precision: ratio(t.main.correct, t.main.found), recall: ratio(t.main.correct, t.main.truth) },
  sub: { ...t.sub, precision: ratio(t.sub.correct, t.sub.found), recall: ratio(t.sub.correct, t.sub.truth) },
  pageAccuracy: ratio(t.pageRight, t.pageChecked),
});

const all = tally();
const groups = { pass: tally(), fail: tally() };
const layouts = new Map();
const failures = [];
for (const s of sheets) {
  const pages = s.pages.map((p) => ({ page: p.page, lines: app.itemsToLines(p.items) }));
  const found = detectQuestions(pages);
  if (!layouts.has(s.layout)) layouts.set(s.layout, { expect: s.expect, t: tally() });
  for (const t of [all, groups[s.expect], layouts.get(s.layout).t]) add(t, s.truth, found);
  if (s.variant === 1) {
    const right = rightOnes(s.truth, found);
    const want = s.truth.map((q) => `${q.label}@${q.page}`);
    const got = found.map((q) => `${q.label}@${q.page}${right.has(q.label) ? '' : '(wrong line)'}`);
    const missed = want.filter((x) => !got.includes(x));
    const extra = got.filter((x) => !want.includes(x));
    if (missed.length || extra.length) failures.push({ layout: s.layout, expected: s.expect, missed, extra });
  }
}

const byLayout = [...layouts].map(([layout, v]) => ({ layout, predicted: v.expect, ...summary(v.t) }));
const pct = (x) => (x === null ? '  -' : `${Math.round(x * 100)}%`.padStart(4));
console.log('layout'.padEnd(52), 'exact  main P/R    sub P/R     page');
for (const l of byLayout) {
  console.log(l.layout.padEnd(52), `${l.exactSheets}/${l.sheets}   ${pct(l.main.precision)}/${pct(l.main.recall)}  ${pct(l.sub.precision)}/${pct(l.sub.recall)}  ${pct(l.pageAccuracy)}  (predicted ${l.predicted})`);
}
for (const [name, t] of [['predicted to pass', groups.pass], ['predicted to fail', groups.fail], ['all', all]]) {
  const s = summary(t);
  console.log(`${name}: exact ${s.exactSheets}/${s.sheets}, main P ${pct(s.main.precision)} R ${pct(s.main.recall)}, sub P ${pct(s.sub.precision)} R ${pct(s.sub.recall)}, page ${pct(s.pageAccuracy)}`);
}
console.log('\nFirst variant of every layout that was not exact:');
for (const f of failures) console.log(`- ${f.layout}: missed [${f.missed.join(' ')}] extra [${f.extra.join(' ')}]`);

saveSection('questions', {
  note: 'Hand-built synthetic layouts, not real-world accuracy. PDF.js itself is not exercised; the app line grouping and core detector are.',
  kind: 'observed-synthetic',
  seed: SHEET_SEED,
  warmups: null,
  iterations: null,
  unit: 'ratio',
  environment: environment(),
  all: summary(all),
  predictedPass: summary(groups.pass),
  predictedFail: summary(groups.fail),
  byLayout,
  failures,
});
