// The panel beside a problem sheet, in a real browser: in every state and at three widths no two controls or words
// overlap and nothing is cut off, pausing moves nothing, and the notes for the question open at the page it names.
// Usage: node scripts/e2e-panel.mjs        (builds the demo into a temporary folder; made-up data, no network)
//   DEMO_DIST=<folder>  use a demo build that is already there
//   SHOTS=<folder>      save a picture of every state
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const web = resolve(new URL('..', import.meta.url).pathname, 'web');
const WIDTHS = [300, 376, 520];
const SHEET = 'demo-m1-s5';

const made = process.env.DEMO_DIST ? '' : mkdtempSync(join(tmpdir(), 'lc-panel-'));
const dist = made || resolve(process.env.DEMO_DIST);
if (made) {
  const r = spawnSync(join(web, 'node_modules', '.bin', 'vite'), ['build', '--config', 'vite.demo.config.ts', '--outDir', dist, '--emptyOutDir'], { cwd: web, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`demo build failed:\n${r.stdout}${r.stderr}`.slice(-3000));
}
if (process.env.SHOTS) mkdirSync(process.env.SHOTS, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.pdf': 'application/pdf', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
  if (path === '/blank') return void res.writeHead(200, { 'content-type': 'text/html' }).end('');
  try {
    const body = readFileSync(join(dist, path.endsWith('/') ? `${path}index.html` : path));
    res.writeHead(200, { 'content-type': MIME[extname(path) || '.html'] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;

const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
};

const SHORT = ['1', '2(a)', '2(b)', '2(c)', '3(a)', '3(b)', '4', '5', '6'];
const LONG = ['1(a)', '1(b)', '10(b)(i)', '10(b)(ii)', '12(b)(ii)', '12(b)(iii)', '13'];
/** What is saved for the sheet: its questions, and where the timer stands. */
const seed = ({ labels = SHORT, at = 6, sec = 20, paused = 'user', done = false, run = {}, last }) => {
  const now = Date.now();
  const questions = labels.map((label, i) => {
    const past = done || i < at;
    const status = !past ? (i === at ? 'attempting' : 'not-started') : i === 3 ? 'stuck' : i === 4 ? 'skipped' : 'solved';
    return { id: `q${i}`, label, status, activeSec: past ? 27 * (i + 1) ** 3 : i === at ? sec : 0, origin: 'detected', page: 1, ...(i ? {} : { difficulty: 4 }) };
  });
  return {
    questions,
    run: {
      lapStart: {},
      updatedAt: now,
      ...(done ? {} : { questionId: `q${at}` }),
      ...(done ? {} : paused ? { paused, pausedAt: now } : { since: now }),
      undo: { questionId: `q${at - 1}`, at: now, prevStatus: 'attempting' },
      ...(last ? { lastPress: { questionId: `q${at - 1}`, at: now, outcome: last, sec: 410 } } : {}),
      ...run,
    },
  };
};
const long = { labels: LONG, at: 5 };
const STATES = {
  paused: {},
  'paused for a break, long names': { ...long, sec: 4210, paused: 'break', sheet: { dueDate: '2020-01-01' } },
  'paused for something else, ten hours': { ...long, sec: 37210, paused: 'switched', run: { switchedTo: 'Question 12(b)(iii) of Problem Sheet 4: Completeness' } },
  'paused, page closed': { paused: 'closed' },
  'paused by sleep': { paused: 'sleep', run: { slept: { questionId: 'q6', from: 1, sec: 2520 } } },
  running: { paused: null },
  'running, just solved': { ...long, paused: null, last: 'solved' },
  'running, just attempted': { at: 4, paused: null, last: 'attempted' },
  'no solutions, no notes': { without: ['demo:solutions-5', 'demo:notes-5'] },
  'a long sheet name': { sheet: { title: 'MA25900 Multivariable Calculus and Vector Analysis, assignment number seven' } },
  'all done': { ...long, done: true, last: 'skipped' },
  'sheet finished': { done: true, sheet: { done: true } },
  'no questions yet': { empty: true },
};

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${base}#/today`);
await page.waitForFunction(() => localStorage.getItem('lc:state') && localStorage.getItem('lc:library') && document.querySelector('#root')?.children.length);
await page.waitForTimeout(300);
const first = await page.evaluate(() => ({ state: localStorage.getItem('lc:state'), library: localStorage.getItem('lc:library') }));

async function open(o, { look = 'band', full = false } = {}) {
  const { questions, run } = seed(o);
  await page.goto(`${base}blank`); // the same storage with nothing running that could write to it
  await page.evaluate(
    ({ first, questions, run, o, look, full, SHEET }) => {
      const s = JSON.parse(first.state);
      const lib = JSON.parse(first.library);
      const sheet = Object.assign(s.sheets.find((x) => x.id === SHEET), o.sheet);
      if (o.empty) delete sheet.resourceId;
      delete sheet.questions;
      if (!o.empty) Object.assign(sheet, { questions, progress: 0.5, questionsDetectedFrom: { resourceId: sheet.resourceId, hash: lib.resources[sheet.resourceId].cached.hash, at: new Date().toISOString(), count: questions.length } });
      for (const id of o.without ?? []) delete lib.resources[id];
      s.prefs = { ...s.prefs, appearance: { look } };
      s.updatedAt = new Date().toISOString();
      for (const [k, v] of Object.entries({ 'lc:state': s, 'lc:library': lib, 'lc:laps': { v: 1, sheets: o.empty ? {} : { [SHEET]: run } } })) localStorage.setItem(k, JSON.stringify(v));
      localStorage.setItem('lc:laps:hb', String(Date.now()));
      localStorage.setItem('lc:look', look);
      localStorage.setItem('lc:ws:full', full ? '1' : '0');
    },
    { first, questions, run, o, look, full, SHEET },
  );
  await page.goto(`${base}#/sheet/${SHEET}`);
  await page.waitForSelector(full ? '.sb' : '[data-sheet-panel] .sp-now');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  // Opening a sheet goes on with it, so a pause of any other kind arrives as it does from another tab.
  if (!o.paused) return;
  await page.evaluate(
    ({ run, SHEET }) => {
      localStorage.setItem('lc:laps', JSON.stringify({ v: 1, sheets: { [SHEET]: run } }));
      dispatchEvent(new StorageEvent('storage', { key: 'lc:laps' }));
    },
    { run, SHEET },
  );
  await page.locator('.sp-main[data-paused]').waitFor();
}
const setWidth = async (w) => {
  await page.evaluate((w) => Object.assign(document.querySelector('[data-sheet-panel]').closest('.card').style, { flex: 'none', minWidth: '0', width: `${w}px` }), w);
  await page.waitForTimeout(80);
};

/** Every pair of controls or words that touch, and everything cut off, as text. Words with a title may end in dots. */
const faults = () =>
  page.evaluate(() => {
    const root = document.querySelector('[data-sheet-panel]');
    const strip = root.querySelector('.sp-said'); // lies over the list on purpose
    const shown = (e) => {
      for (let x = e; x && x !== root; x = x.parentElement) {
        const s = getComputedStyle(x);
        if (s.visibility === 'hidden' || s.display === 'none' || x.classList.contains('sr-only')) return false;
      }
      return true;
    };
    const boxes = [];
    const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const n = words.currentNode;
      const el = n.parentElement;
      if (!n.data.trim() || !shown(el)) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      const lh = parseFloat(getComputedStyle(el).lineHeight);
      for (const q of r.getClientRects()) {
        const over = lh && q.height > lh ? (q.height - lh) / 2 : 0;
        const b = { name: n.data.trim(), el, l: q.left, r: q.right, t: q.top + over, b: q.bottom - over };
        for (let x = el; x && x !== root; x = x.parentElement) {
          if (getComputedStyle(x).overflow === 'visible') continue;
          const k = x.getBoundingClientRect();
          Object.assign(b, { l: Math.max(b.l, k.left), r: Math.min(b.r, k.right), t: Math.max(b.t, k.top), b: Math.min(b.b, k.bottom) });
        }
        if (b.r - b.l > 1 && b.b - b.t > 1) boxes.push(b);
      }
    }
    const texts = boxes.length;
    for (const el of root.querySelectorAll('button, input, select, textarea')) {
      const q = el.getBoundingClientRect();
      if (q.width && shown(el)) boxes.push({ name: el.getAttribute('aria-label') || el.innerText || el.tagName, el, l: q.left, r: q.right, t: q.top, b: q.bottom });
    }
    const out = new Set();
    const edge = root.getBoundingClientRect();
    boxes.forEach((a, i) => {
      if (a.r > edge.right + 0.5 || a.l < edge.left - 0.5) out.add(`outside the panel: ${a.name}`);
      boxes.slice(i + 1).forEach((b, j) => {
        if (a.el.contains(b.el) || b.el.contains(a.el) || (strip && strip.contains(a.el) !== strip.contains(b.el))) return;
        const both = i < texts && i + 1 + j < texts;
        if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > (both ? 4 : 1.5)) out.add(`${a.name} x ${b.name}`);
      });
    });
    for (const e of root.querySelectorAll('*'))
      if (e.clientWidth > 4 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && shown(e) && !e.closest('[title]')) out.add(`cut off: ${e.innerText || e.value}`);
    for (const e of root.querySelectorAll('.sp-was')) if (e.firstElementChild.getBoundingClientRect().top > e.getBoundingClientRect().top + 2) out.add(`status not shown: ${e.innerText}`);
    return [...out];
  });

try {
  for (const [name, o] of Object.entries(STATES)) {
    for (const look of ['band', 'proof']) {
      await open(o, { look });
      const bad = [];
      for (const w of WIDTHS) {
        await setWidth(w);
        bad.push(...(await faults()).map((f) => `${w}px ${f.replace(/\s+/g, ' ')}`));
        if (process.env.SHOTS) await page.locator('[data-sheet-panel]').screenshot({ path: join(process.env.SHOTS, `${look}-${name.replace(/\W+/g, '-')}-${w}.png`) });
      }
      check(`${look}, ${name}: nothing overlaps or is cut off`, !bad.length, bad.slice(0, 6).join('\n      '));
    }
  }

  // Pausing and going on again: everything stays where it was, and the notes found meanwhile push nothing away.
  const places = () => page.evaluate(() => [...document.querySelectorAll('.sp-now button, .sp-time, .sp-quiet, .qn-go, .sp-row')].map((e) => ((q) => `${Math.round(q.left)},${Math.round(q.top)},${Math.round(q.height)}`)(e.getBoundingClientRect())).join(' '));
  await open({ paused: null });
  await setWidth(376);
  const before = await places();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: /^Resume/ }).waitFor();
  check('pausing moves nothing', (await places()) === before);
  const notes = page.getByRole('button', { name: /^Open relevant notes/ });
  await page.waitForFunction(() => /page \d/.test(document.querySelector('.qn-go')?.textContent ?? ''), null, { timeout: 30_000 });
  check('the notes for the question name a page and the words on it', /page \d+.*Mentions .*compact/s.test(await notes.innerText()), await notes.innerText());
  check('finding them moves nothing', (await places()) === before);
  const at = (await notes.innerText()).match(/page (\d+)/)[1];
  check('nothing opened by itself', page.url().includes('#/sheet/'));
  await notes.click();
  await page.waitForFunction(() => location.hash.startsWith('#/library/'));
  check('a press opens the notes at that page', page.url().endsWith(at === '1' ? 'notes-5' : `notes-5?page=${at}`), page.url());
  await open({}, { full: true });
  await page.getByRole('button', { name: /^Notes, page \d/ }).waitFor({ timeout: 30_000 });
  check('at full size the notes are in the bar', true);
  check('no errors on the page', !errors.length, errors.join('\n      '));
} finally {
  await browser.close();
  server.close();
  if (made) rmSync(made, { recursive: true, force: true });
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
