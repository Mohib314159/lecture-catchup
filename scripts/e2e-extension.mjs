// E2E: loads the built extension in Chromium and drives it against simulated Echo360 pages.
// Usage: npm --prefix extension run build && node scripts/e2e-extension.mjs
import { createRequire } from 'node:module';
import { readdirSync, existsSync, mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.EXT_DIR ? process.env.EXT_DIR : join(root, 'extension', 'dist');
const fx = join(root, 'extension', 'test', 'e2e-fixtures');
const HOST = 'https://echo360.org.uk';
const SECTION = '11111111-2222-3333-4444-555555555555';
const LESSON2 = 'G_abc_2026-10-08T10:00:00.000_2026-10-08T11:00:00.000';
const LESSON = 'G_abc_2026-10-06T10:00:00.000_2026-10-06T11:00:00.000';

const CHROME = process.env.CHROME_PATH || (() => {
  const base = '/opt/pw-browsers';
  try { for (const d of readdirSync(base).filter((x) => /^chromium-\d+$/.test(x))) { const p = join(base, d, 'chrome-linux64', 'chrome'); if (existsSync(p)) return p; } } catch {}
  return '';
})();
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' -- ' + detail : ''}`);
};
const skip = (name, why) => console.log(`SKIP  ${name} -- ${why}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 500) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch {} await sleep(step); }
  return last;
}

if (!existsSync(join(dist, 'manifest.json'))) { console.error('extension/dist missing: run npm --prefix extension run build'); process.exit(2); }
const hasTracker = existsSync(join(dist, 'echo', 'lesson-content.js'));
const hasApp = existsSync(join(dist, 'app', 'index.html'));

const video = readFileSync(join(fx, 'lecture.webm'));
const html = (f) => readFileSync(join(fx, f), 'utf8');

