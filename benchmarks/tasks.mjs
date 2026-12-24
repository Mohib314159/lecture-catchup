// Everyday study tasks in the real built extension and app: how many clicks and keys each one takes,
// and how long the app needs after the last of them. SIMULATED Echo360 pages and made-up data only.
// Usage: node benchmarks/tasks.mjs     (EXT_DIR / WEB_DIST=<folder> to use existing builds; ONLY=a,b to run some tasks)
// Never reaches the real Echo360, Moodle, Warwick or ChatGPT: all other host names are made unresolvable.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, environment, loadTs, saveSection, stats } from './lib/common.mjs';
import { buildExtension, buildWeb, chromium } from './lib/browser.mjs';

const N = Number(process.env.N) || 10;
const WARMUPS = 1;
const ONLY = process.env.ONLY?.split(',');
const HOST = 'https://echo360.org.uk';
const lessonId = (i) => `G_abc_2026-10-1${i}T10:00:00.000_2026-10-1${i}T11:00:00.000`;
const lessonUrl = (i) => `${HOST}/lesson/${lessonId(i)}/classroom`;
const fixtures = join(ROOT, 'extension/test/e2e-fixtures');
const video = readFileSync(join(fixtures, 'lecture.webm'));
const lessonHtml = readFileSync(join(fixtures, 'lesson.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what, fn, ms = 15_000, step = 10) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e.message.split('\n')[0];
    }
    await sleep(step);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/* ---------------------------------------------------------------- made-up data */

const { DEMO_RESOURCES } = await loadTs('demo', 'core/src/demo.ts');
const pdfs = DEMO_RESOURCES.map((r) => {
  const bytes = readFileSync(join(ROOT, 'demo', 'fixtures', r.file));
  return { ...r, bytes, hash: createHash('sha256').update(bytes).digest('hex') };
});
const MOD = DEMO_RESOURCES[0].moduleId;

function library() {
  const now = new Date().toISOString();
  return {
    syncedAt: now,
    resources: Object.fromEntries(pdfs.map((p, i) => [p.id, {
      id: p.id, courseId: 1, moduleId: p.moduleId, title: p.title, kind: p.kind, modType: 'resource',
      url: 'https://moodle.warwick.ac.uk/', fileName: p.file, mimeType: 'application/pdf', week: p.week, position: i,
      firstSeenAt: now, lastSeenAt: now,
      cached: { hash: p.hash, size: p.bytes.length, mimeType: 'application/pdf', cachedAt: now, checkedAt: now },
    }])),
  };
}

const today = () => new Intl.DateTimeFormat('en-CA').format(new Date());
const mod = (id, name) => ({ id, code: 'MA270', name, color: '#7C8CF8', priority: 2, playbackSpeed: 2, overhead: 0.35 });
const lecture = (moduleId, index, lesson, title) => ({ id: `${moduleId}-l${index}`, moduleId, index, title, durationMin: 60, watchedFraction: 0, done: false, source: 'echo360', echoLessonId: lessonId(lesson), url: lessonUrl(lesson) });
const pdfSheet = () => ({ id: 's5', moduleId: MOD, title: 'Problem Sheet 5: Compactness', estMin: 60, afterLecture: 0, progress: 0, done: false, source: 'manual', resourceId: pdfs[0].id, resourceLink: 'manual' });
const plainSheet = () => ({
  id: 's1', moduleId: MOD, title: 'Sheet 1', estMin: 60, afterLecture: 0, progress: 0, done: false, source: 'manual',
  questions: Array.from({ length: 6 }, (_, i) => ({ id: `q${i + 1}`, label: String(i + 1), status: 'not-started', activeSec: 0, origin: 'manual' })),
});

function state({ modules = [mod(MOD, 'Analysis')], lectures = [], sheets = [], tracking = {}, weekly = 960, targetWeeks = 1 } = {}) {
  return {
    version: 3, modules, lectures, sheets,
    availability: { weekly: Array(7).fill(weekly), overrides: {} },
    settings: { startDate: today(), targetWeeks, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
    sessions: [],
    // Watching is simulated by seeking, so no minimum coverage. No background site preparation.
    prefs: {
      tracking: { autoTickMinCoverage: 0, ...tracking },
      desktop: { prepareSitesOnLaunch: false, studyFullscreen: false, openOnBrowserStart: false },
      library: { autoCacheModules: [], maxCacheMB: 500, hideSolutions: true, autoCacheAll: false },
    },
    isSample: false,
  };
}

/* ---------------------------------------------------------------- the browser */

const dist = buildExtension(process.env.EXT_DIR ? undefined : buildWeb());
const env = environment();
const profile = mkdtempSync(join(tmpdir(), 'catchup-tasks-'));
const context = await chromium.launchPersistentContext(profile, {
  headless: true,
  channel: 'chromium',
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--autoplay-policy=no-user-gesture-required', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  ignoreDefaultArgs: ['--headless'],
});
await context.addInitScript(() => {
  try {
    localStorage.setItem('lc:welcomeSeen', '1');
  } catch {}
});
await context.route(/^https:\/\/chatgpt\.com\//, (route) => route.abort());
await context.route(/^https:\/\/echo360\.org\.uk\/.*/, async (route) => {
  if (new URL(route.request().url()).pathname !== '/fixtures/lecture.webm') return route.fulfill({ status: 200, contentType: 'text/html', body: lessonHtml });
  const range = route.request().headers().range;
  const headers = { 'content-type': 'video/webm', 'accept-ranges': 'bytes' };
  if (!range) return route.fulfill({ status: 200, headers, body: video });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const from = Number(m[1]) || 0;
  const to = m[2] ? Math.min(Number(m[2]), video.length - 1) : video.length - 1;
  return route.fulfill({ status: 206, headers: { ...headers, 'content-range': `bytes ${from}-${to}/${video.length}` }, body: video.subarray(from, to + 1) });
});
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const base = `chrome-extension://${new URL(worker.url()).host}`;
const stored = (key = 'lc:state') => worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
const pageErrors = [];
context.on('weberror', (e) => pageErrors.push(e.error().message));

// Let the new-install window save its empty state before anything is seeded.
await waitFor('first start', () => stored(), 20_000, 200);
const keeper = await context.newPage();
for (const p of context.pages()) if (p !== keeper) await p.close().catch(() => {});

/** The three demo PDFs into the app's offline store, as if downloaded (once: it survives resets). */
async function putPdfs(page) {
  for (const p of pdfs) {
    await page.evaluate(async ([hash, b64]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const db = await new Promise((ok, fail) => {
        const req = indexedDB.open('catchup-library', 1);
        req.onupgradeneeded = () => ['files', 'text'].forEach((s) => req.result.objectStoreNames.contains(s) || req.result.createObjectStore(s, { keyPath: 'hash' }));
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
      await new Promise((ok, fail) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put({ hash, blob: new Blob([bytes], { type: 'application/pdf' }), mimeType: 'application/pdf', size: bytes.length, storedAt: new Date().toISOString() });
        tx.oncomplete = ok;
        tx.onerror = () => fail(tx.error);
      });
      db.close();
    }, [p.hash, p.bytes.toString('base64')]);
  }
}
{
  const page = await context.newPage();
  await page.goto(`${base}/popup/popup.html`);
  await putPdfs(page);
  await page.close();
}

let app;
let openedAt = 0;
/** Close every window, put the made-up data in place and open the app on Today. `clock` moves the app's date. */
async function reset(data, { watch, clock } = {}) {
  for (const p of context.pages()) if (p !== keeper) await p.close().catch(() => {});
  const blank = await context.newPage();
  await blank.goto(`${base}/popup/popup.html`);
  await blank.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('lc:welcomeSeen', '1');
  });
  await blank.close();
  await worker.evaluate(async (items) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set(items);
  }, { 'lc:state': { ...data, updatedAt: new Date().toISOString() }, 'lc:library': library(), ...(watch ? { 'lc:watch': watch } : {}) });
  app = await context.newPage();
  if (clock) await app.clock.install({ time: clock });
  openedAt = performance.now();
  await app.goto(`${base}/app/index.html`);
  await app.getByRole('navigation').first().waitFor();
  return app;
}

const studyPage = () => context.pages().find((p) => p.url().startsWith(HOST) || p.url().startsWith('chrome-error:'));
/** The lecture window showing this lesson with its player ready. */
async function playerReady(i) {
  return waitFor(`lecture ${i} ready`, async () => {
    const page = context.pages().find((p) => p.url().includes(lessonId(i)));
    if (!page) {
      // A new window can start loading before the simulated page is in place: the timing would be worthless.
      if (studyPage()?.url().startsWith('chrome-error:')) throw new Error('window load race');
      return null;
    }
    return (await page.evaluate(() => document.getElementById('v')?.readyState >= 1)) ? page : null;
  });
}
const overlay = (page, act) => page.locator(`[data-lc-overlay] [data-act="${act}"]`);
/** Point at the dot, press More, press the button. */
const pressMore = async (page, act) => {
  await overlay(page, 'rest').hover();
  await overlay(page, 'more').click();
  await overlay(page, act).click();
};
const startStudying = () => app.getByRole('button', { name: /Start studying/ });
const painted = () => app.evaluate(() => [...document.querySelectorAll('.lc-pdf-canvas-host canvas')].some((c) => c.width > 1 && c.checkVisibility({ visibilityProperty: true })));
const timerTitle = () => app.evaluate(() => document.querySelector('section[aria-label="Question timer"] [title]')?.textContent ?? null);
const lapRunning = () => app.evaluate(() => Object.values(JSON.parse(localStorage.getItem('lc:laps') || '{}').sheets ?? {}).some((r) => r.since));
const sheetRecord = async (id) => (await stored()).sheets.find((s) => s.id === id);
const openSheetButton = () => app.getByRole('region', { name: 'Next up' }).getByRole('button', { name: 'Open sheet' });
const pageBox = () => app.getByRole('textbox', { name: 'Page number' }).filter({ visible: true }).first();
/** The PDF sheet open from Today, page painted, question 1 timing. */
async function sheetOpen() {
  await waitFor('sheet page and timer', async () => (await painted()) && (await lapRunning()) && (await timerTitle()) === '1', 20_000);
}

/* ---------------------------------------------------------------- measuring */

const metrics = [];
const report = [];
const observed = (what) => ({ what, how: 'observed' });
const fixture = 'made-up modules, lectures and sheets on a simulated Echo360 page';

function record(id, { start, end, actions, samples, warmupMs, extra = {}, reason, readyFrom = 'the last user action' }) {
  const assumed = actions?.filter((a) => a.how.startsWith('assumed')).length ?? 0;
  metrics.push({ id, kind: 'counted-on-simulated-pages', fixture, seed: null, warmups: null, iterations: 1, unit: 'operations', value: actions ? actions.length : null, observedPresses: actions ? actions.length - assumed : null, assumedPresses: actions ? assumed : null, start, end, actions, ...extra, ...(reason ? { reason } : {}) });
  const s = samples?.length ? stats(samples) : null;
  metrics.push({ id: `${id}/ready`, kind: 'observed-synthetic', fixture, seed: null, warmups: WARMUPS, iterations: samples?.length ?? 0, unit: 'ms', value: s ? s.median : null, min: s?.min ?? null, max: s?.max ?? null, warmupMs: warmupMs ?? null, readyFrom, ...(reason ? { reason } : {}) });
  report.push({ id, actions: actions?.length ?? null, readyMs: s ? `${Math.round(s.median)} (${Math.round(s.min)} to ${Math.round(s.max)}) n=${samples.length}` : 'null', note: reason ?? '' });
  console.log(`${id}: ${actions?.length ?? 'null'} actions, ${report.at(-1).readyMs} ms ${reason ?? ''}`);
}

/** Warm-up then N runs. `act` ends with the last user action; `ready` resolves when the end state is there. */
async function repeat({ setup, act, ready, after }, n = N) {
  const samples = [];
  let warmupMs = null;
  let failures = 0;
  let extra;
  for (let i = 0; samples.length < n; ) {
    try {
      await setup?.(i);
      const t0 = await act(i);
      extra = await ready(i);
      const ms = performance.now() - t0;
      await after?.(i);
      if (i < WARMUPS) warmupMs = Math.round(ms);
      else samples.push(ms);
      i++;
    } catch (e) {
      console.log(`  retry: ${e.message.split('\n')[0]}`);
      if (++failures > 3) throw e;
    }
  }
  return { samples, warmupMs, extra, discarded: failures };
}

/** Do something and give back the time it started. */
const timed = async (fn) => {
  const t0 = performance.now();
  await fn();
  return t0;
};

async function task(id, fn) {
  if (ONLY && !ONLY.some((o) => id.startsWith(o))) return;
  const t0 = Date.now();
  try {
    await fn();
  } catch (e) {
    record(id, { reason: e.message.split('\n')[0] });
  }
  console.log(`  (${Math.round((Date.now() - t0) / 1000)} s)`);
}

/* ---------------------------------------------------------------- the tasks */

/** What the app's study session and timer think is being studied. */
const appSession = () => app.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('lc:session') ?? 'null');
  const t = JSON.parse(localStorage.getItem('lc:timer') ?? 'null');
  return { phase: s?.phase ?? null, current: s?.current?.key ?? null, timing: t?.task?.refId ?? null };
});

