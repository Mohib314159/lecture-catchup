// Counts the clicks and key presses needed for one fixed workflow, by driving the real built
// extension and app against SIMULATED Echo360 pages, and sets a MODELLED by-hand count beside it.
// Workflow: six lectures from six different modules (five module switches), then two sheets of six questions.
// Usage: node benchmarks/actions.mjs     (EXT_DIR=<folder> to use an existing build)
// Never reaches the real Echo360, Moodle or Warwick: all other host names are made unresolvable.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, environment, saveSection } from './lib/common.mjs';
import { buildExtension, buildWeb, chromium } from './lib/browser.mjs';

const HOST = 'https://echo360.org.uk';
const lessonId = (i) => `G_abc_2026-10-1${i}T10:00:00.000_2026-10-1${i}T11:00:00.000`;
const fixtures = join(ROOT, 'extension/test/e2e-fixtures');
const video = readFileSync(join(fixtures, 'lecture.webm'));
const lessonHtml = readFileSync(join(fixtures, 'lesson.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(what, fn, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await Promise.resolve().then(fn).catch(() => null);
    if (got) return got;
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${what}`);
}

function seed() {
  const today = new Intl.DateTimeFormat('en-CA').format(new Date());
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  return {
    version: 3,
    modules: ids.map((id, i) => ({ id, code: `MA27${i}`, name: `Module ${id.toUpperCase()}`, color: '#7C8CF8', priority: 2, playbackSpeed: 2, overhead: 0.35 })),
    lectures: ids.map((id, i) => ({ id: `${id}-l1`, moduleId: id, index: 1, title: `Module ${id.toUpperCase()} lecture 1`, durationMin: 60, watchedFraction: 0, done: false, source: 'echo360', echoLessonId: lessonId(i), url: `${HOST}/lesson/${lessonId(i)}/classroom` })),
    sheets: ['a', 'b'].map((id) => ({
      id: `${id}-s1`, moduleId: id, title: `Sheet ${id.toUpperCase()}`, estMin: 60, afterLecture: 1, progress: 0, done: false, source: 'manual',
      questions: Array.from({ length: 6 }, (_, i) => ({ id: `${id}q${i + 1}`, label: String(i + 1), status: 'not-started', activeSec: 0, origin: 'manual' })),
    })),
    availability: { weekly: Array(7).fill(960), overrides: {} },
    settings: { startDate: today, targetWeeks: 1, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 6 },
    sessions: [],
    // Test shortcuts that change waiting, not the number of presses: no minimum coverage (watching is
    // simulated by seeking), 2 s instead of 10 s before returning, no background site preparation.
    prefs: { tracking: { autoTickMinCoverage: 0 }, desktop: { prepareSitesOnLaunch: false, studyFullscreen: false, autoReturnSec: 2 } },
    isSample: false,
    updatedAt: new Date().toISOString(),
  };
}

async function drive(dist) {
  const profile = mkdtempSync(join(tmpdir(), 'catchup-actions-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: 'chromium',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--autoplay-policy=no-user-gesture-required', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
    ignoreDefaultArgs: ['--headless'],
  });
  try {
    await context.addInitScript(
      () => {
        try {
          localStorage.setItem('lc:welcomeSeen', '1');
        } catch {}
      },
    );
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
    const extId = new URL(worker.url()).host;
    const stored = () => worker.evaluate(async () => (await chrome.storage.local.get('lc:state'))['lc:state']);
    await worker.evaluate((s) => chrome.storage.local.set({ 'lc:state': s }), seed());

    const actions = [];
    const count = (what, how) => actions.push({ what, how });

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
    count('click the toolbar icon', 'assumed (cannot be clicked headless)');
    count('popup: open dashboard', 'observed');
    await popup.click('#openDashboard');
    const app = await waitFor('the app window', () => context.pages().find((p) => p.url().includes('/app/index.html')));
    count('Today: Start studying', 'observed');
    await app.getByRole('button', { name: /Start studying/ }).click();

    const session = () => app.evaluate(() => JSON.parse(localStorage.getItem('lc:session') ?? 'null'));
    const order = [];
    for (let item = 0; item < 8; item++) {
      const current = await waitFor(`item ${item + 1} to start`, async () => {
        const s = await session();
        return s?.phase === 'running' && !order.includes(s.current.key) ? s.current : null;
      });
      order.push(current.key);
      if (current.kind === 'lecture') {
        const lesson = lessonId('abcdef'.indexOf(current.moduleId));
        const study = await waitFor('the lecture window', () => context.pages().find((p) => p.url().startsWith(HOST) || p.url().startsWith('chrome-error:')));
        await waitFor('the lecture page', async () => {
          if (study.url().includes(lesson) && (await study.evaluate(() => document.getElementById('v')?.readyState >= 1))) return true;
          // A window the extension opens can load before the simulated page is in place: load it again (not a user action).
          if (study.url().startsWith('chrome-error:')) await study.goto(`${HOST}/lesson/${lesson}/classroom`);
          return false;
        });
        await study.waitForFunction(() => document.querySelector('[data-lc-overlay]'));
        count(`${current.key}: press play on the player`, 'assumed (the simulated player has no play button)');
        await study.evaluate(() => { const v = document.getElementById('v'); v.muted = true; return v.play(); });
        await sleep(1200);
        await study.evaluate(() => (document.getElementById('v').currentTime = 82)); // simulated watching
        await waitFor('automatic completion', async () => (await stored()).lectures.find((l) => l.id === current.refId)?.done);
      } else {
        await app.locator('section[aria-label="Question timer"]').waitFor();
        for (let q = 1; q <= 6; q++) {
          await app.waitForFunction((n) => document.querySelector('section[aria-label="Question timer"] [title]')?.textContent === String(n), q);
          count(`${current.key}: question ${q} solved (S)`, 'observed');
          await app.keyboard.press('s');
        }
        await waitFor('the sheet to be done', async () => (await stored()).sheets.find((s) => s.id === current.refId)?.done, 10_000);
      }
      if (item === 7) break;
      const next = app.getByRole('button', { name: /Start next/ });
      await next.waitFor({ timeout: 30_000 });
      // For a lecture, wait until the player has returned to the app by itself (its own countdown).
      if (current.kind === 'lecture') await sleep(3500);
      count(`${current.key}: Start next (Enter)`, 'observed');
      await app.keyboard.press('Enter');
    }
    await sleep(1500);
    const end = await stored();
    const recorded = {
      lecturesDone: end.lectures.filter((l) => l.done).length,
      sheetsDone: end.sheets.filter((s) => s.done).length,
      questionLaps: end.sheets.flatMap((s) => s.questions).filter((q) => q.laps?.length).length,
    };
    if (recorded.lecturesDone !== 6 || recorded.sheetsDone !== 2 || recorded.questionLaps !== 12) throw new Error(`workflow incomplete: ${JSON.stringify(recorded)}`);
    return { actions, order, recorded, chromium: context.browser()?.version() ?? null };
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

/** The by-hand model. One operation is one click, tap, key chord or one short typed entry. */
const step = (what, times = 1) => ({ what, times });
const MANUAL = {
  ordinary: {
    assumptions: 'Signed in. One tracker (spreadsheet) open in a tab. Speed is chosen again for each recording. Per-question results are typed in after each sheet. Phone used as a lap timer.',
    steps: [
      step('open the tracker', 1),
      step('lecture: open the module page from a bookmark', 6),
      step('lecture: open the Echo360 link', 6),
      step('lecture: click the next recording', 6),
      step('lecture: open the speed menu', 6),
      step('lecture: choose the speed', 6),
      step('lecture: press play', 6),
      step('lecture: go to the tracker', 6),
      step('lecture: tick it off', 6),
      step('sheet: open the module page from a bookmark', 2),
      step('sheet: open the sheet PDF', 2),
      step('sheet: open the phone stopwatch', 2),
      step('sheet: start it', 2),
      step('sheet: lap at the end of each question', 12),
      step('sheet: stop it', 2),
      step('sheet: go to the tracker', 2),
      step('sheet: mark each question', 12),
      step('sheet: type the total time', 2),
      step('sheet: tick the sheet', 2),
    ],
  },
  fast: {
    assumptions: 'Every class list and sheet PDF already open in tabs, keyboard shortcuts, speed remembered, a paper list or one-key tick, phone lap timer. No per-question record beyond the lap times.',
    steps: [
      step('lecture: switch to the module tab', 6),
      step('lecture: click the next recording', 6),
      step('lecture: press play', 6),
      step('lecture: tick it off', 6),
      step('sheet: switch to the PDF tab', 2),
      step('sheet: start the phone stopwatch', 2),
      step('sheet: lap at the end of each question', 12),
      step('sheet: stop it', 2),
      step('sheet: tick the sheet', 2),
    ],
  },
};

const dist = buildExtension(process.env.EXT_DIR ? undefined : buildWeb());
const env = environment();
const fixture = 'six lectures from six modules, then two sheets of six questions';
const metrics = [];
{
  const [id, label] = ['app/default-settings', 'Catch-up, default settings'];
  const run = await drive(dist);
  const by = (how) => run.actions.filter((a) => a.how.startsWith(how)).length;
  metrics.push({ id, label, kind: 'counted-on-simulated-pages', fixture, seed: null, warmups: null, iterations: 1, unit: 'operations', value: run.actions.length, observedPresses: by('observed'), assumedPresses: by('assumed'), order: run.order, recorded: run.recorded, actions: run.actions });
  env.chromium ??= run.chromium;
  console.log(`${label}: ${run.actions.length} operations (${by('observed')} observed, ${by('assumed')} assumed)  records: ${JSON.stringify(run.recorded)}`);
}
for (const [name, model] of Object.entries(MANUAL)) {
  const value = model.steps.reduce((a, s) => a + s.times, 0);
  metrics.push({ id: `manual/${name}`, kind: 'modelled', fixture, seed: null, warmups: null, iterations: null, unit: 'operations', value, assumptions: model.assumptions, steps: model.steps });
  console.log(`By hand, ${name} user (MODELLED): ${value} operations`);
}

saveSection('actions', {
  note: 'App counts come from one scripted run each on simulated pages, not real Warwick or Echo360. Manual counts are a model, not observations. Neither counts sign-in, first import, setup, scrolling or thinking.',
  environment: env,
  metrics,
});
