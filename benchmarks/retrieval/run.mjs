// Does Search bring up the right page or lecture moment? The app's own code and result order, on labelled questions.
// Usage: node benchmarks/retrieval/run.mjs <folder>            scores, speed and memory
//        node benchmarks/retrieval/run.mjs <folder> prompts    also writes prompts.json for answers.py
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTs, round } from '../lib/common.mjs';

const [, , dir, mode] = process.argv;
const core = await loadTs('retrieval', 'core/src/index.ts');
const { SearchIndex } = await loadTs('retrieval-search', 'core/src/search.ts');
const here = (f) => new URL(`./${f}`, import.meta.url);
const questions = JSON.parse(readFileSync(here('questions.json'), 'utf8'));
const pages = JSON.parse(readFileSync(join(dir, 'pages.json'), 'utf8'));
const files = ['analysis-transcripts', 'linear-transcripts'].flatMap((d) => readdirSync(join(dir, d)).map((f) => `${d}/${f.replace(/\.vtt$/, '')}`));
const records = new Map(files.map((f) => [f, { lessonId: f, status: 'ok', fetchedAt: '', cues: core.parseVtt(readFileSync(join(dir, `${f}.vtt`), 'utf8')) }]));
const lectures = files.map((f) => ({ id: f, moduleId: 'm', echoLessonId: f }));

const heap = () => (globalThis.gc?.(), process.memoryUsage().heapUsed / 1e6);
const m0 = heap();
let t = performance.now();
const index = new SearchIndex();
for (const p of pages) index.add({ id: p.id, type: 'page', title: '', text: p.text, source: '', target: { kind: 'notes' } });
const pagesMs = performance.now() - t;
const m1 = heap();
t = performance.now();
const minutes = new core.TranscriptIndex();
for (const r of records.values()) minutes.put(r);
const minutesMs = performance.now() - t;
const m2 = heap();

/** Moments in the order the page lists them: best lecture first, up to three moments each. */
const listed = (groups) => groups.flatMap((g) => [...g.hits].sort((a, b) => b.score - a.score || a.sec - b.sec).slice(0, 3).sort((a, b) => a.sec - b.sec).map((h) => `${g.lectureId}@${Math.floor(h.sec / 60)}`));
const versions = {
  '0.7.0': { page: (q) => index.search(q, { limit: 120, bare: true }).map((h) => h.doc.id), transcript: (q) => listed(core.searchTranscripts(records, lectures, q)) },
  '0.8.0': {
    page: (q) => index.find(q, { limit: 120, bare: true }).map((h) => h.doc.id),
    transcript: (q) => {
      const every = core.searchTranscripts(records, lectures, q);
      return [...listed(every), ...listed(minutes.moments(lectures, q, undefined, new Set(every.map((g) => g.lectureId))))];
    },
  },
};
/** The labelled page itself; for a transcript, the labelled minute or the one either side. */
function isRight(q, id) {
  if (id === q.answer) return true;
  if (q.kind === 'page' || !q.answer) return false;
  const [[f, m], [g, n]] = [id.split('@'), q.answer.split('@')];
  return f === g && Math.abs(m - n) <= 1;
}

const scores = [];
const times = [];
for (const split of ['tune', 'test'])
  for (const wording of ['question', 'words', 'typo'])
    for (const [version, search] of Object.entries(versions)) {
      const row = { split, wording, version, asked: 0, first: 0, topFive: 0 };
      for (const kind of ['page', 'transcript']) {
        for (const q of questions.filter((x) => x.split === split && x.kind === kind && x[wording])) {
          const from = performance.now();
          const at = search[kind](q[wording]).findIndex((id) => isRight(q, id));
          if (version === '0.8.0') times.push(performance.now() - from);
          row.asked++;
          row.first += Number(at === 0);
          row.topFive += Number(at >= 0 && at < 5);
        }
      }
      scores.push(row);
    }
times.sort((a, b) => a - b);
const search = {
  kind: 'observed-open-course-material',
  corpus: { pages: pages.length, transcripts: files.length },
  scores,
  indexing: { pagesMs: Math.round(pagesMs), transcriptsMs: Math.round(minutesMs) },
  memoryMB: globalThis.gc ? { pages: Math.round(m1 - m0), transcripts: Math.round(m2 - m1) } : null,
  searchMs: { median: round(times[times.length >> 1], 1), slowest: round(times.at(-1), 1) },
};
const results = JSON.parse(readFileSync(here('results.json'), 'utf8'));
writeFileSync(here('results.json'), `${JSON.stringify({ ...results, search }, null, 1)}\n`);
console.table(scores);
console.log(JSON.stringify({ ...search, scores: undefined }));

if (mode === 'prompts') {
  let s = 7;
  const next = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  const drawn = questions.filter((q) => q.split === 'test').map((q) => [next(), q]).sort((a, b) => a[0] - b[0]).slice(0, 30).map(([, q]) => q);
  const all = [...drawn, ...JSON.parse(readFileSync(here('unanswerable.json'), 'utf8'))].map((q) => {
    const found = index.find(q.question, { limit: 5, bare: true }).map((h) => ({ id: h.doc.id, text: h.doc.text }));
    const said = minutes.minutes(q.question, () => true, 3).map((x) => ({ id: `${x.lessonId}@${x.minute}`, text: x.text }));
    const sources = [...found, ...said];
    return { n: q.n, prompts: sources.map((x, i) => ({ id: `${q.n}/${i}`, from: x.id, system: core.ANSWER_RULES, user: core.answerPrompt(q.question, x), checkSystem: core.CHECK_RULES, checkUser: core.checkPrompt(q.question, x), right: isRight(q, x.id) })) };
  });
  writeFileSync(join(dir, 'prompts.json'), JSON.stringify(all));
  console.log(all.length, 'questions,', all.filter((q) => q.prompts.some((p) => p.right)).length, 'with the labelled place among the extracts');
}
