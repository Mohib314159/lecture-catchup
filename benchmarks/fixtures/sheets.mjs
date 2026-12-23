// Hand-built synthetic problem-sheet layouts with known answers. Each layout is a list of positioned
// text items (what pdf.js would report), so the app's own line grouping runs before detection.
// No real course material. `expect` is what the author predicted BEFORE running the detector.
import { rng } from '../lib/common.mjs';

const STEMS = [
  'Show that the sequence converges uniformly on the closed interval.',
  'Let G be a finite group and H a subgroup of index two.',
  'Prove that every compact metric space is complete.',
  'Compute the eigenvalues of the matrix below and comment on them.',
  'Find the general solution of the differential equation.',
  'Give an example of a ring with a non-principal ideal.',
  'State the definition of a Cauchy sequence and use it to argue directly.',
  'Determine whether the series converges, giving full reasons.',
];
const PARTS = ['Show that the map is continuous.', 'Deduce that the image is closed.', 'Give a counterexample if the hypothesis is dropped.', 'Hence evaluate the integral.', 'Explain why the bound is sharp.', 'Verify the triangle inequality.'];

const LEFT = 72;
/** Question markers at the start of a line, removed to get the words the question opens with. */
const MARKERS = /^(?:(?:\*\*)?(?:Exercise \d+\.\d+\.?|Question [A-Z0-9]+|Q?\d{1,2}(?:\.\d{1,2})?\*?[.)]?)(?:\*\*)?\s*|\([a-z]+\)\s*)*/;

/** A small page writer. y runs downwards here and is flipped to PDF coordinates. */
function doc(r) {
  const pages = [[]];
  let y = 60;
  /** Truth entries still waiting for the words that open their question. */
  const pending = [];
  const api = {
    pages,
    pending,
    stem: () => r.pick(STEMS),
    part: () => r.pick(PARTS),
    get page() {
      return pages.length;
    },
    at(x, str, yy = y, size = 10) {
      const body = str.replace(MARKERS, '');
      if (body) for (const q of pending.splice(0)) q.opens = body;
      pages.at(-1).push({ str, transform: [size, 0, 0, size, x, 842 - yy] });
    },
    line(str, x = LEFT, gap = 15) {
      api.at(x, str);
      y += gap;
    },
    gap(n = 10) {
      y += n;
    },
    newPage() {
      pages.push([]);
      y = 60;
    },
    setY(v) {
      y = v;
    },
    get y() {
      return y;
    },
    title(n = 3) {
      api.line(`Analysis III: Problem Sheet ${n}`, 180, 22);
    },
    filler(x = LEFT) {
      api.line('You may use any result from the lectures provided that you state it clearly.', x);
    },
  };
  return api;
}

/** Truth helpers: q(label) records a question at the current page; the next words written open it. */
function truthOf(d) {
  const t = [];
  t.q = (label) => {
    const q = { label: String(label), page: d.page };
    t.push(q);
    d.pending.push(q);
  };
  return t;
}

const letters = (n) => 'abcdefgh'.slice(0, n).split('');
const romans = ['i', 'ii', 'iii', 'iv'];

/** Plain numbered questions, the marker given by `mark(i)`. */
function numbered(mark, { heading = false } = {}) {
  return (d, t, r) => {
    d.title();
    d.filler();
    d.gap();
    const n = r.int(4, 6);
    for (let i = 1; i <= n; i++) {
      t.q(i);
      if (heading) {
        d.line(mark(i));
        d.line(d.stem());
      } else d.line(`${mark(i)} ${d.stem()}`);
      d.line(d.part(), LEFT + 18);
      d.gap();
    }
  };
}

const L = (name, expect, build) => ({ name, expect, build });