const oneModule = () => state({ lectures: [lecture(MOD, 1, 0, 'Compactness in metric spaces'), lecture(MOD, 2, 1, 'Sequential compactness')] });
const twoModules = () => state({ modules: [mod(MOD, 'Analysis'), mod('m2', 'Algebra')], lectures: [lecture(MOD, 1, 0, 'Compactness in metric spaces'), lecture('m2', 1, 2, 'Quotient groups')] });

await task('launch-lecture', async () => {
  const r = await repeat({
    setup: () => reset(oneModule()),
    act: () => timed(() => startStudying().click()),
    ready: () => playerReady(0),
  });
  record('launch-lecture', { ...r, start: 'app open on Today, no lecture window', end: 'lecture page open, video readyState >= 1', actions: [observed('click Start studying')], extra: { discardedRuns: r.discarded } });
});

/** Lecture 1 open in the extension's own lecture window, marked done by hand or not. */
async function lectureOpen(data) {
  await reset(data);
  await startStudying().click();
  const page = await playerReady(0);
  await overlay(page, 'next-task').waitFor({ state: 'attached' });
  return page;
}

await task('next-lecture-same-module', async () => {
  let page;
  const r = await repeat({
    setup: async () => {
      page = await lectureOpen(oneModule());
      await overlay(page, 'next-lecture').waitFor({ state: 'attached' });
    },
    act: () => timed(() => pressMore(page, 'next-lecture')),
    ready: () => playerReady(1),
  });

  // The automatic version, once: watch to the end window and press nothing.
  const auto = await (async () => {
    page = await lectureOpen(oneModule());
    await page.evaluate(() => { const v = document.getElementById('v'); v.muted = true; return v.play(); });
    await sleep(1200);
    await page.evaluate(() => (document.getElementById('v').currentTime = 69)); // simulated watching, far enough from the end for the countdown to finish
    const text = await waitFor('countdown', () => page.locator('[data-lc-overlay] [data-countdown]').textContent({ timeout: 200 }), 10_000, 100);
    const t0 = performance.now();
    await playerReady(1);
    return { actions: 0, countdownText: text.replace(/\d+ s$/, 'N s'), countdownSec: Number(/(\d+) s$/.exec(text)?.[1]), countdownShownToNextReadyMs: Math.round(performance.now() - t0) };
  })().catch((e) => ({ actions: null, reason: e.message.split('\n')[0] }));
  console.log(`  automatic advance: ${JSON.stringify(auto)}`);
  record('next-lecture-same-module', { ...r, start: 'lecture 1 open', end: 'lecture 2 of the same module open, player ready', actions: [observed('player: More'), observed('player: Next lecture')], extra: { automaticAdvance: auto, discardedRuns: r.discarded } });
});