const userDir = mkdtempSync(join(tmpdir(), 'lc-e2e-'));
let ctx;
try {
  ctx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    ...(existsSync(CHROME) ? { executablePath: CHROME } : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--autoplay-policy=no-user-gesture-required'],
    ignoreDefaultArgs: ['--headless'],
  });
} catch (e) {
  console.error('could not launch chromium:', e.message); process.exit(2);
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
    if (url.pathname === '/embed-section') return route.fulfill({ status: 200, contentType: 'text/html', body: html('section.html') });
    if (url.pathname.startsWith('/section/')) return route.fulfill({ status: 200, contentType: 'text/html', body: html('section.html') });
    if (url.pathname.startsWith('/lesson/')) return route.fulfill({ status: 200, contentType: 'text/html', body: html('lesson.html') });
    return route.fulfill({ status: 404, body: 'not found' });
  });

  let sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null);
  check('extension service worker starts', !!sw, sw ? sw.url() : 'no service worker (extension not loaded?)');
  if (!sw) throw new Error('extension did not load');
  const extId = new URL(sw.url()).host;
  const store = () => sw.evaluate(() => chrome.storage.local.get(null));

  // a) section page
  const sp = await ctx.newPage();
  const spErrors = [];
  sp.on('pageerror', (e) => spErrors.push(e.message));
  await sp.goto(`${HOST}/section/${SECTION}/home`, { waitUntil: 'load' });
  const secs = await waitFor(async () => (await store())['lc:echoSections']?.[SECTION], 10000);
  check('section page writes lc:echoSections', !!secs, secs ? '' : JSON.stringify(Object.keys(await store())));
  if (secs) {
    check('section course name', secs.name === 'MA270 Analysis 3', secs.name);
    const past = secs.lessons.filter((l) => !l.future), fut = secs.lessons.filter((l) => l.future);
    check('3 non-future + 1 future lessons', past.length === 3 && fut.length === 1, `${past.length}/${fut.length}`);
    check('scheduledMin 60 on all lessons', secs.lessons.every((l) => l.scheduledMin === 60), JSON.stringify(secs.lessons.map((l) => l.scheduledMin)));
    check('lesson url + sectionId', secs.lessons.every((l) => l.sectionId === SECTION && l.url.startsWith(`${HOST}/lesson/`)));
  }
  check('section page has no page errors', spErrors.length === 0, spErrors.join('; '));

  // b) speed injector + c) tracker on lesson page
  const lp = await ctx.newPage();
  const lpErrors = [];
  lp.on('pageerror', (e) => lpErrors.push(e.message));
  await lp.goto(`${HOST}/lesson/${LESSON}/classroom`, { waitUntil: 'load' });
  await lp.waitForFunction(() => document.getElementById('v')?.readyState >= 1, null, { timeout: 15000 });
  const dur = await lp.evaluate(() => document.getElementById('v').duration);
  check('fixture video loads (~90s)', Math.abs(dur - 90) < 2, String(dur));

  await sleep(1500);
  await lp.evaluate(() => window.postMessage({ type: 'SET_ECHO_SPEED', speed: 3 }, '*'));
  const rate = await waitFor(() => lp.evaluate(() => document.getElementById('v').playbackRate === 3 ? 3 : 0), 5000, 250);
  check('speed injector sets playbackRate above 2 (3x)', rate === 3, `rate=${await lp.evaluate(() => document.getElementById('v').playbackRate)}`);
  check('lesson page has no page errors (injector)', lpErrors.length === 0, lpErrors.join('; '));

  if (!hasTracker) {
    skip('playback tracker (lc:watch)', 'extension/dist/echo/lesson-content.js not built yet');
  } else {
    await lp.evaluate(async () => { const v = document.getElementById('v'); v.muted = true; await v.play(); });
    await sleep(25000);
    await lp.evaluate(() => { window.dispatchEvent(new Event('pagehide')); document.dispatchEvent(new Event('visibilitychange')); });
    const rec = await waitFor(async () => {
      const w = (await store())['lc:watch'];
      return w && Object.values(w)[0]?.coveredSec > 20 ? w : null;
    }, 20000);
    const w = rec ?? (await store())['lc:watch'];
    const r = w && (w[LESSON] ?? Object.values(w)[0]);
    check('lc:watch record keyed by lessonId', !!w?.[LESSON], w ? Object.keys(w).join(',') : 'no lc:watch');
    if (r) {
      check('coveredSec > 20', r.coveredSec > 20, String(r.coveredSec));
      check('activeSec > 10', r.activeSec > 10, String(r.activeSec));
      check('intervals non-empty', Array.isArray(r.intervals) && r.intervals.length > 0, JSON.stringify(r.intervals));
      check('durationSec ~ 90', Math.abs((r.durationSec ?? 0) - 90) < 2, String(r.durationSec));
      check('lastSpeed recorded', r.lastSpeed >= 2, String(r.lastSpeed));
    } else check('lc:watch record has data', false, 'none');
    check('lesson page has no page errors (tracker)', lpErrors.length === 0, lpErrors.join('; '));

    // section page pill reflects watch data
    await sp.reload({ waitUntil: 'load' });
    const pill = await waitFor(() => sp.evaluate(() => document.querySelector('.lc-pill')?.textContent ?? null), 8000);
    check('section page shows progress pill', !!pill, String(pill));
  }

  // SPA navigation: section page -> client-side route to a lesson; tracker must start
  if (hasTracker) {
    const np = await ctx.newPage();
    const npErrors = [];
    np.on('pageerror', (e) => npErrors.push(e.message));
    await np.goto(`${HOST}/section/${SECTION}/home`, { waitUntil: 'load' });
    await sleep(1500);
    await np.evaluate((id) => {
      history.pushState({}, '', `/lesson/${encodeURIComponent(id)}/classroom`);
      document.body.innerHTML = '<h1>MA270 Analysis 3</h1><video id="v" src="/fixtures/lecture.webm" width="320" height="180" muted playsinline></video>';
    }, LESSON2);
    await np.waitForFunction(() => document.getElementById('v')?.readyState >= 1, null, { timeout: 15000 });
    await np.evaluate(async () => { const v = document.getElementById('v'); v.muted = true; await v.play(); });
    await sleep(15000);
    await np.evaluate(() => { window.dispatchEvent(new Event('pagehide')); document.dispatchEvent(new Event('visibilitychange')); });
    const spaRec = await waitFor(async () => {
      const r = (await store())['lc:watch']?.[LESSON2];
      return r && r.coveredSec > 8 ? r : null;
    }, 15000);
    check('SPA nav section -> lesson: tracker records watch time', !!spaRec, spaRec ? `coveredSec=${spaRec.coveredSec}` : JSON.stringify(Object.keys((await store())['lc:watch'] ?? {})));
    check('SPA nav page has no page errors', npErrors.length === 0, npErrors.join('; '));
    await np.close();
  }

  // Echo section embedded in a Moodle iframe (LTI)
  {
    await ctx.route(/^https:\/\/moodle\.warwick\.ac\.uk\/.*/, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><html><body><h1>Course</h1><iframe id="f" src="${HOST}/embed-section" width="800" height="600"></iframe></body></html>` }));
    const SECTION2 = '99999999-2222-3333-4444-555555555555';
    await ctx.route(new RegExp('^https://echo360\\.org\\.uk/section/' + SECTION2), (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: html('section.html') }));
    const mp = await ctx.newPage();
    await mp.goto('https://moodle.warwick.ac.uk/course/view.php?id=1', { waitUntil: 'load' });
    await mp.evaluate((u) => { document.getElementById('f').src = u; }, `${HOST}/section/${SECTION2}/home`);
    const inIframe = await waitFor(async () => (await store())['lc:echoSections']?.[SECTION2], 10000);
    check('section page in Moodle iframe writes lc:echoSections', !!inIframe, inIframe ? '' : JSON.stringify(Object.keys((await store())['lc:echoSections'] ?? {})));
    await mp.close();
  }

  // popup renders
  const pp = await ctx.newPage();
  const ppErrors = [];
  pp.on('pageerror', (e) => ppErrors.push(e.message));
  pp.on('console', (m) => { if (m.type() === 'error') ppErrors.push(m.text()); });
  await pp.goto(`chrome-extension://${extId}/popup/popup.html`, { waitUntil: 'load' });
  await sleep(1000);
  const ptxt = (await pp.evaluate(() => document.body.innerText)).trim();
  check('popup renders text without errors', ptxt.length > 0 && ppErrors.length === 0, ppErrors.join('; ') || `${ptxt.length} chars`);

  // d) dashboard
  if (!hasApp) skip('dashboard', 'extension/dist/app not present (web/dist not built)');
  else {
    const dp = await ctx.newPage();
    const dErrors = [];
    dp.on('pageerror', (e) => dErrors.push(e.message));
    dp.on('console', (m) => { if (m.type() === 'error') dErrors.push(m.text()); });
    await dp.goto(`chrome-extension://${extId}/app/index.html`, { waitUntil: 'load' });
    await sleep(2500);
    const txt = (await dp.evaluate(() => document.body.innerText)).trim();
    check('dashboard renders text', txt.length > 20, `${txt.length} chars`);
    check('dashboard has no console errors', dErrors.length === 0, dErrors.join('; '));
    const hasData = txt.includes('MA270') || (await store())['lc:state'];
    check('dashboard reflects imported data (MA270 text or lc:state)', !!hasData);
  }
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
