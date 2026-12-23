// Builds the synthetic demo material: three PDFs and one 50-minute "lecture" of slides.
// Usage: node demo/fixtures/build.mjs   (needs Playwright's Chromium and ffmpeg with libvpx-vp9)
// All text is written for this demo. Nothing comes from a real course.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const require = createRequire(join(root, 'web', 'package.json'));
const katex = require('katex');
const { chromium } = createRequire(import.meta.url)('playwright');
const katexCss = pathToFileURL(join(root, 'web', 'node_modules', 'katex', 'dist', 'katex.min.css')).href;

/** `text $maths$ text` to HTML. */
const m = (s) => s.replace(/\$([^$]+)\$/g, (_, t) => katex.renderToString(t, { output: 'html' }));
const FOOT = 'Synthetic demo material. Not from a real course.';

const paper = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="${katexCss}"><style>
@page { size: A4; margin: 24mm 22mm 22mm; }
body { font: 11.5pt/1.55 Georgia, 'Liberation Serif', serif; color: #111; margin: 0; }
h1 { font-size: 17pt; margin: 0 0 2pt; } .sub { color: #555; margin: 0 0 18pt; font-size: 10.5pt; }
h2 { font-size: 13.5pt; margin: 20pt 0 6pt; } p { margin: 0 0 8pt; }
.q { margin: 0 0 15pt; padding-left: 22pt; position: relative; } .q > b { position: absolute; left: 0; font-weight: 400; }
.p { padding-left: 24pt; position: relative; margin: 5pt 0; } .p > b { position: absolute; left: 0; font-weight: 400; }
.thm { border-left: 2pt solid #888; padding-left: 10pt; margin: 10pt 0; } .break { break-before: page; }
</style>${body}`;

const QUESTIONS = [
  ['Let $(X,d)$ be a metric space. Prove that every finite subset of $X$ is compact, directly from the definition by open covers.'],
  ['Decide whether each set is compact, with a short reason.', ['$[0,1]\\cap\\mathbb{Q}$ in $\\mathbb{R}$.', '$\\{1/n : n\\ge 1\\}\\cup\\{0\\}$ in $\\mathbb{R}$.', '$\\{(x,y) : x^2+y^4=1\\}$ in $\\mathbb{R}^2$.']],
  ['Let $K$ be compact and let $f:K\\to\\mathbb{R}$ be continuous.', ['Show that $f(K)$ is bounded.', 'Show that $f$ attains its maximum.']],
  ['Prove that a closed subset of a compact metric space is compact.'],
  ['A metric space is totally bounded if, for every $\\varepsilon>0$, finitely many balls of radius $\\varepsilon$ cover it. Show that a compact metric space is complete and totally bounded.'],
  ['Let $f:K\\to Y$ be a continuous bijection from a compact metric space $K$ to a metric space $Y$. Prove that $f^{-1}$ is continuous. Give an example showing that compactness is needed.'],
];
const letter = (i) => 'abc'[i];
const question = ([text, parts = []], i) => `<div class="q"><b>${i + 1}.</b>${m(text)}${parts.map((p, j) => `<div class="p"><b>(${letter(j)})</b>${m(p)}</div>`).join('')}</div>`;

const sheet = paper('Problem Sheet 5', `<h1>Analysis: Problem Sheet 5</h1><p class="sub">Compactness. ${FOOT}</p>
${QUESTIONS.slice(0, 4).map(question).join('')}<div class="break"></div>${QUESTIONS.slice(4).map((q, i) => question(q, i + 4)).join('')}`);

const ANSWERS = [
  'Given an open cover, pick one member containing each of the finitely many points. Those members are a finite subcover.',
  '(a) Not compact: it is not closed in $\\mathbb{R}$. (b) Compact: closed and bounded. (c) Compact: closed, as the preimage of $\\{1\\}$ under a continuous map, and bounded because $|x|\\le 1$ and $|y|\\le 1$.',
  '(a) The sets $f^{-1}((-n,n))$ cover $K$. A finite subcover bounds $f$. (b) If the supremum $M$ is not attained then $1/(M-f)$ is continuous and unbounded, contradicting (a).',
  'Let $C\\subseteq K$ be closed. Add the open set $K\\setminus C$ to any open cover of $C$, take a finite subcover of $K$, and drop $K\\setminus C$.',
  'Total boundedness: the balls of radius $\\varepsilon$ around every point cover the space. Completeness: a Cauchy sequence has a convergent subsequence, so it converges to the same limit.',
  'If $C\\subseteq K$ is closed then it is compact, so $f(C)$ is compact and hence closed. So $f^{-1}$ is continuous. For the example, map $[0,2\\pi)$ onto the circle by $t\\mapsto(\\cos t,\\sin t)$.',
];
const solutions = paper('Solutions 5', `<h1>Analysis: Solutions to Problem Sheet 5</h1><p class="sub">${FOOT}</p>
${ANSWERS.slice(0, 3).map((a, i) => `<div class="q"><b>${i + 1}.</b>${m(a)}</div>`).join('')}<div class="break"></div>${ANSWERS.slice(3).map((a, i) => `<div class="q"><b>${i + 4}.</b>${m(a)}</div>`).join('')}`);

const notes = paper('Chapter 5', `<h1>Chapter 5: Compactness</h1><p class="sub">Analysis lecture notes. ${FOOT}</p>
<h2>5.1 Open covers</h2><p>${m('An open cover of $K$ is a family of open sets whose union contains $K$. We call $K$ compact if every open cover has a finite subcover.')}</p>
<div class="thm"><p>${m('<i>Theorem 5.1.</i> A compact subset of a metric space is closed and bounded.')}</p></div>
<p>${m('The converse holds in $\\mathbb{R}^n$ but fails in general: the closed unit ball of an infinite-dimensional normed space is closed and bounded, and it is never compact.')}</p>
<div class="break"></div><h2>5.2 Sequential compactness</h2><p>${m('A metric space is sequentially compact if every sequence has a subsequence converging in the space.')}</p>
<div class="thm"><p>${m('<i>Theorem 5.4.</i> A metric space is compact if and only if it is sequentially compact.')}</p></div>
<div class="break"></div><h2>5.3 Continuous maps on compact sets</h2><p>${m('If $K$ is compact and $f$ is continuous then $f(K)$ is compact. In particular a continuous real function on $K$ is bounded and attains its bounds.')}</p>
<div class="break"></div><h2>5.4 Total boundedness</h2><p>${m('A metric space is compact if and only if it is complete and totally bounded.')}</p>`);

/** Slides: [title, lines]. Lines appear one at a time, like a lecturer writing. */
const SLIDES = [
  ['Compactness I', ['Demo lecture. Made-up slides, no real course.', 'Today: covers, subcovers, and why finiteness helps.']],
  ['Open covers', ['A family of open sets $U_i$ covers $K$ if $K\\subseteq\\bigcup_i U_i$.', 'A subcover keeps only some of the $U_i$.', '$K$ is compact if every open cover has a finite subcover.']],
  ['First example', ['$(0,1)$ is covered by $U_n=(1/n,1)$ for $n\\ge 2$.', 'Any finite choice misses points near $0$.', 'So $(0,1)$ is not compact.']],
  ['Compact sets are closed', ['Take $x\\notin K$. For each $y\\in K$ let $r_y=\\tfrac12 d(x,y)$.', 'The balls $B(y,r_y)$ cover $K$. Keep finitely many.', 'With $r=\\min r_{y_i}>0$, the ball $B(x,r)$ misses $K$.']],
  ['Compact sets are bounded', ['Fix $x$. The balls $B(x,n)$ cover $K$.', 'A finite subcover means $K\\subseteq B(x,N)$ for some $N$.']],
  ['Continuous images', ['Let $f:K\\to Y$ be continuous and $K$ compact.', 'If $V_i$ cover $f(K)$, then $f^{-1}(V_i)$ cover $K$.', 'Finitely many are enough, so $f(K)$ is compact.']],
  ['Extreme values', ['$f:K\\to\\mathbb{R}$ continuous, $K$ compact and non-empty.', '$f(K)$ is closed and bounded.', 'So $\\sup f(K)$ is attained: $f$ has a maximum.']],
  ['Summary', ['Compact implies closed and bounded.', 'Continuous maps keep compactness.', 'Next time: sequences, and the converse in $\\mathbb{R}^n$.']],
];
const slide = ([title, lines], shown) => `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${katexCss}"><style>
body { margin: 0; width: 1280px; height: 720px; background: #fbfaf7; color: #1c1c22; font: 32px/1.5 'Liberation Serif', Georgia, serif; }
main { padding: 72px 96px; } h1 { font-size: 50px; margin: 0 0 44px; font-weight: 600; } p { margin: 0 0 30px; } p.off { visibility: hidden; }
footer { position: absolute; left: 96px; bottom: 34px; font: 17px 'Liberation Sans', sans-serif; color: #8a8a92; }
</style><main><h1>${title}</h1>${lines.map((l, i) => `<p class="${i < shown ? '' : 'off'}">${m(l)}</p>`).join('')}</main><footer>Demo lecture with made-up slides</footer>`;

const browser = await chromium.launch();
const work = mkdtempSync(join(tmpdir(), 'lc-demo-'));
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const show = async (html) => {
    const f = join(work, 'page.html');
    writeFileSync(f, html);
    await page.goto(pathToFileURL(f).href);
    await page.evaluate(() => document.fonts.ready);
  };
  for (const [name, html] of [['problem-sheet', sheet], ['solutions', solutions], ['lecture-notes', notes]]) {
    await show(html);
    await page.pdf({ path: join(here, `${name}.pdf`), preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="font-size:8px;width:100%;text-align:center"><span class="pageNumber"></span></div>' });
  }
  // 50 minutes at 2 frames per second, split evenly over every reveal step.
  const steps = SLIDES.flatMap((s) => s[1].map((_, i) => [s, i + 1]));
  const each = 3000 / steps.length;
  let list = '';
  for (const [i, [s, n]] of steps.entries()) {
    await show(slide(s, n));
    await page.screenshot({ path: join(work, `${i}.png`) });
    list += `file '${join(work, `${i}.png`)}'\nduration ${each}\n`;
  }
  list += `file '${join(work, `${steps.length - 1}.png`)}'\n`;
  writeFileSync(join(work, 'list.txt'), list);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(work, 'list.txt'), '-t', '3000', '-r', '2', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '38', '-g', '40', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-pix_fmt', 'yuv420p', join(here, 'lecture.webm')], { stdio: 'inherit' });
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
for (const f of ['problem-sheet.pdf', 'solutions.pdf', 'lecture-notes.pdf', 'lecture.webm']) console.log(f, `${Math.round(readFileSync(join(here, f)).length / 1024)} KB`);