await task('next-lecture-other-module', async () => {
  let page;
  let sessionAfter;
  const r = await repeat({
    setup: async () => (page = await lectureOpen(twoModules())),
    act: () => timed(() => pressMore(page, 'next-task')),
    ready: () => playerReady(2),
    after: async (i) => {
      if (i < WARMUPS + N - 1) return; // look once, at the end
      await sleep(1500);
      sessionAfter = await appSession();
    },
  });
  console.log(`  session after Next task: ${JSON.stringify(sessionAfter)}`);
  // The same move after the lecture was marked complete on the player, once.
  const sessionAfterFinished = await (async () => {
    page = await lectureOpen(twoModules());
    await pressMore(page, 'complete');
    await sleep(1500);
    await page.locator('[data-lc-overlay]').getByRole('button', { name: /^Next (planned )?task/ }).filter({ visible: true }).first().click();
    await playerReady(2);
    await sleep(2500);
    return appSession();
  })().catch((e) => ({ reason: e.message.split('\n')[0] }));
  console.log(`  session after completing then Next task: ${JSON.stringify(sessionAfterFinished)}`);
  record('next-lecture-other-module', { ...r, start: 'lecture of module A open (session running), next planned task is a lecture of module B', end: 'module B lecture open, player ready', actions: [observed('player: More'), observed('player: Next task')], extra: { appSessionAfterwards: sessionAfter, appSessionAfterCompletingFirst: sessionAfterFinished, discardedRuns: r.discarded } });
});

