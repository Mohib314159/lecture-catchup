// E2E for lecture tracking, completion/undo and the Echo360 overlay, against simulated Echo360 pages.
// Usage: node scripts/e2e-tracking.mjs   (EXT_DIR=<built extension> to test another build; SHOT_DIR=<dir> for a screenshot)
// The fixture recording is ~90 s, so the final window is min(5 min, 25%) = 22.5 s (from 67.5 s).
// Simulated pages only: this never talks to real Echo360, Moodle or Warwick.
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.EXT_DIR ? process.env.EXT_DIR : join(root, 'extension', 'dist');
const fx = join(root, 'extension', 'test', 'e2e-fixtures');
const HOST = 'https://echo360.org.uk';
const LESSON = 'G_abc_2026-10-06T10:00:00.000_2026-10-06T11:00:00.000';
const LESSON2 = 'G_abc_2026-10-08T10:00:00.000_2026-10-08T11:00:00.000';
const LESSON3 = 'G_abc_2026-10-09T10:00:00.000_2026-10-09T11:00:00.000';
const LESSON_URL = `${HOST}/lesson/${LESSON}/classroom`;

const CHROME = process.env.CHROME_PATH || (() => {
  const base = '/opt/pw-browsers';
  try { for (const d of readdirSync(base).filter((x) => /^chromium-\d+$/.test(x))) { const p = join(base, d, 'chrome-linux64', 'chrome'); if (existsSync(p)) return p; } } catch {}
  return '';
})();

const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? ' -- ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 250) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch {} await sleep(step); }
  return last;
}

if (!existsSync(join(dist, 'manifest.json'))) { console.error(`${dist}/manifest.json missing: build the extension first`); process.exit(2); }
const hasApp = existsSync(join(dist, 'app', 'index.html'));

/** A small, valid Catch-up state: one module (3x) with two lectures linked to the fixture lessons. */
function seedState(prefsOver = {}) {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const lecture = (n, lessonId) => ({
    id: `m1-l${n}`, moduleId: 'm1', index: n, title: `Lecture ${n}: Compactness ${n}`, durationMin: 60,
    watchedFraction: 0, done: false, source: 'echo360', echoLessonId: lessonId, url: `${HOST}/lesson/${lessonId}/classroom`,
  });
  return {
    version: 3,
    modules: [{ id: 'm1', code: 'MA270', name: 'Analysis 3', color: '#7C8CF8', priority: 2, playbackSpeed: 3, overhead: 0.35 }],
    lectures: [lecture(1, LESSON), lecture(2, LESSON2)],
    sheets: [],
    availability: { weekly: [360, 480, 480, 480, 480, 480, 360], overrides: {} },
    settings: { startDate: today, targetWeeks: 3, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
    sessions: [],
    prefs: {
      tracking: { coverageThreshold: 0.9, finalWindowMin: 5, finalWindowPrompt: true, autoTickFinalWindow: false, autoTickMinCoverage: 0, autoAdvance: false, ...(prefsOver.tracking ?? {}) },
      playback: { defaultSpeed: 2, applyModuleSpeed: true, ...(prefsOver.playback ?? {}) },
      desktop: { prepareSitesOnLaunch: false, studyFullscreen: false, autoReturn: false, autoReturnSec: 10, openOnBrowserStart: false, ...(prefsOver.desktop ?? {}) },
      library: { autoCacheModules: [], maxCacheMB: 500, hideSolutions: true, autoCacheAll: false },
      tutor: { enabled: true, unlockMin: [10, 20, 40] },
      ...('outroOffApplied' in prefsOver ? {} : { outroOffApplied: true }), // these runs have an outro switched on
    },
    bookmarks: [], notes: [], confusions: [],
    isSample: false,
    updatedAt: now,
  };
}

const video = readFileSync(join(fx, 'lecture.webm'));
const html = (f) => readFileSync(join(fx, f), 'utf8');
const userDir = mkdtempSync(join(tmpdir(), 'lc-e2e-tracking-'));
let ctx;
try {
  ctx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    ...(existsSync(CHROME) ? { executablePath: CHROME } : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--autoplay-policy=no-user-gesture-required', 
      // Hermetic: nothing may reach the real sites.
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'],
    ignoreDefaultArgs: ['--headless'],
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('lc:welcomeSeen', '1'); } catch {} });
} catch (e) {
  console.error('could not launch chromium:', e.message);
  process.exit(2);
}

