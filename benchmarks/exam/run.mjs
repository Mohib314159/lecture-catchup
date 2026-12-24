// If a student only has time for half the course, how much of the next final do past papers help them cover?
// 23 real finals of one course. Each is scored using earlier papers only, with the app's own code (core/src/exam.ts).
// Usage: node benchmarks/exam/run.mjs <folder from prepare.mjs> <folder with the lecture transcripts (.vtt)>
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTs, round } from '../lib/common.mjs';

const [, , dir, transcripts] = process.argv;
const core = await loadTs('exam', 'core/src/index.ts');
const here = (f) => new URL(`./${f}`, import.meta.url);
const { topics, papers } = JSON.parse(readFileSync(here('papers.json'), 'utf8'));
const T = Object.keys(topics);
const COURSE = T.reduce((n, t) => n + topics[t].lectures.length, 0);
const HALF = Math.round(COURSE / 2);
/** Papers seen before the first one is scored. */
const FROM = 8;

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => sum(xs) / xs.length;
/** topic -> share of the paper's marks, from the labels made by hand. */
const byHand = papers.map((p) => {
  const all = sum(p.questions.flatMap((q) => Object.values(q)));
  return Object.fromEntries(T.map((t) => [t, sum(p.questions.map((q) => q[t] ?? 0)) / all]));
});

/* The app reads each paper and matches its questions to lectures by itself. */
const lines = JSON.parse(readFileSync(join(dir, 'lines.json'), 'utf8'));
const topicOf = Object.fromEntries(T.flatMap((t) => topics[t].lectures.map((n) => [n, t])));
const lectures = readdirSync(transcripts)
  .map((f) => ({ f, id: Number(/lecture-(\d+)/.exec(f)?.[1]) }))
  .filter(({ f, id }) => topicOf[id] && !/review|24b/.test(f))
  .map(({ f, id }) => ({ id: String(id), title: f.replace(/lecture-\d+-|\.vtt$/g, '').replace(/-/g, ' '), text: core.parseVtt(readFileSync(join(transcripts, f), 'utf8')).map((c) => c.text).join(' ') }));
const read = papers.map((p) => {
  const usable = (k) => lines[`${p.term}-${k}`]?.filter((x) => x.lines.length > 3).length > 1;
  // Two papers print in fonts whose text can't be read, or are scans: their published solutions repeat the questions.
  const from = ['paper', 'sol'].filter(usable).map((k) => core.readPaper(lines[`${p.term}-${k}`])).find((qs) => qs.length) ?? [];
  return { id: p.term, name: p.term, questions: from };
});
const matched = (docs) => {
  const match = core.lectureMatcher(docs);
  return read.map((p) => ({ ...p, questions: p.questions.map((q) => ({ ...q, lectures: match(q.text) })) }));
};
const toTopics = (worth) => {
  const out = Object.fromEntries(T.map((t) => [t, 0]));
  for (const [id, w] of worth) out[topicOf[id]] += w.share;
  return out;
};
const sets = { app: matched(lectures), 'transcripts only': matched(lectures.map((l) => ({ ...l, title: '' }))), 'titles only': matched(lectures.map((l) => ({ ...l, text: '' }))) };

const average = (rows, weight = () => 1) => Object.fromEntries(T.map((t) => [t, sum(rows.map((r, i) => r[t] * weight(i))) / sum(rows.map((_, i) => weight(i)))]));
/** Marks of paper `i` covered by the topics chosen for `worth` in the time for half the course. */
function covered(worth, i, room = HALF) {
  const chosen = core.bestUse(T.map((t) => ({ id: t, gain: worth[t], minutes: topics[t].lectures.length * 5 })), room * 5);
  return sum([...chosen].map((t) => byHand[i][t]));
}
const inOrder = (i) => {
  let left = HALF;
  let marks = 0;
  for (const t of [...T].sort((a, b) => topics[a].lectures[0] - topics[b].lectures[0])) if (topics[t].lectures.length <= left) [left, marks] = [left - topics[t].lectures.length, marks + byHand[i][t]];
  return marks;
};
const app = (set, last) => (i) => covered(toTopics(core.lectureWorth(set.slice(0, i).filter((p) => p.questions.length).slice(-last))), i);
const ways = {
  'In order from lecture 1': inOrder,
  'Every topic treated the same': (i) => covered(Object.fromEntries(T.map((t) => [t, 1])), i),
  'Last paper only': (i) => covered(byHand[i - 1], i),
  'Past papers, matched by the app: last 3': app(sets.app, 3),
  'Past papers, matched by the app: all': app(sets.app, 99),
  'Past papers, matched by hand: last 3': (i) => covered(average(byHand.slice(i - 3, i)), i),
  'Past papers, matched by hand: all': (i) => covered(average(byHand.slice(0, i)), i),
  'The same, recent papers count more': (i) => covered(average(byHand.slice(0, i), (j) => 0.5 ** ((i - 1 - j) / 4)), i),
  "The same, this lecturer's papers count more": (i) => covered(average(byHand.slice(0, i), (j) => (papers[j].lecturer === papers[i].lecturer ? 3 : 1)), i),
  'Knowing the paper in advance': (i) => covered(byHand[i], i),
};
const tests = papers.map((_, i) => i).filter((i) => i >= FROM);
const scores = Object.fromEntries(Object.entries(ways).map(([n, f]) => [n, tests.map(f)]));
const results = Object.entries(scores).map(([name, xs]) => ({ name, mean: round(100 * mean(xs), 1), worst: round(100 * Math.min(...xs), 1) }));