await task('open-sheet', async () => {
  const r = await repeat({
    setup: () => reset(state({ sheets: [pdfSheet()] })),
    act: () => timed(() => startStudying().click()),
    ready: sheetOpen,
  });
  record('open-sheet', { ...r, start: 'app on Today, sheet PDF cached, never opened (questions not yet read)', end: 'page canvas painted, question 1 timer running', actions: [observed('click Start studying')] });
});

await task('reopen-sheet', async () => {
  await reset(state({ sheets: [pdfSheet()] }));
  await openSheetButton().click();
  await sheetOpen();
  for (const next of ['2(a)', '2(b)', '2(c)', '3(a)']) {
    await app.keyboard.press('s');
    await waitFor(`question ${next}`, async () => (await timerTitle()) === next);
  }
  await pageBox().fill('2');
  await pageBox().press('Enter');
  await waitFor('page 2 saved', async () => (await sheetRecord('s5')).lastPage === 2);
  const seen = [];
  const r = await repeat({
    setup: async () => {
      await app.getByRole('button', { name: 'Back to Today' }).click();
      await openSheetButton().waitFor();
    },
    act: () => timed(() => openSheetButton().click()),
    ready: async () => {
      await waitFor('sheet reopened', async () => (await painted()) && (await lapRunning()), 15_000);
      await waitFor('page restored', async () => (await pageBox().inputValue()) === '2', 3000).catch(() => {});
      const got = { question: await timerTitle(), page: await pageBox().inputValue() };
      seen.push(got);
      return got;
    },
  });
  const restored = seen.every((s) => s.question === '3(a)' && s.page === '2');
  console.log(`  restored: ${restored} ${JSON.stringify(seen.at(-1))}`);
  record('reopen-sheet', { ...r, start: 'sheet left on page 2, question 3(a), back on Today', end: 'same question timing, same page', actions: [observed('click Open sheet')], extra: { restoredEveryRun: restored, left: { question: '3(a)', page: '2' }, lastRestored: seen.at(-1) } });
});