let failed = false;
try {
  await ctx.route(/^https:\/\/echo360\.org\.uk\/.*/, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/fixtures/lecture.webm') {
      const range = route.request().headers()['range'];
      const base = { 'content-type': 'video/webm', 'accept-ranges': 'bytes' };
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        const s = m[1] ? +m[1] : 0, e = m[2] ? Math.min(+m[2], video.length - 1) : video.length - 1;
        return route.fulfill({ status: 206, headers: { ...base, 'content-range': `bytes ${s}-${e}/${video.length}` }, body: video.subarray(s, e + 1) });
      }
      return route.fulfill({ status: 200, headers: base, body: video });
    }
    if (url.pathname.startsWith('/section/')) return route.fulfill({ status: 200, contentType: 'text/html', body: html('section.html') });
    if (url.pathname.startsWith('/lesson/')) return route.fulfill({ status: 200, contentType: 'text/html', body: html('lesson.html') });
    return route.fulfill({ status: 404, body: 'not found' });
  });

  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null);
  check('extension service worker starts', !!sw);
  if (!sw) throw new Error('extension did not load');
  const extId = new URL(sw.url()).host;
  const store = () => sw.evaluate(() => chrome.storage.local.get(null));
  const record = async () => (await store())['lc:watch']?.[LESSON];
  const lectureInState = async () => (await store())['lc:state']?.lectures?.find((l) => l.id === 'm1-l1');
  const setState = (s) => sw.evaluate((st) => chrome.storage.local.set({ 'lc:state': st }), s);
  // A new install opens the app, which saves an empty start state. Let that finish before seeding.
  await waitFor(() => sw.evaluate(async () => !!(await chrome.storage.local.get('lc:state'))['lc:state']), 20000);
  // On a slow machine that page can still be saving: seed again until it stays.
  for (let i = 0; i < 6; i++) {
    await setState(seedState());
    await sleep(700);
    if (await lectureInState()) break;
  }

  // ---------------------------------------------------------------- lesson page + overlay
  const lp = await ctx.newPage();
  const errors = [];
  lp.on('pageerror', (e) => errors.push(e.message));
  await lp.goto(LESSON_URL, { waitUntil: 'load' });
  await lp.waitForFunction(() => document.getElementById('v')?.readyState >= 1, null, { timeout: 15000 });

  const ov = (fn, arg) => lp.evaluate(([src, a]) => {
    const root = document.querySelector('[data-lc-overlay]')?.shadowRoot;
    if (!root) return null;
    // eslint-disable-next-line no-new-func
    return new Function('root', 'a', src)(root, a);
  }, [fn, arg]);
  const banner = () => ov(`return root.querySelector('[data-banner]')?.getAttribute('data-banner') ?? '';`);
  /** Anything but Next lecture, which stands next to the dot for the last minutes. */
  const lineShown = () => ov(`return !root.querySelector('.line').hidden && root.querySelector('.out').hidden;`);
  const offered = () => ov(`return !!root.querySelector('.menu [data-act="complete"].primary');`);
  const completeBtn = () => ov(`return root.querySelector('[data-act="complete"]')?.textContent ?? null;`);
  const clickAct = (act) => ov(`root.querySelector('[data-act="${act}"]').click(); return true;`);
  const flush = () => lp.evaluate(() => { window.dispatchEvent(new Event('pagehide')); });
  const v = (expr) => lp.evaluate(`(() => { const v = document.getElementById('v'); return ${expr}; })()`);

  const title = await waitFor(() => ov(`return root.querySelector('.rest')?.getAttribute('aria-label');`), 10000);
  check('the dot is there and says which lecture it is on', typeof title === 'string' && title.includes('MA270') && title.includes('Lecture 1'), String(title));
  const met = await waitFor(async () => ((await banner()) === 'hello' ? 'hello' : null), 5000);
  check('the first time ever it says what it is for', met === 'hello', String(await banner()));
  const hint = await ov(`const r = root.querySelector('.rest').getBoundingClientRect(); return [r.width, r.height, innerWidth - r.right, Math.round(r.top - Math.max(0, document.getElementById('v').getBoundingClientRect().top))].join();`);
  check('the dot is 60 px, in the top right corner of the video', hint === '60,60,4,4', String(hint));
  await lp.mouse.move(1, 1);
  const spot = await ov(`const r = root.querySelector('.rest').getBoundingClientRect(); return { x: r.x + 30, y: r.y + 30 };`);
  await lp.mouse.move(spot.x, spot.y, { steps: 3 });
  check('pointing at it opens the buttons', !!(await waitFor(() => ov(`return !!root.querySelector('.menu [data-act="note"]').getClientRects().length;`), 2000)) && (await banner()) === '');
  await lp.mouse.move(200, 500);
  check('moving away closes them', !!(await waitFor(async () => !(await lineShown()), 3000)));
  const rate = await waitFor(() => v('v.playbackRate === 3 ? 3 : 0'), 6000);
  check("module speed (3x) applied on load through the speed control", rate === 3, `rate=${await v('v.playbackRate')}`);

  // Play a little at 3x, then pause.
  await v('(v.muted = true, v.play(), true)');
  await sleep(4000);
  check('playing does not open anything', !(await lineShown()));
  await v('(v.pause(), true)');
  await sleep(600);
  check('pausing does not open anything', !(await lineShown()));
  const eta = await waitFor(() => ov(`return root.querySelector('.eta')?.textContent;`), 3000);
  check('video time left shown (paused)', /min left, paused/.test(String(eta)), String(eta));
  const study = await ov(`return root.querySelector('.eta')?.title;`);
  check('separate study-finish estimate shown', /with notes, done by /.test(String(study)), String(study));
  const face = await lp.evaluate(() => [...document.fonts].find((f) => f.family.includes('Catch-up Jakarta'))?.status);
  check("it uses the app's typeface", face === 'loaded', String(face));
  if (process.env.SHOT_DIR) await lp.screenshot({ path: join(process.env.SHOT_DIR, 'lecture.png') });

  // ---------------------------------------------------------------- final window (auto-tick off): prompt
  await v('(v.currentTime = 75, true)');
  check('seeking into the final window puts Mark complete first', !!(await waitFor(offered, 5000)));
  check('...without opening anything over the board', !(await lineShown()));
  check('...and without completing anything by itself', (await completeBtn()) === 'Mark complete', String(await completeBtn()));

  // ---------------------------------------------------------------- auto-tick on: completes on re-entry
  const st = (await store())['lc:state'];
  st.prefs.tracking.autoTickFinalWindow = true;
  st.prefs.tracking.autoTickMinCoverage = 0;
  st.updatedAt = new Date().toISOString();
  await setState(st);
  await sleep(1200); // content script re-reads lc:state (debounced)
  await v('(v.currentTime = 10, true)');
  await sleep(1500);
  await v('(v.currentTime = 76, true)');
  const ticked = await waitFor(async () => {
    const r = await record();
    return r?.events?.some((e) => e.type === 'complete' && e.source === 'final-window') ? r : null;
  }, 6000);
  check('auto-tick: entering the final window writes a final-window completion event', !!ticked, JSON.stringify((await record())?.events ?? null));
  check('auto-tick keeps Undo ready on the player, and opens nothing', (await banner()) === 'auto' && (await completeBtn()) === 'Undo complete' && !(await lineShown()), `${await banner()} / ${await completeBtn()}`);
  check('auto-tick does not pause or close the video', !lp.isClosed() && (await v('v.isConnected')) === true);

  // ---------------------------------------------------------------- app-side merge
  let ap = null;
  if (hasApp) {
    ap = await ctx.newPage();
    ap.on('pageerror', (e) => errors.push(`app: ${e.message}`));
    await ap.goto(`chrome-extension://${extId}/app/index.html`, { waitUntil: 'load' });
    const merged = await waitFor(async () => { const l = await lectureInState(); return l?.done ? l : null; }, 10000);
    check('app merge: lecture done with completion source final-window', merged?.completion?.source === 'final-window', JSON.stringify(merged?.completion ?? null));
    const rec = await record();
    check('app merge: coverage not inflated by completion', merged && merged.watchedFraction < 0.5 && Math.abs(merged.watchedFraction - rec.coveredSec / rec.durationSec) < 0.02,
      `watchedFraction=${merged?.watchedFraction?.toFixed?.(3)} covered=${rec?.coveredSec}/${rec?.durationSec}`);
    check('app merge: measured duration replaces the estimate (verified, id stable)', merged?.durationVerified === true && merged?.durationMin === 2 && merged?.id === 'm1-l1', `${merged?.durationMin} min, verified=${merged?.durationVerified}`);
    check('app merge: completionChangedAt stamped from the event', !!merged?.completionChangedAt && merged.completionChangedAt === merged.completion?.at);
  } else check('app page available (web build bundled)', false, 'dist/app missing');

  // ---------------------------------------------------------------- Undo -> reload -> still undone, coverage unchanged
  await clickAct('complete');
  const undone = await waitFor(async () => {
    const r = await record();
    const last = r?.events?.[r.events.length - 1];
    return last?.type === 'uncomplete' ? r : null;
  }, 5000);
  check('Undo writes an uncomplete event', !!undone, JSON.stringify((await record())?.events?.map((e) => `${e.type}:${e.source}`) ?? null));
  await flush();
  await sleep(800);
  const covBefore = (await record())?.coveredSec;
  if (ap) await waitFor(async () => ((await lectureInState())?.done === false ? true : null), 8000);

  await lp.reload({ waitUntil: 'load' });
  await lp.waitForFunction(() => document.getElementById('v')?.readyState >= 1, null, { timeout: 15000 });
  await waitFor(() => completeBtn(), 8000);
  await sleep(2500);
  check('after reload the lecture is still not complete on the player', (await completeBtn()) === 'Mark complete', String(await completeBtn()));
  const covAfter = (await record())?.coveredSec;
  check('after reload coverage is unchanged', covBefore !== undefined && covAfter === covBefore, `${covBefore} -> ${covAfter}`);
  const evs = (await record())?.events ?? [];
  check('no new completion event after reload (undo is not reversed)', evs.length === 2, evs.map((e) => `${e.type}:${e.source}`).join(','));
  if (ap) {
    await ap.reload({ waitUntil: 'load' });
    await sleep(2500);
    const l = await lectureInState();
    check('app state after undo + app reload: not done, no completion, coverage kept', l && l.done === false && !l.completion && l.watchedFraction > 0, JSON.stringify({ done: l?.done, completion: l?.completion, wf: l?.watchedFraction }));
  }

  // ---------------------------------------------------------------- 3x playback: coverage and active time
  await flush(); // save the seconds before this first, so only the ten below are measured
  await sleep(800);
  const r0 = await record();
  await v('(v.currentTime = 20, true)');
  await sleep(400);
  await v('(v.play(), true)');
  const t0 = Date.now();
  await sleep(10000);
  await v('(v.pause(), true)');
  const wall = (Date.now() - t0) / 1000;
  await flush();
  const r1 = await waitFor(async () => { const r = await record(); return r && r.coveredSec > r0.coveredSec + 10 ? r : null; }, 6000) ?? await record();
  const dCov = r1.coveredSec - r0.coveredSec;
  const dAct = r1.activeSec - r0.activeSec;
  check('3x: new coverage ≈ 3 × wall time (fresh region)', dCov > 2.2 * wall && dCov < 3.4 * wall, `+${dCov.toFixed(1)} s covered in ${wall.toFixed(1)} s wall`);
  check('3x: active time ≈ wall time, not recording time', dAct > 0.6 * wall && dAct < 1.3 * wall, `+${dAct.toFixed(1)} s active`);
  check('3x: lastSpeed recorded as 3', r1.lastSpeed === 3, String(r1.lastSpeed));
  check('position follows playback', r1.positionSec > 40 && r1.positionSec < 60, `position=${r1.positionSec}`);

  // ---------------------------------------------------------------- rewatch: active time grows, coverage does not
  await v('(v.currentTime = 21, v.play(), true)');
  await sleep(4000);
  await v('(v.pause(), true)');
  await flush();
  await sleep(600);
  const r2 = await record();
  check('rewatching adds active time but no coverage', r2.coveredSec - r1.coveredSec < 2 && r2.activeSec - r1.activeSec > 2, `cov +${(r2.coveredSec - r1.coveredSec).toFixed(1)}, active +${(r2.activeSec - r1.activeSec).toFixed(1)}`);
  check('resume point is the current position, not the furthest', r2.positionSec < r2.maxPositionSec - 5, `position=${r2.positionSec} max=${r2.maxPositionSec}`);

  // ---------------------------------------------------------------- resume on reload
  const resumeAt = r2.positionSec;
  await lp.reload({ waitUntil: 'load' });
  await lp.waitForFunction(() => document.getElementById('v')?.readyState >= 1, null, { timeout: 15000 });
  const resumed = await waitFor(async () => ((await banner()) === 'resume' ? await v('v.currentTime') : null), 8000);
  check('reload resumes at the stored position with a "Resumed at" chip', typeof resumed === 'number' && Math.abs(resumed - resumeAt) < 1.5, `stored=${resumeAt} now=${resumed}`);

  // ---------------------------------------------------------------- captures
  await v('(v.currentTime = 33, true)');
  await sleep(300);
  await clickAct('bookmark');
  const caps = await waitFor(async () => { const c = (await store())['lc:captures']; return c?.length ? c : null; }, 5000);
  check('Bookmark appends a CaptureEvent at the current time to lc:captures', caps?.[0]?.kind === 'bookmark' && caps[0].lessonId === LESSON && Math.abs(caps[0].sec - 33) < 1.5, JSON.stringify(caps?.[0] ?? null));
  await lp.keyboard.press('Alt+Shift+KeyK');
  const caps2 = await waitFor(async () => { const c = (await store())['lc:captures']; return c?.length === 2 ? c : null; }, 5000);
  check('Alt+Shift+K bookmarks without clicking', !!caps2, String((await store())['lc:captures']?.length));
  await lp.keyboard.press('Space'); // the player's key: never ours
  await sleep(300);
  check('Space is left to the player (no capture)', (await store())['lc:captures']?.length === 2);

  // ---------------------------------------------------------------- ended -> completion card with auto-return countdown
  const st2 = (await store())['lc:state'];
  st2.prefs.desktop.autoReturn = true;
  st2.prefs.desktop.autoReturnSec = 3;
  st2.lectures = st2.lectures.filter((l) => l.id === 'm1-l1'); // it only goes back by itself when there is no next lecture
  st2.updatedAt = new Date().toISOString();
  await setState(st2);
  await sleep(1200);
  await v('(v.currentTime = 85, v.play(), true)');
  const card = await waitFor(() => ov(`const c = root.querySelector('.card:not([hidden])'); return c ? c.textContent : null;`), 10000);
  const detail = await ov(`return root.querySelector('.card .say')?.title;`);
  check("'ended' says so, with actual vs estimate", typeof card === 'string' && /(Lecture complete|Recording finished), \d+ min/.test(card) && /Estimate \d+ min/.test(detail), `${card} / ${detail}`);
  const countdown = await waitFor(() => ov(`return root.querySelector('[data-countdown]')?.textContent ?? null;`), 3000);
  check('auto-return countdown runs after ended (cancelable)', /Back to Catch-up in \d s/.test(String(countdown)), String(countdown));
  const gone = await waitFor(async () => ((await ov(`return !root.querySelector('[data-countdown]');`)) ? true : null), 6000);
  check('countdown completes and hands off to Back to Catch-up', gone === true);

  // ---------------------------------------------------------------- final window, end to end (fresh lessons)
  // Auto-tick on, but only with at least 50% unique coverage. 90 s recording: the window starts at 67.5 s.
  await ap?.close().catch(() => {});
  await lp.close().catch(() => {});
  await sleep(1500); // let the app page settle so it cannot write an older lc:state over the seed
  await setState(seedState({ tracking: { autoTickFinalWindow: true, autoTickMinCoverage: 0.5 }, desktop: { autoReturn: false } }));
  const watchOf = async (id) => (await store())['lc:watch']?.[id];
  const completes = async (id) => ((await watchOf(id))?.events ?? []).filter((e) => e.type === 'complete');
  const openLesson = async (id, beforeLoad) => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${HOST}/lesson/${id}/classroom`, { waitUntil: 'load' });
    if (beforeLoad) await beforeLoad(page);
    return page;
  };
  const ovOf = (page, fn) => page.evaluate((src) => {
    const root = document.querySelector('[data-lc-overlay]')?.shadowRoot;
    if (!root) return null;
    // eslint-disable-next-line no-new-func
    return new Function('root', src)(root);
  }, fn);
  const bannerOf = (page) => ovOf(page, `return root.querySelector('[data-banner]')?.getAttribute('data-banner') ?? '';`);
  const offeredOn = (page) => ovOf(page, `return !!root.querySelector('.menu [data-act="complete"].primary');`);

  // A) the duration arrives late (src attached after the content script is already running), then a
  //    seek lands in the final window with too little coverage: prompt, no auto-tick.
  const p2 = await openLesson(LESSON2, async (page) => {
    await page.evaluate(() => { const v = document.getElementById('v'); window.__src = v.getAttribute('src'); v.removeAttribute('src'); v.load(); });
  });
  await waitFor(() => ovOf(p2, `return root.querySelector('.rest')?.getAttribute('aria-label');`), 10000);
  await sleep(2500);
  check('late duration: nothing offered and no crash while the duration is unknown (NaN)', !(await offeredOn(p2)) && (await p2.evaluate(() => Number.isNaN(document.getElementById('v').duration))));
  await p2.evaluate(() => {
    const v = document.getElementById('v');
    v.addEventListener('loadedmetadata', () => { v.currentTime = 76; }, { once: true });
    v.setAttribute('src', window.__src);
    v.load();
  });
  check('late duration: the final window is recognised once the duration arrives (Mark complete first)', !!(await waitFor(() => offeredOn(p2), 8000)));
  await sleep(1500);
  check('auto-tick enabled but coverage 0 < 50%: offered only, nothing completed', (await completes(LESSON2)).length === 0 && (await offeredOn(p2)), JSON.stringify((await watchOf(LESSON2))?.events ?? null));

  // B) a prefs change in the app takes effect without reloading the player.
  const stLive = (await store())['lc:state'];
  stLive.prefs.tracking.autoTickMinCoverage = 0;
  stLive.updatedAt = new Date().toISOString();
  await setState(stLive);
  const liveTick = await waitFor(async () => ((await completes(LESSON2)).some((e) => e.source === 'final-window') ? true : null), 8000);
  check('prefs change (min coverage -> position only) applies live: auto-tick fires with no page reload', liveTick === true, JSON.stringify((await watchOf(LESSON2))?.events ?? null));
  check('...and it shows Undo, the video keeps playing state untouched', (await bannerOf(p2)) === 'auto' && !p2.isClosed());
  await p2.close();

  // C) enough unique coverage (>= 50%) + entering the final window by seeking: auto-tick fires.
  await setState(seedState({ tracking: { autoTickFinalWindow: true, autoTickMinCoverage: 0.5 }, desktop: { autoReturn: false } }));
  const p3 = await openLesson(LESSON3);
  await p3.waitForFunction(() => document.getElementById('v')?.readyState >= 1, null, { timeout: 15000 });
  await waitFor(() => ovOf(p3, `return root.querySelector('.rest')?.getAttribute('aria-label');`), 10000);
  await p3.evaluate(() => { const v = document.getElementById('v'); v.muted = true; v.currentTime = 4; v.playbackRate = 3; return v.play(); });
  await sleep(18500); // ~3x: ~55 s of fresh coverage (> 50% of 90 s), position stays below 67.5 s
  await p3.evaluate(() => { document.getElementById('v').pause(); window.dispatchEvent(new Event('pagehide')); });
  await sleep(1500);
  const cov = (await watchOf(LESSON3))?.coveredSec ?? 0;
  check('(setup) unique coverage above 50% before the final window', cov > 45 && cov < 67, `covered=${cov}`);
  check('(setup) not completed before reaching the window', (await completes(LESSON3)).length === 0);
  await p3.evaluate(() => { document.getElementById('v').currentTime = 80; });
  const covTick = await waitFor(async () => ((await completes(LESSON3)).some((e) => e.source === 'final-window') ? true : null), 8000);
  check('auto-tick with enough coverage: seeking into the final window completes it (final-window event)', covTick === true, JSON.stringify((await watchOf(LESSON3))?.events ?? null));
  check('...with an Undo on the player', (await bannerOf(p3)) === 'auto', String(await bannerOf(p3)));
  await p3.close();

  // ---------------------------------------------------------------- intro skip + outro auto-advance
  // SIMULATED recording: 90 s. To exercise the rule on it the thresholds are shrunk through prefs:
  // intro 0.25 min (15 s), "long recording" = longer than 1 min. Defaults (5 min / 15 min) are unit-tested.
  const LID = (n) => `G_abc_2026-10-1${n}T10:00:00.000_2026-10-1${n}T11:00:00.000`;
  const ids = [4, 5, 6, 7].map(LID);
  const seed2 = seedState({ tracking: { autoTickFinalWindow: true, autoTickMinCoverage: 0, skipIntroMin: 0.25, skipIntroMinDurationMin: 1, autoAdvance: true, autoAdvanceDelaySec: 3 }, desktop: { autoReturn: false } });
  seed2.lectures = ids.map((id, i) => ({ id: `m1-x${i}`, moduleId: 'm1', index: i + 1, title: `Lecture ${i + 1}: Skip test ${i + 1}`, durationMin: 2, watchedFraction: 0, done: false, source: 'echo360', echoLessonId: id, url: `${HOST}/lesson/${id}/classroom` }));
  await setState(seed2);
  const t = (page) => page.evaluate(() => document.getElementById('v').currentTime);
  const ready = async (page) => { await page.waitForFunction(() => document.getElementById('v')?.readyState >= 1, null, { timeout: 15000 }).catch(async (e) => { console.log('  (ready timeout) ' + page.url() + ' ' + await page.evaluate(() => JSON.stringify({ rs: document.getElementById('v')?.readyState, vis: document.visibilityState, src: document.getElementById('v')?.currentSrc })).catch((x) => String(x))); throw e; }); await waitFor(() => ovOf(page, `return root.querySelector('.rest')?.getAttribute('aria-label');`), 10000); };

  const stay = (p) => ovOf(p, `for (const b of root.querySelectorAll('button')) if (b.getClientRects().length && /^(Stay here|Dismiss)$/.test(b.getAttribute('aria-label'))) b.click(); return true;`);

  const q4 = await openLesson(ids[0]);
  await ready(q4);
  const skipped = await waitFor(async () => { const x = await t(q4); return x >= 14 && x < 25 ? x : null; }, 6000);
  check('intro skip: a fresh start seeks past the intro (SIMULATED 15 s)', !!skipped, `t=${await t(q4)}`);
  check('intro skip: it says so', (await bannerOf(q4)) === 'intro', String(await bannerOf(q4)));
  await ovOf(q4, `Array.from(root.querySelectorAll('.banner button')).find((b) => b.textContent === 'Watch from start').click(); return true;`);
  await sleep(500);
  check('intro skip: "Watch from start" seeks to 0', (await t(q4)) < 3, `t=${await t(q4)}`);
  await q4.reload({ waitUntil: 'load' });
  await ready(q4);
  await sleep(3000);
  check('intro skip: suppressed for that lesson after Watch from start (reload does not skip again)', (await t(q4)) < 5, `t=${await t(q4)}`);
  await q4.close();

  const q3 = await openLesson(LESSON3); // has a stored position (80 s): resuming, so no intro skip
  await ready(q3);
  await sleep(3000);
  const stored3 = (await watchOf(LESSON3))?.positionSec;
  check('intro skip: never when resuming (a lesson with saved progress >= 30 s is not skipped)', !(stored3 >= 30) || (await t(q3)) < 5 || (await t(q3)) > 30, `t=${await t(q3)} stored=${(await watchOf(LESSON3))?.positionSec}`);
  await q3.close();

  const q5 = await openLesson(ids[1]);
  await ready(q5);
  await sleep(1500);
  await q5.evaluate(() => { const v = document.getElementById('v'); v.muted = true; v.currentTime = 80; });
  const count = await waitFor(() => ovOf(q5, `return root.querySelector('[data-countdown]')?.textContent ?? null;`), 6000);
  check('outro: entering the final window auto-completes (final-window event)', ((await completes(ids[1])).some((e) => e.source === 'final-window')), JSON.stringify((await watchOf(ids[1]))?.events ?? null));
  check('outro: a cancelable countdown to the next lecture appears', /^Next lecture in \d s$/.test(String(count)) && /Skip test 3$/.test(String(await ovOf(q5, `return root.querySelector('.card .primary')?.title;`))), String(count));
  check('outro: More says it was auto-completed at the end', ((await ovOf(q5, `return root.textContent;`)) ?? '').includes('Auto-completed · reached the end'));
  const nextPage = await waitFor(() => ctx.pages().find((p) => p.url().includes(ids[2])), 12000, 300);
  check('outro: at zero the next lecture opens (existing next-lecture path)', !!nextPage, ctx.pages().map((p) => p.url().slice(0, 70)).join(' | '));

  // × (Stay here) stops it, and a second seek into the window does not trigger it again.
  if (nextPage) {
    // A page the extension opens can be loaded before Playwright's route attaches (it then reaches the real
    // network and bounces to a login page): reload it through the mock.
    await nextPage.goto(`${HOST}/lesson/${ids[2]}/classroom`, { waitUntil: 'load' });
    await ready(nextPage);
    await sleep(1500);
    await nextPage.evaluate(() => { const v = document.getElementById('v'); v.muted = true; v.currentTime = 80; });
    await waitFor(() => ovOf(nextPage, `return root.querySelector('[data-countdown]')?.textContent ?? null;`), 6000);
    await stay(nextPage);
    await sleep(5500);
    check('outro: Stay here stops the countdown (the next lecture is not opened)', !ctx.pages().some((p) => p.url().includes(ids[3])));
    await nextPage.evaluate(() => { const v = document.getElementById('v'); v.currentTime = 5; });
    await sleep(1500);
    await nextPage.evaluate(() => { document.getElementById('v').currentTime = 82; });
    await sleep(2500);
    const n = (await completes(ids[2])).length;
    check('outro: seeking out and into the window again triggers once per lesson only', n === 1 && !ctx.pages().some((p) => p.url().includes(ids[3])), `completes=${n}`);

    // Previous lecture, in the study window the extension opened.
    const openMore = (p) => ovOf(p, `
      if (!root.querySelector('.more').hidden) return true;
      if (!root.querySelector('.banner').hidden) root.querySelector('.rest').click(); // it was saying something
      else if (root.querySelector('.menu').hidden) { root.host.dispatchEvent(new PointerEvent('pointerenter')); root.querySelector('.rest').dispatchEvent(new PointerEvent('pointerenter')); }
      else root.querySelector('[data-act="more"]').click();
      return false;`);
    // Only if it is really on screen, the way a student gets there.
    const prevTitle = async (p) => {
      await waitFor(() => openMore(p), 3000);
      return ovOf(p, `const b = root.querySelector('[data-act="previous-lecture"]'); return b && b.getClientRects().length ? b.title : null;`);
    };
    const press = async (p, act) => {
      await waitFor(() => openMore(p), 3000);
      return ovOf(p, `const b = root.querySelector('[data-act="${act}"]'); if (!b?.getClientRects().length) return false; b.click(); return true;`);
    };
    await stay(nextPage); // what to do next has its own buttons
    const goes = (p, id) => waitFor(() => p.url().includes(id), 12000, 200);
    check('previous: a fresh tab offers the lecture before this one', /Skip test 2$/.test(String(await prevTitle(nextPage))), String(await prevTitle(nextPage)));
    await press(nextPage, 'previous-lecture');
    check('previous: it opens in the same tab', !!(await goes(nextPage, ids[1])), nextPage.url().slice(0, 90));
    await ready(nextPage);
    await sleep(1500);
    await nextPage.evaluate(() => { const v = document.getElementById('v'); v.muted = true; v.currentTime = 80; });
    await sleep(7000);
    check('previous: the lecture you came back to does not send you off again', nextPage.url().includes(ids[1]) && !(await ovOf(nextPage, `return !!root.querySelector('[data-countdown]');`)), nextPage.url().slice(0, 90));
    await stay(nextPage);
    await ovOf(nextPage, `[...root.querySelectorAll('[data-act="next-lecture"]')].find((b) => b.getClientRects().length)?.click(); return true;`); // 3 is finished by now, so this goes from 2 to 4
    check('previous: going on again still works', !!(await goes(nextPage, ids[3])), nextPage.url().slice(0, 90));
    await ready(nextPage);
    const back = await waitFor(() => prevTitle(nextPage), 6000);
    check('previous: it names the lecture you were on (2), not the one before in the module (3)', /Skip test 2$/.test(String(back)), String(back));
    await press(nextPage, 'previous-lecture');
    check('previous: and goes there', !!(await goes(nextPage, ids[1])), nextPage.url().slice(0, 90));
  }

  // ---------------------------------------------------------------- the last minutes, with data saved by 0.15.2
  // SIMULATED recording of 90 s, where "the last minutes" are its last quarter.
  const old = seedState({ tracking: { autoTickFinalWindow: true, autoTickMinCoverage: 0.5, skipIntroMin: 0, autoAdvance: true, autoAdvanceDelaySec: 3 }, desktop: { autoReturn: true }, outroOffApplied: undefined });
  old.lectures = seed2.lectures;
  for (const p of ctx.pages()) if (p.url().startsWith('chrome-extension:')) await p.close(); // an open app would save its own look over the ones below
  await sleep(800);
  await setState(old);
  const q6 = await openLesson(ids[0]);
  await ready(q6);
  await sleep(1500);
  const shown = () => ovOf(q6, `const v = [...root.querySelectorAll('.view')].find((x) => x.getClientRects().length); return v ? v.classList[1] + ' ' + v.textContent : '';`);
  await q6.evaluate(() => { const v = document.getElementById('v'); v.muted = true; v.currentTime = 40; });
  await waitFor(async () => (await shown()) === '', 12000);
  check('last minutes: before them only the dot is there', (await shown()) === '', String(await shown()));
  await q6.evaluate(() => { const v = document.getElementById('v'); v.playbackRate = 1; v.currentTime = 70; void v.play(); });
  const out = await waitFor(async () => (/^out /.test(await shown()) ? shown() : null), 4000);
  check('last minutes: Next lecture comes out next to the dot', out === 'out Next lecture', String(await shown()));
  await sleep(6000);
  check('last minutes: it only waits (still playing here, nothing ticked, no countdown)', (await shown()) === 'out Next lecture' && q6.url().includes(ids[0]) && !(await completes(ids[0])).length && !(await q6.evaluate(() => document.getElementById('v').paused)));
  if (process.env.SHOT_DIR) {
    await q6.evaluate(() => document.getElementById('v').pause());
    for (const [look, shade] of [['band', 'light'], ['pad', 'light'], ['pad', 'dark'], ['proof', 'light'], ['proof', 'dark']]) {
      await setState({ ...old, prefs: { ...old.prefs, appearance: { look, palette: 'night', shade } } });
      await q6.mouse.move(200, 500);
      await sleep(1600);
      await q6.screenshot({ path: join(process.env.SHOT_DIR, `next-${look}-${shade}.png`) });
      const at = await ovOf(q6, `const r = root.querySelector('.rest').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
      await q6.mouse.move(at.x, at.y, { steps: 3 });
      await sleep(500);
      await q6.screenshot({ path: join(process.env.SHOT_DIR, `next-${look}-${shade}-open.png`) });
    }
    await q6.mouse.move(200, 500);
    await sleep(1000);
  }
  // Half over the top edge of the picture, which is where it once grew and shrank for good.
  await q6.evaluate(() => { const v = document.getElementById('v'); v.style.cssText += ';position:fixed;left:0;top:200px;width:900px;height:400px'; v.currentTime = 40; void v.play(); });
  const dotOf = () => ovOf(q6, `const r = root.querySelector('.rest').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width };`);
  const edge = await q6.evaluate(() => { const v = document.getElementById('v'), r = v.getBoundingClientRect(); return r.top + (r.height - v.videoHeight * Math.min(r.width / v.videoWidth, r.height / v.videoHeight)) / 2; });
  const from = await dotOf();
  await q6.mouse.move(from.x, from.y);
  await q6.mouse.down();
  await q6.mouse.move(600, edge - 20, { steps: 6 });
  await q6.mouse.up();
  await q6.mouse.move(200, 20);
  await sleep(1500);
  const sizes = new Set();
  for (let i = 0; i < 40; i++) { sizes.add((await dotOf()).w); await sleep(100); }
  check('the dot keeps one size while the video plays under its edge', sizes.size === 1, [...sizes].join());
  await q6.evaluate(() => { document.getElementById('v').currentTime = 70; });
  await waitFor(async () => /^out /.test(await shown()), 4000);
  const spotOf = () => ovOf(q6, `const r = root.querySelector('.out [data-act="next-lecture"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
  await sleep(400); // it slides out first
  const where = await spotOf();
  await q6.mouse.move(where.x, where.y, { steps: 5 });
  await sleep(600);
  const then = await spotOf();
  check('last minutes: it stays under the pointer', JSON.stringify(then) === JSON.stringify(where), `${JSON.stringify(where)} -> ${JSON.stringify(then)}`);
  await q6.mouse.click(where.x, where.y);
  check('last minutes: pressing it opens the next lecture', !!(await waitFor(() => ctx.pages().some((p) => ids.slice(1).some((id) => p.url().includes(id))), 12000, 300)), q6.url().slice(0, 90));

  check('no page errors on the lesson or app pages', errors.length === 0, errors.join('; '));
} catch (e) {
  console.log('FAIL  unexpected error -- ' + (e.stack || e.message));
  failed = true;
} finally {
  await ctx?.close().catch(() => {});
  rmSync(userDir, { recursive: true, force: true });
}
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad || failed ? 1 : 0);