/** 95% interval for the mean difference between two ways over the same papers (bootstrap over papers). */
function difference(a, b) {
  let s = 1;
  const next = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  const d = scores[a].map((x, i) => 100 * (x - scores[b][i]));
  const means = Array.from({ length: 10_000 }, () => mean(d.map(() => d[Math.floor(next() * d.length)]))).sort((x, y) => x - y);
  return { a, b, points: round(mean(d), 1), from: round(means[250], 1), to: round(means[9749], 1) };
}
const same = 'Every topic treated the same';
const differences = [
  difference('Past papers, matched by the app: all', same),
  difference('Past papers, matched by hand: all', same),
  difference('Past papers, matched by the app: all', 'In order from lecture 1'),
  difference('The same, recent papers count more', 'Past papers, matched by hand: all'),
  difference("The same, this lecturer's papers count more", 'Past papers, matched by hand: all'),
];

/* The app lists single lectures, not topics. A topic's marks are taken as spread evenly over its lectures. */
const part = (chosen, i) => sum([...chosen].map((n) => byHand[i][topicOf[n]] / topics[topicOf[n]].lectures.length));
const every = lectures.map((l) => l.id).sort((a, b) => a - b);
const choose = (worth) => core.bestUse(every.map((id) => ({ id, gain: worth.get(id)?.share ?? 0, minutes: 5 })), HALF * 5);
const byLecture = {
  'In order from lecture 1': (i) => part(every.slice(0, HALF), i),
  'Any half of the lectures, on average': () => HALF / COURSE,
  'Listed by the app: last 3 papers': (i) => part(choose(core.lectureWorth(sets.app.slice(0, i).filter((p) => p.questions.length).slice(-3))), i),
  'Listed by the app: all earlier papers': (i) => part(choose(core.lectureWorth(sets.app.slice(0, i))), i),
  'Knowing the paper in advance': (i) => part(choose(new Map(every.map((id) => [id, { share: byHand[i][topicOf[id]] / topics[topicOf[id]].lectures.length }]))), i),
};
const lectureResults = Object.entries(byLecture).map(([name, f]) => ({ name, mean: round(100 * mean(tests.map(f)), 1), chosen: name.startsWith('Listed') ? round(mean(tests.map((i) => choose(core.lectureWorth(sets.app.slice(0, i).filter((p) => p.questions.length).slice(name.includes('3') ? -3 : 0))).size)), 1) : HALF }));

/* When everything a topic builds on has to be learned first (`needs` in papers.json). Every allowed set is tried. */
const sets15 = [];
for (let set = 0; set < 1 << T.length; set++) {
  const has = (t) => (set >> T.indexOf(t)) & 1;
  if (T.every((t) => !has(t) || topics[t].needs.every(has))) sets15.push({ topics: T.filter(has), size: sum(T.filter(has).map((t) => topics[t].lectures.length)) });
}
const builtUp = [HALF, 20].map((room) => {
  const fits = sets15.filter((s) => s.size <= room);
  const best = (worth, i) => {
    const gain = (s) => sum(s.topics.map((t) => worth[t]));
    return sum(fits.reduce((a, s) => (gain(s) > gain(a) ? s : a)).topics.map((t) => byHand[i][t]));
  };
  const at = (f) => round(100 * mean(tests.map(f)), 1);
  return { lectures: room, same: at((i) => best(Object.fromEntries(T.map((t) => [t, 1])), i)), pastPapers: at((i) => best(average(byHand.slice(0, i)), i)), inAdvance: at((i) => best(byHand[i], i)) };
});

const matching = Object.entries(sets).map(([name, set]) => {
  let right = 0;
  let all = 0;
  tests.forEach((i) =>
    set[i].questions.forEach((q, n) => {
      const best = Object.entries(q.lectures).sort((x, y) => y[1] - x[1])[0]?.[0];
      if (!best || !papers[i].questions[n]) return;
      all++;
      right += Number(!!papers[i].questions[n][topicOf[best]]);
    }),
  );
  return { name, right, all };
});
/** Most students have transcripts for some lectures only. Average of 12 random draws. */
let seed = 3;
const draw = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const someTranscripts = [0, 0.03, 0.1, 0.3, 0.6, 1].map((share) => {
  let right = 0;
  let all = 0;
  for (let k = 0; k < (share % 1 ? 12 : 1); k++) {
    const match = core.lectureMatcher(lectures.map((l) => ({ ...l, text: draw() < share ? l.text : '' })));
    for (const i of tests)
      read[i].questions.forEach((q, n) => {
        const best = Object.entries(match(q.text)).sort((x, y) => y[1] - x[1])[0]?.[0];
        if (!papers[i].questions[n]) return;
        all++;
        right += Number(!!best && !!papers[i].questions[n][topicOf[best]]);
      });
  }
  return { lecturesWithTranscript: share, right: round((100 * right) / all, 1) };
});
const reading = { papers: papers.length, everyQuestionFound: read.filter((p, i) => p.questions.length === papers[i].questions.length).length, questions: sum(papers.map((p) => p.questions.length)) };
const out = { kind: 'observed-published-exams', scoredPapers: tests.length, course: { lectures: COURSE, time: HALF }, results, lectureResults, builtUp, differences, matching, someTranscripts, reading };
writeFileSync(here('results.json'), `${JSON.stringify(out, null, 1)}\n`);
console.table(results);
console.table(lectureResults);
console.table(builtUp);
console.table(differences);
console.log(JSON.stringify({ matching, someTranscripts, reading }));