await task('six-questions', async () => {
  const r = await repeat({
    setup: async () => {
      await reset(state({ sheets: [plainSheet()] }));
      await startStudying().click();
      await waitFor('timer', async () => (await timerTitle()) === '1' && (await lapRunning()));
    },
    act: async () => {
      for (let q = 1; q <= 5; q++) {
        await app.keyboard.press('s');
        await waitFor(`question ${q + 1}`, async () => (await timerTitle()) === String(q + 1));
      }
      return timed(() => app.keyboard.press('s'));
    },
    ready: async () => {
      const sheet = await waitFor('six laps', async () => {
        const s = await sheetRecord('s1');
        return s.done && s.questions.every((q) => q.laps?.length === 1 && q.status === 'solved') ? s : null;
      });
      return sheet.questions.length;
    },
  });
  record('six-questions', { ...r, start: 'sheet open, question 1 timing', end: 'six laps stored, each solved, sheet done', actions: [1, 2, 3, 4, 5, 6].map((q) => observed(`S (question ${q} solved)`)) });
});

await task('reveal-solution', async () => {
  const backs = [];
  let n = 0;
  const reveal = () => app.getByRole('button', { name: /^(Show solutions anyway|Reveal solutions)$/ }).first();
  const solutionsShown = async () => (await app.getByRole('tab', { name: 'Solutions' }).getAttribute('aria-selected', { timeout: 100 })) === 'true' && (await painted()) && (await app.getByText('Opening the solutions').count()) === 0;
  const r = await repeat({
    setup: async () => {
      await reset(state({ sheets: [pdfSheet()] }));
      await startStudying().click();
      await sheetOpen();
      await reveal().waitFor();
    },
    act: () => timed(() => reveal().click()),
    ready: () => waitFor('solutions painted', solutionsShown),
    after: async (i) => {
      const t0 = await timed(() => app.getByRole('tab', { name: 'Sheet', exact: true }).click());
      await waitFor('sheet again', async () => (await app.getByRole('tab', { name: 'Sheet', exact: true }).getAttribute('aria-selected')) === 'true' && (await painted()));
      if (i >= WARMUPS) backs.push(performance.now() - t0);
      n++;
    },
  });
  record('reveal-solution', { ...r, start: 'sheet open, solutions matched and still hidden', end: 'solutions page painted', actions: [observed('click Show solutions anyway')] });
  record('reveal-solution-back', { samples: backs, start: 'solutions showing', end: 'sheet page visible again', actions: [observed('click the Sheet tab')] });
});

