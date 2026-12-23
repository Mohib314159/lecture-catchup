// Times three things in headless Chromium against the built web app with synthetic data.
// Usage: node benchmarks/app-timings.mjs     (WEB_DIST=<folder> to time an existing build)
// Headless Linux with local files: not Edge on Windows. No sign-in, first import or network.
import { environment, saveSection, stats } from './lib/common.mjs';
import { buildWeb, chromium, serve } from './lib/browser.mjs';
import { PLAN_CASES, planState } from './fixtures/plan.mjs';

const RUNS = 25;
const WARMUP = 2;
const VIEWPORT = { width: 1440, height: 900 };
const PLAN_VISIBLE = `section[aria-label="Today's list"] li[role="option"]`;
const OPEN_SHEET = `section[aria-label="Today's list"] button[aria-label="Open sheet"]`;
const TIMER_RUNNING = 'section[aria-label="Question timer"] button[title^="Pause"]';
const FIRST_HIT = '[data-hit="0"]';

process.env.TZ = 'Europe/London';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const state = planState('5-modules', today);
for (const s of state.sheets) {
  if (s.done) continue;
  s.questions = Array.from({ length: 6 }, (_, i) => ({ id: `${s.id}-q${i + 1}`, label: String(i + 1), status: 'not-started', activeSec: 0, page: 1, origin: 'manual' }));
}

/** Resolves (in the page) with performance.now() on the first painted frame where `selector` exists. */
const painted = (selector) =>
  `new Promise((done) => {
    const look = () => {
      if (!document.querySelector(${JSON.stringify(selector)})) return false;
      seen.disconnect();
      requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now())));
      return true;
    };
    const seen = new MutationObserver(() => look());
    seen.observe(document, { subtree: true, childList: true, attributes: true });
    look();
  })`;

const web = buildWeb();
const server = await serve(web);
const browser = await chromium.launch();
const env = environment();
const samples = { coldOpen: [], sheetOpen: [], search: [] };
const problems = [];

for (let run = -WARMUP; run < RUNS; run++) {
  // A new context each time: empty HTTP cache, no saved timer or session.
  const context = await browser.newContext({ viewport: VIEWPORT, timezoneId: 'Europe/London' });
  await context.addInitScript(
    ({ json, plan }) => {
      if (!sessionStorage.getItem('bench:seeded')) {
        localStorage.setItem('lc:state', json);
        localStorage.setItem('lc:welcomeSeen', '1');
        sessionStorage.setItem('bench:seeded', '1');
      }
      window.__planVisible = eval(plan);
    },
    { json: JSON.stringify(state), plan: painted(PLAN_VISIBLE) },
  );
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));

  await page.goto(`${server.url}/#/today`);
  const cold = await page.evaluate(() => window.__planVisible);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);

  // Start: the click event in the page. End: the lap timer's Pause button is painted.
  await page.evaluate((wait) => {
    let t0;
    window.addEventListener('click', (e) => (t0 ??= e.timeStamp), { capture: true, once: true });
    window.__sheet = eval(wait).then((t1) => t1 - t0);
  }, painted(TIMER_RUNNING));
  await page.locator(OPEN_SHEET).first().click();
  const sheet = await page.evaluate(() => window.__sheet);

  await page.evaluate(() => (location.hash = '#/search'));
  const box = page.getByLabel('Search everything');
  await box.waitFor();
  await page.waitForTimeout(600); // the index is built in the background
  // Start: the input event of one keystroke-sized insert. End: the first result is painted.
  await page.evaluate((wait) => {
    let t0;
    window.addEventListener('input', (e) => (t0 ??= e.timeStamp), { capture: true, once: true });
    window.__search = eval(wait).then((t1) => t1 - t0);
  }, painted(FIRST_HIT));
  await box.focus();
  await page.keyboard.insertText('compactness');
  const search = await page.evaluate(() => window.__search);

  if (run >= 0) {
    samples.coldOpen.push(cold);
    samples.sheetOpen.push(sheet);
    samples.search.push(search);
  }
  await context.close();
}
const chromiumVersion = browser.version();
await browser.close();
server.close();

const c = PLAN_CASES['5-modules'];
const fixture = `${c.modules} modules, ${c.lectures} lectures, ${c.sheets} sheets (6 questions on each unfinished sheet)`;
const metric = (id, start, end, values) => ({ id, kind: 'observed-synthetic', fixture, seed: c.seed, warmups: WARMUP, iterations: RUNS, unit: 'ms', start, end, value: stats(values) });
const metrics = [
  metric('app/cold-open-to-today-plan', 'navigation start, empty cache', `first painted frame with ${PLAN_VISIBLE}`, samples.coldOpen),
  metric('app/open-sheet-to-timer-running', 'click on Open sheet in Today', `first painted frame with ${TIMER_RUNNING}`, samples.sheetOpen),
  metric('app/search-keystroke-to-results', 'input event, index already built', `first painted frame with ${FIRST_HIT}`, samples.search),
];
for (const m of metrics) console.log(`${m.id.padEnd(36)} n=${m.iterations}  median ${m.value.median} ms  p95 ${m.value.p95} ms  max ${m.value.max} ms`);
if (problems.length) console.log('page errors:', [...new Set(problems)].join(' | '));

saveSection('appTimings', {
  note: 'Headless Chromium on Linux, web build served from 127.0.0.1. Not Edge on Windows, not the extension. No sign-in, first import, network or PDF rendering. Ends are on a painted frame (about 16 ms steps).',
  environment: { ...env, chromium: chromiumVersion, viewport: VIEWPORT, loadAverageAtEnd: environment().loadAverage },
  pageErrors: [...new Set(problems)],
  metrics,
});