export const LAYOUTS = [
  L('plain "1."', 'pass', numbered((i) => `${i}.`)),
  L('"1)" markers', 'pass', numbered((i) => `${i})`)),
  L('"Q1" markers', 'pass', numbered((i) => `Q${i}.`)),
  L('"Question 1" on its own line', 'pass', numbered((i) => `Question ${i}`, { heading: true })),
  L('"Exercise 1.2" dotted', 'pass', (d, t, r) => {
    d.title(1);
    const n = r.int(4, 6);
    for (let i = 1; i <= n; i++) {
      t.q(`1.${i}`);
      d.line(`Exercise 1.${i}. ${d.stem()}`);
      d.line(d.part(), LEFT);
      d.gap();
    }
  }),
  L('bold "**1.**" markers', 'pass', numbered((i) => `**${i}.**`)),
  L('bare "1 Let ..." numbers', 'pass', (d, t, r) => {
    d.title();
    const n = r.int(3, 5);
    for (let i = 1; i <= n; i++) {
      t.q(i);
      d.line(`${i} ${d.stem()}`);
      d.gap();
    }
  }),
  L('(a)(b) subparts, indented', 'pass', (d, t, r) => {
    d.title();
    const n = r.int(3, 4);
    for (let i = 1; i <= n; i++) {
      t.q(i);
      d.line(`${i}. ${d.stem()}`);
      for (const c of letters(r.int(2, 4))) {
        t.q(`${i}(${c})`);
        d.line(`(${c}) ${d.part()}`, LEFT + 20);
      }
      d.gap();
    }
  }),
  L('"1. (a)" on the marker line', 'pass', (d, t, r) => {
    d.title();
    const n = r.int(3, 4);
    for (let i = 1; i <= n; i++) {
      t.q(i);
      t.q(`${i}(a)`);
      d.line(`${i}. (a) ${d.part()}`);
      for (const c of ['b', 'c']) {
        t.q(`${i}(${c})`);
        d.line(`(${c}) ${d.part()}`, LEFT + 20);
      }
      d.gap();
    }
  }),
  L('(i)(ii) directly under a question', 'pass', (d, t, r) => {
    d.title();
    const n = r.int(3, 4);
    for (let i = 1; i <= n; i++) {
      t.q(i);
      d.line(`${i}. ${d.stem()}`);
      for (const k of romans.slice(0, r.int(2, 4))) {
        t.q(`${i}(${k})`);
        d.line(`(${k}) ${d.part()}`, LEFT + 20);
      }
      d.gap();
    }
  }),
  L('roman numerals nested under letters', 'pass', (d, t) => {
    d.title();
    for (let i = 1; i <= 3; i++) {
      t.q(i);
      d.line(`${i}. ${d.stem()}`);
      for (const c of ['a', 'b']) {
        t.q(`${i}(${c})`);
        d.line(`(${c}) ${d.part()}`, LEFT + 18);
        if (c === 'a') {
          for (const k of ['i', 'ii', 'iii']) {
            t.q(`${i}(a)(${k})`);
            d.line(`(${k}) ${d.part()}`, LEFT + 40);
          }
        }
      }
      d.gap();
    }
  }),
  L('letters running (a) to (j), past (i)', 'pass', (d, t) => {
    d.title();
    for (let i = 1; i <= 2; i++) {
      t.q(i);
      d.line(`${i}. Decide whether each statement is true.`);
      for (const c of 'abcdefghij') {
        t.q(`${i}(${c})`);
        d.line(`(${c}) ${d.part()}`, LEFT + 20);
      }
      d.gap();
    }
  }),
  L('three pages with running header and footer', 'pass', (d, t, r) => {
    let q = 1;
    for (let p = 1; p <= 3; p++) {
      if (p > 1) d.newPage();
      d.setY(30);
      d.line('MA260 Norms and Metrics, Term 1', LEFT, 40);
      for (let i = r.int(2, 3); i > 0; i--, q++) {
        t.q(q);
        d.line(`${q}. ${d.stem()}`);
        d.line(d.part(), LEFT + 18);
        d.gap(20);
      }
      d.setY(800);
      d.line(`Page ${p} of 3`, 270);
    }
  }),
  L('question continuing over a page break', 'pass', (d, t) => {
    d.title();
    t.q(1);
    d.line(`1. ${d.stem()}`);
    t.q(2);
    d.line(`2. ${d.stem()}`);
    t.q('2(a)');
    d.line(`(a) ${d.part()}`, LEFT + 20);
    d.newPage();
    t.q('2(b)');
    d.line(`(b) ${d.part()}`, LEFT + 20);
    t.q(3);
    d.line(`3. ${d.stem()}`);
  }),
  L('date and marks in the header', 'pass', (d, t, r) => {
    d.line('12 October 2026', 430);
    d.title();
    d.line('2 pages. Hand in by 20 October.');
    const n = r.int(4, 5);
    for (let i = 1; i <= n; i++) {
      t.q(i);
      d.line(`${i}. ${d.stem()} [5 marks]`);
      d.gap();
    }
  }),
  L('equation numbers at the right margin', 'pass', (d, t, r) => {
    d.title();
    const n = r.int(3, 5);
    for (let i = 1; i <= n; i++) {
      t.q(i);
      d.line(`${i}. ${d.stem()}`);
      d.at(200, "u'' + u = f(x)");
      d.line(`(${i})`, 500);
      d.gap();
    }
  }),
  L('indented numbered list inside a hint', 'pass', (d, t) => {
    d.title();
    for (let i = 1; i <= 3; i++) {
      t.q(i);
      d.line(`${i}. ${d.stem()}`);
      if (i === 2) {
        d.line('Hint: proceed in three steps.', LEFT + 18);
        for (let k = 1; k <= 3; k++) d.line(`${k}. reduce to the bounded case`, LEFT + 36);
      }
      d.gap();
    }
  }),
  L('indented numbered steps inside printed solutions', 'pass', (d, t) => {
    d.title();
    for (let i = 1; i <= 3; i++) {
      t.q(i);
      d.line(`${i}. ${d.stem()}`);
      d.line('Solution.', LEFT + 18);
      for (let k = 1; k <= 4; k++) d.line(`${k}. apply the previous line and rearrange`, LEFT + 30);
      d.gap();
    }
  }),
  L('no numbering at all', 'pass', (d) => {
    d.title();
    for (let i = 0; i < 5; i++) {
      d.line(d.stem());
      d.line(d.part());
      d.gap(20);
    }
  }),
  // Layouts predicted to fail, kept in the totals.
  L('two columns', 'fail', (d, t) => {
    d.line('Problem Sheet 4', 250, 30);
    const top = d.y;
    for (const [x, from] of [[50, 1], [320, 4]]) {
      d.setY(top);
      for (let i = from; i < from + 3; i++) {
        t.q(i);
        d.line(`${i}. Show that f is bounded.`, x);
        d.line('Justify each step.', x + 14);
        d.gap(20);
      }
    }
  }),
  L('numbered list at the question margin inside a question', 'fail', (d, t) => {
    d.title();
    t.q(1);
    d.line(`1. ${d.stem()}`);
    t.q(2);
    d.line('2. Consider the following conditions.');
    for (let k = 1; k <= 4; k++) d.line(`${k}. the function is bounded on the whole line`);
    t.q(3);
    d.line(`3. ${d.stem()}`);
  }),
  L('numbering that starts at 5', 'fail', (d, t) => {
    d.title(5);
    for (let i = 5; i <= 8; i++) {
      t.q(i);
      d.line(`${i}. ${d.stem()}`);
      d.gap();
    }
  }),
  L('starred question "3*."', 'fail', (d, t) => {
    d.title();
    for (let i = 1; i <= 5; i++) {
      t.q(i);
      d.line(`${i}${i === 3 ? '*' : ''}. ${d.stem()}`);
      d.gap();
    }
  }),
  L('lettered questions "Question A"', 'fail', (d, t) => {
    d.title();
    for (const c of ['A', 'B', 'C', 'D']) {
      t.q(c);
      d.line(`Question ${c}`);
      d.line(d.stem());
      d.gap();
    }
  }),
  L('numbering restarts in each section', 'fail', (d, t) => {
    d.title();
    for (const sec of ['A', 'B']) {
      d.line(`Section ${sec}`, LEFT, 20);
      for (let i = 1; i <= 3; i++) {
        t.q(`${sec}${i}`);
        d.line(`${i}. ${d.stem()}`);
        d.gap();
      }
    }
  }),
  L('number in the margin, slightly above its text', 'fail', (d, t) => {
    d.title();
    for (let i = 1; i <= 4; i++) {
      t.q(i);
      d.at(50, `${i}.`, d.y - 5);
      d.line(d.stem(), 90);
      d.gap();
    }
  }),
];

export const SHEET_SEED = 7301;
export const VARIANTS = 3;

/** All sheets: each layout three times with different question counts and wording. */
export function sheetFixtures() {
  return LAYOUTS.flatMap((layout, li) =>
    Array.from({ length: VARIANTS }, (_, v) => {
      const r = rng(SHEET_SEED + li * 17 + v);
      const d = doc(r);
      const truth = truthOf(d);
      layout.build(d, truth, r);
      return { layout: layout.name, expect: layout.expect, variant: v + 1, pages: d.pages.map((items, i) => ({ page: i + 1, items })), truth: [...truth] };
    }),
  );
}