await task('relevant-notes', async () => {
  await reset(state({ sheets: [pdfSheet()] }));
  await startStudying().click();
  await sheetOpen();
  const viewer = () => app.getByRole('dialog').filter({ has: app.getByRole('textbox', { name: 'Page number' }) }).first();
  const actions = [];
  const backs = [];
  const r = await repeat({
    act: async () => {
      actions.length = 0;
      let t0 = await timed(() => app.getByRole('button', { name: 'Open relevant notes' }).click());
      actions.push(observed('click Open relevant notes'));
      const picked = app.getByRole('dialog').getByRole('button', { name: /Compactness|Chapter/ }).first();
      const what = await waitFor('notes or a picker', async () => (/#\/library\//.test(app.url()) ? 'viewer' : (await picked.isVisible()) ? 'picker' : null), 20_000);
      if (what === 'picker') {
        t0 = await timed(() => picked.click());
        actions.push(observed('click the notes file in the list'));
      }
      return t0;
    },
    ready: () => waitFor('notes painted', async () => /#\/library\//.test(app.url()) && (await viewer().locator('canvas').first().isVisible())),
    after: async (i) => {
      const t0 = await timed(() => viewer().getByRole('button', { name: 'Close' }).click());
      await waitFor('back on the sheet', async () => app.url().includes('#/sheet/s5') && (await timerTitle()) === '1' && (await painted()));
      if (i >= WARMUPS) backs.push(performance.now() - t0);
    },
  });
  record('relevant-notes', { ...r, start: 'sheet open', end: 'matched notes page painted', actions });
  record('relevant-notes-back', { samples: backs, start: 'notes showing', end: 'same sheet and question again', actions: [observed('click Close')] });
});

await task('ask-chatgpt', async () => {
  let clip;
  const r = await repeat({
    setup: async () => {
      await reset(state({ sheets: [pdfSheet()] }));
      await startStudying().click();
      await sheetOpen();
      await app.evaluate(() => navigator.clipboard.writeText('empty')).catch(() => {});
    },
    act: async () => {
      await app.getByRole('button', { name: 'Hint for question 1' }).click();
      const send = app.getByRole('complementary', { name: 'ChatGPT' }).getByRole('button', { name: /Copy & open ChatGPT/ });
      return timed(() => send.click());
    },
    ready: () => waitFor('copied', () => app.getByText('Copied with the page.').first().isVisible()),
    after: async () => {
      // Read the clipboard the way a student would: paste it.
      await app.bringToFront();
      await app.evaluate(() => {
        window.__clip = null;
        const box = document.createElement('textarea');
        document.body.append(box);
        box.addEventListener('paste', (e) => {
          e.preventDefault();
          const png = [...e.clipboardData.items].find((i) => i.type === 'image/png')?.getAsFile();
          window.__clip = { types: [...e.clipboardData.types], textChars: e.clipboardData.getData('text/plain').length, imageBytes: png?.size ?? 0 };
          box.remove();
        });
        box.focus();
      });
      await app.keyboard.press('Control+v');
      clip = await waitFor('paste', () => app.evaluate(() => window.__clip), 3000);
      if (!clip.textChars || !clip.imageBytes) throw new Error(`clipboard incomplete: ${JSON.stringify(clip)}`);
    },
  });
  console.log(`  clipboard: ${JSON.stringify(clip)}`);
  record('ask-chatgpt', { ...r, start: 'sheet open, question 1', end: 'prompt text and page picture on the clipboard (checked); pasting into ChatGPT not counted', actions: [observed('click Hint for question 1'), observed('click Copy & open ChatGPT')], extra: { clipboard: clip } });
});

await task('resume-lecture', async () => {
  // Leave a lecture part-way once, for real, and keep what the extension saved.
  await reset(oneModule());
  await startStudying().click();
  const page = await playerReady(0);
  await overlay(page, 'next-task').waitFor({ state: 'attached' });
  await page.evaluate(() => { const v = document.getElementById('v'); v.muted = true; v.currentTime = 40; return v.play(); });
  await sleep(2500);
  await page.evaluate(() => { document.getElementById('v').pause(); window.dispatchEvent(new Event('pagehide')); });
  await sleep(1500);
  await page.close();
  await sleep(1500);
  const watch = await stored('lc:watch');
  const data = await stored();
  const saved = watch?.[lessonId(0)]?.positionSec;
  if (!(saved > 35)) throw new Error(`no saved position (got ${saved})`);
  let at;
  let label;
  const resume = () => app.getByRole('button', { name: /^(Resume|Continue)\b/ }).first();
  const r = await repeat({
    setup: async () => {
      await reset(data, { watch });
      await startStudying().waitFor();
    },
    act: async () => {
      label = (await resume().isVisible()) ? resume() : startStudying();
      return timed(() => label.click());
    },
    ready: async () => {
      const p = await playerReady(0);
      at = await waitFor('saved position', async () => {
        const t = await p.evaluate(() => document.getElementById('v').currentTime);
        return Math.abs(t - saved) <= 5 ? t : null;
      });
    },
  });
  console.log(`  saved ${saved}, reopened at ${at}`);
  record('resume-lecture', { ...r, start: `lecture left at about ${Math.round(saved)} s, lecture window closed, app on Today`, end: 'lecture reopened within 5 s of the saved time', actions: [observed('click the Today button that reopens it')], extra: { savedSec: saved, reopenedSec: at, discardedRuns: r.discarded } });
});

for (const kind of ['lecture', 'sheet']) {
  await task(`search-open-${kind}`, async () => {
    const name = kind === 'lecture' ? 'Sequential compactness' : 'Problem Sheet 5';
    const data = () => ({ ...oneModule(), sheets: [{ ...pdfSheet(), afterLecture: 2 }] });
    const dialog = () => app.getByRole('dialog');
    // A sheet is listed twice: the PDF file (opens in the Library) and the problem sheet itself (opens the workspace).
    const hit = () => dialog().getByRole('option').filter({ hasText: name }).filter({ hasNotText: 'Search everything' }).filter({ hasText: kind === 'sheet' ? /· problem sheet/ : /· Lecture/ }).first();
    let enterGoesTo = null;
    let options = null;
    // What Enter alone does with the typed name.
    await reset(data());
    await app.keyboard.press('Control+k');
    await app.keyboard.type(name);
    await hit().waitFor({ timeout: 10_000 });
    options = (await dialog().getByRole('option').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').slice(0, 80));
    await app.keyboard.press('Enter');
    await sleep(800);
    enterGoesTo = context.pages().some((p) => p.url().startsWith(HOST)) ? 'lecture window' : app.url().split('#')[1];
    let firstResultGoesTo = null;
    if (kind === 'sheet') {
      await reset(data());
      await app.keyboard.press('Control+k');
      await app.keyboard.type(name);
      await hit().waitFor();
      await dialog().getByRole('option').nth(1).click();
      await sleep(800);
      firstResultGoesTo = app.url().split('#')[1];
      console.log(`  first result goes to: ${firstResultGoesTo}`);
    }
    console.log(`  Enter alone goes to: ${enterGoesTo}; options: ${JSON.stringify(options.slice(0, 4))}`);
    const r = await repeat({
      setup: () => reset(data()),
      act: async () => {
        await app.keyboard.press('Control+k');
        await app.keyboard.type(name);
        await hit().waitFor();
        return timed(() => hit().click());
      },
      ready: async () => {
        if (kind === 'sheet') return waitFor('sheet painted', async () => app.url().includes('#/sheet/s5') && (await painted()), 8000);
        return waitFor('lecture opened', async () => (await studyPage()?.evaluate(() => document.getElementById('v')?.readyState >= 1)) && studyPage().url().includes(lessonId(1)), 8000);
      },
    }).catch(async (e) => {
      throw new Error(`${e.message.split('\n')[0]}; clicking the result left the app at ${app.url().split('#')[1]}`);
    });
    record(`search-open-${kind}`, { ...r, start: 'app on Today', end: kind === 'sheet' ? 'sheet page painted' : 'that lecture open, player ready', actions: [observed('Ctrl+K'), observed(`type "${name}"`), observed('click the result')], extra: { charsTyped: name.length, firstResultGoesTo, enterAloneGoesTo: enterGoesTo, options } });
  });
}

/* Missed days and fewer hours. */
const backlog = () => state({ modules: [mod(MOD, 'Analysis'), mod('m2', 'Algebra')], lectures: [...Array.from({ length: 12 }, (_, i) => lecture(MOD, i + 1, 0, `Analysis ${i + 1}`)), ...Array.from({ length: 12 }, (_, i) => lecture('m2', i + 1, 2, `Algebra ${i + 1}`))], weekly: 120, targetWeeks: 3 });
/** What Today shows about the finish date and today's work. */
const planShown = () => app.evaluate(() => {
  const text = document.body.innerText;
  return { finish: [...new Set([...text.matchAll(/(?:Finish(?:ing)?|finish(?:ing)?)\s+((?:\w{3,9},? )?\d{1,2} \w{3,9}|Not in reach)/gi)].map((m) => m[1]))], main: document.querySelector('main')?.innerText.replace(/\s+/g, ' ').slice(0, 500) };
});
const planReady = () => waitFor('the plan', async () => ((await planShown()).finish.length ? planShown() : null));

await task('change-hours-today', async () => {
  let before;
  let after;
  const r = await repeat({
    setup: async () => {
      await reset(backlog());
      before = await planReady();
    },
    act: async () => {
      await app.getByRole('button', { name: /Short on time/i }).click();
      await app.getByRole('dialog').getByRole('button', { name: /^30\s?m(in)?$/ }).click();
      return timed(() => app.getByRole('button', { name: 'Use this for today' }).click());
    },
    ready: async () => {
      await waitFor('today updated', async () => (await stored()).availability.overrides[today()] === 30 && (await planShown()).main !== before.main);
      after = await planShown();
    },
  });
  console.log(`  finish before ${JSON.stringify(before.finish)}, with 30 min today ${JSON.stringify(after.finish)}`);
  record('change-hours-today', { ...r, start: 'Today with 120 minutes available', end: 'today set to 30 minutes, list redrawn', actions: [observed('click Short on time today?'), observed('click 30 min'), observed('click Use this for today')], extra: { finishBefore: before.finish, finishAfter: after.finish, todayBefore: before.main, todayAfter: after.main } });
});

// Last: a moved clock applies to every page opened afterwards in this browser.
await task('missed-day-replan', async () => {
  const data = backlog();
  await reset(data);
  await sleep(500);
  const before = await planReady();
  const kept = await stored();
  const later = new Date(Date.now() + 4 * 86_400_000);
  let after;
  const r = await repeat({
    setup: async () => {
      for (const p of context.pages()) if (p !== keeper) await p.close().catch(() => {});
    },
    // Time runs from opening the app: the student does nothing else.
    act: async () => {
      await reset(kept, { clock: later });
      return openedAt;
    },
    ready: async () => (after = await planReady()),
  });
  const changed = JSON.stringify(after.finish) !== JSON.stringify(before.finish);
  console.log(`  finish before ${JSON.stringify(before.finish)}, four days later ${JSON.stringify(after.finish)}`);
  record('missed-day-replan', { ...r, readyFrom: 'opening the app page', start: '24 lectures planned, nothing done, app reopened with the clock four days on', end: 'Today shows a plan and finish date worked out from the new date', actions: [], extra: { finishBefore: before.finish, finishAfter: after.finish, finishChanged: changed, todayBefore: before.main, todayAfter: after.main } });
});

const chromiumVersion = context.browser()?.version() ?? null;
await context.close();
rmSync(profile, { recursive: true, force: true });
env.chromium = chromiumVersion;

console.table(report);
if (pageErrors.length) console.log(`page errors: ${[...new Set(pageErrors)].join('; ')}`);
saveSection('tasks', {
  note: 'Scripted runs of the built extension on simulated Echo360 pages with made-up data. Times run from the start of the last scripted action to the end state, include Playwright overhead, and are not human speed or real network times. Counts leave out sign-in, setup, scrolling, thinking and pressing play.',
  environment: env,
  pageErrors: [...new Set(pageErrors)],
  metrics,
});
