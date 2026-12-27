// E2E: loads the built extension in Chromium and drives it against simulated Echo360 pages.
// Usage: npm --prefix extension run build && node scripts/e2e-extension.mjs
import { createRequire } from 'node:module';
import { readdirSync, existsSync, mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import https from 'node:https';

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

// Tabs the extension opens in the background (inactive) are not seen by Playwright, so its routing
// never applies to them. A local HTTPS server answers for echo360.org.uk instead (the host resolver
// maps the name to it); everything else fails DNS. Nothing leaves this machine.
const localEcho = { signedOut: false, hits: [] };
const SIGN_IN_HTML = '<!doctype html><title>Sign in</title><h1>Sign in to Echo360</h1>';
async function startLocalEcho() {
  try {
    const dir = mkdtempSync(join(tmpdir(), 'lc-e2e-tls-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=echo360.org.uk',
      '-addext', 'subjectAltName=DNS:echo360.org.uk', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
    const tls = { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) };
    rmSync(dir, { recursive: true, force: true });
    const server = https.createServer(tls, (req, res) => {
      const u = new URL(req.url, HOST);
      localEcho.hits.push(u.pathname);
      const send = (status, body, headers = { 'content-type': 'text/html' }) => { res.writeHead(status, headers); res.end(body); };
      if (u.pathname.startsWith('/section/')) return send(200, html('section.html'));
      if (u.pathname.startsWith('/lesson/')) return send(200, html('lesson.html'));
      if (localEcho.signedOut && u.pathname === '/') return send(302, '', { location: `${HOST}/directLogin` });
      if (localEcho.signedOut && u.pathname.startsWith('/directLogin')) return send(200, SIGN_IN_HTML);
      return send(404, 'not found', { 'content-type': 'text/plain' });
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    return server;
  } catch (e) {
    console.log('note: no local Echo360 server (' + e.message + '); background-tab checks will fail');
    return null;
  }
}
const echoServer = await startLocalEcho();
const resolverRules = (echoServer ? `MAP echo360.org.uk 127.0.0.1:${echoServer.address().port} , ` : '') + 'MAP * ~NOTFOUND , EXCLUDE localhost';

const userDir = mkdtempSync(join(tmpdir(), 'lc-e2e-'));
let ctx;
try {
  ctx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    ...(existsSync(CHROME) ? { executablePath: CHROME } : { channel: 'chromium' }),
    args: [
      `--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--autoplay-policy=no-user-gesture-required',
      // Hermetic: nothing may reach the real Echo360/Moodle. Requests that Playwright does not fulfil
      // go to the local server above (echo360.org.uk) or fail DNS instead of going out.
      '--no-proxy-server', `--host-resolver-rules=${resolverRules}`, '--ignore-certificate-errors',
    ],
    ignoreHTTPSErrors: true,
    ignoreDefaultArgs: ['--headless'],
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('lc:welcomeSeen', '1'); } catch {} });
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
  // Echo360's own player bar: the time left goes into it. The space before the speed was lost once (shown as "at2.25x").
  await lp.evaluate(() => { const bar = document.createElement('div'); bar.style.display = 'flex'; bar.innerHTML = '<div id="player-controls">0:00 / 1:30</div>'; document.body.append(bar); });
  const eta = await waitFor(() => lp.evaluate(() => {
    const el = document.querySelector('[data-eta-display]'), text = el?.firstChild, speed = el?.querySelector('strong');
    if (!text || !speed) return null;
    const words = document.createRange(); words.setStart(text, 0); words.setEnd(text, text.length - 1);
    return { text: el.textContent, gap: speed.getBoundingClientRect().left - words.getBoundingClientRect().right, color: getComputedStyle(el).color };
  }), 5000, 250);
  check('the time left is in the lecture bar, purple, with a space before the speed', !!eta && / left at 3x/.test(eta.text) && eta.gap > 2 && eta.color === 'rgb(187, 145, 255)', JSON.stringify(eta));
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

    // e) workspace: app window, study window, navigation, helper window, Echo refresh, launcher tab
    await workspaceChecks(dp);
  }
} catch (e) {
  console.log('FAIL  unexpected error -- ' + (e.stack || e.message));
  failed = true;
} finally {
  await ctx?.close().catch(() => {});
  rmSync(userDir, { recursive: true, force: true });
}
/* ------------------------------------------------------------------------------------------ */
/* Workspace checks (extension/src/background): enclosed windows and navigation.               */
/* ------------------------------------------------------------------------------------------ */
async function workspaceChecks(dp) {
  const sw = ctx.serviceWorkers()[0];
  const extId = new URL(sw.url()).host;
  const APP = `chrome-extension://${extId}/app/index.html`;
  const LESSON_X = 'G_wsp_2026-11-02T10:00:00.000_2026-11-02T11:00:00.000';
  const LESSON_Y = 'G_wsp_2026-11-04T10:00:00.000_2026-11-04T11:00:00.000';
  const URL_X = `${HOST}/lesson/${LESSON_X}/classroom`;
  const URL_Y = `${HOST}/lesson/${LESSON_Y}/classroom`;
  const reg = () => sw.evaluate(() => chrome.storage.session.get('lc:workspace').then((g) => g['lc:workspace'] ?? null));
  const win = (id) => sw.evaluate((i) => chrome.windows.get(i, { populate: true }).catch(() => null), id);
  const tab = (id) => sw.evaluate((i) => chrome.tabs.get(i).catch(() => null), id);
  const allTabs = () => sw.evaluate(() => chrome.tabs.query({}));
  const extSend = (msg) => dp.evaluate((m) => new Promise((r) => chrome.runtime.sendMessage(m, (x) => r(x ?? null))), msg);
  const pageFor = (url) => waitFor(() => ctx.pages().find((p) => p.url() === url), 10000, 200);

  /** Send a runtime message from OUR content script's isolated world on `page` (a real content-script sender). */
  async function contentSend(page, msg) {
    const cdp = await ctx.newCDPSession(page);
    const contexts = [];
    cdp.on('Runtime.executionContextCreated', (e) => contexts.push(e.context));
    await cdp.send('Runtime.enable');
    const c = await waitFor(() => contexts.find((x) => x.auxData && x.auxData.isDefault === false && (x.origin === `chrome-extension://${extId}` || /Catch-up/.test(x.name))), 5000, 100);
    if (!c) { await cdp.detach().catch(() => {}); return { error: 'no content-script context' }; }
    const r = await cdp.send('Runtime.evaluate', {
      expression: `new Promise((r) => chrome.runtime.sendMessage(${JSON.stringify(msg)}, (x) => r(x ?? null)))`,
      contextId: c.id, awaitPromise: true, returnByValue: true,
    });
    await cdp.detach().catch(() => {});
    return r.result?.value ?? { error: r.exceptionDetails?.text };
  }

  const opened = [];
  ctx.on('page', (p) => opened.push(() => p.url()));

  /** Resolve once no Echo refresh/Moodle sync has been running (or starting) for `stableMs`. */
  let busyWith = '';
  async function quiet(stableMs = 6000, maxMs = 120000) {
    const end = Date.now() + maxMs;
    let since = Date.now();
    while (Date.now() < end) {
      const [r, st] = await Promise.all([reg(), sw.evaluate(() => chrome.storage.local.get('lc:syncStatus').then((g) => g['lc:syncStatus'] ?? {}))]);
      const busy = (r?.refresh ?? []).length > 0 || st?.echo?.state === 'syncing' || st?.moodle?.state === 'syncing';
      busyWith = JSON.stringify({ refresh: r?.refresh, echo: st?.echo?.state, moodle: st?.moodle?.state });
      if (busy) since = Date.now();
      else if (Date.now() - since >= stableMs) return true;
      await sleep(300);
    }
    return false;
  }

  // A window + tab the user already had open: must never be moved, navigated, minimised or closed.
  const USER_URL = 'https://moodle.warwick.ac.uk/course/view.php?id=4242';
  await sw.evaluate((u) => chrome.windows.create({ url: u, type: 'normal', focused: true }), USER_URL);
  const userTab = await waitFor(async () => (await sw.evaluate((u) => chrome.tabs.query({ url: u, status: 'complete' }), USER_URL))[0], 10000, 250);

  // Start without managed Moodle/Echo360 helper tabs (the app may already have prepared sites on install).
  // Only our own registered tabs are closed: other tabs may share that window.
  const r0 = await reg();
  for (const t of [r0?.tabs?.moodle, r0?.tabs?.echo].filter(Boolean)) await sw.evaluate((id) => chrome.tabs.remove(id).catch(() => {}), t.tabId);
  await sleep(500);

  // 1. Single app window, popup type, reused.
  const a1 = await extSend({ type: 'lc/open-app', reason: 'manual' });
  const reg1 = await waitFor(async () => (await reg())?.app ? reg() : null, 5000, 200);
  const appWin = reg1?.app ? await win(reg1.app.windowId) : null;
  check('workspace: open app -> popup-type app window', a1?.ok === true && appWin?.type === 'popup', JSON.stringify({ a1, type: appWin?.type }));
  await extSend({ type: 'lc/open-app' });
  const reg1b = await reg();
  const appPopups = (await sw.evaluate(async (app) => {
    const ws = await chrome.windows.getAll({ populate: true, windowTypes: ['popup', 'app'] });
    return ws.filter((w) => w.tabs.some((t) => (t.url ?? '').startsWith(app))).length;
  }, APP));
  check('workspace: open app again reuses the same window (one app window)', reg1b?.app?.windowId === reg1?.app?.windowId && appPopups === 1, `windows=${appPopups}`);

  // 2. Study window opened once and reused; tab count does not grow.
  const o1 = await extSend({ type: 'lc/open-lecture', lectureId: 'wsp-l1', url: URL_X });
  const reg2 = await waitFor(async () => (await reg())?.study ? reg() : null, 5000, 200);
  const studyWin = reg2?.study ? await win(reg2.study.windowId) : null;
  await waitFor(async () => (await tab(reg2?.study?.tabId))?.status === 'complete', 10000, 250);
  const count1 = (await allTabs()).length;
  const o2 = await extSend({ type: 'lc/open-lecture', lectureId: 'wsp-l2', url: URL_Y, resumeSec: 30 });
  const navigated = await waitFor(async () => ((await tab(reg2?.study?.tabId))?.url === URL_Y ? true : null), 10000, 250);
  const reg2b = await reg();
  const count2 = (await allTabs()).length;
  check('workspace: lecture opens in a popup study window', o1?.ok === true && !o1.fallback && studyWin?.type === 'popup', JSON.stringify({ o1, type: studyWin?.type }));
  check('workspace: second lecture reuses the study window, tab count unchanged',
    o2?.ok === true && !!navigated && reg2b?.study?.windowId === reg2?.study?.windowId && reg2b?.study?.tabId === reg2?.study?.tabId && count2 === count1,
    JSON.stringify({ count1, count2, same: reg2b?.study?.tabId === reg2?.study?.tabId }));
  const rej = await extSend({ type: 'lc/open-lecture', lectureId: 'x', url: 'https://example.com/video' });
  check('workspace: refuses a non-Echo360 lecture URL', rej?.ok === false, JSON.stringify(rej));

  // 3. Navigation from the Echo360 page (a real content-script sender).
  var studyPage = await pageFor(URL_Y); // eslint-disable-line no-var -- also used in step 4
  if (!studyPage) check('workspace: study page found', false, ctx.pages().map((p) => p.url()).join(', '));
  else {
    await studyPage.waitForLoadState('load').catch(() => {});
    const notFromApp = await extSend({ type: 'lc/nav', action: 'back' });
    check('workspace: nav is refused from a non-Echo360 sender', notFromApp?.ok === false && notFromApp.reason === 'sender-not-allowed', JSON.stringify(notFromApp));

    // Mark THE registered app page: a reload or re-create would lose the marker.
    const appPage = await waitFor(() => ctx.pages().find((p) => p.url().startsWith(APP) && p !== dp && !p.isClosed()), 5000, 200);
    if (appPage) await appPage.evaluate(() => { window.__lcMark = 'boot-' + Math.random(); window.__lcNavCount = performance.getEntriesByType('navigation').length; });
    const mark0 = appPage ? await appPage.evaluate(() => window.__lcMark) : null;
    const studyTab0 = reg2.study.tabId;
    const back = await contentSend(studyPage, { type: 'lc/nav', action: 'back', lessonId: LESSON_Y });
    await sleep(500);
    const sw3 = await win(reg2.study.windowId);
    const aw3 = await win(reg1.app.windowId);
    const regBack = await reg();
    // Headless Chromium does not track OS focus, so only state/identity is asserted here.
    check('workspace: nav back returns to the app window and leaves the study window alone (not minimised)',
      back?.ok === true && back.target?.kind === 'app' && sw3?.state !== 'minimized' && !!aw3 && aw3.state !== 'minimized',
      JSON.stringify({ back, studyState: sw3?.state, appState: aw3?.state, appFocused: aw3?.focused }));
    check('workspace: nav back keeps the same app window/tab and the study tab (no re-create)',
      regBack?.app?.tabId === reg1.app.tabId && regBack?.app?.windowId === reg1.app.windowId && regBack?.study?.tabId === studyTab0, JSON.stringify({ app: regBack?.app, study: regBack?.study }));
    if (appPage) {
      const m1 = await appPage.evaluate(() => ({ mark: window.__lcMark, navs: performance.getEntriesByType('navigation').length }));
      check('workspace: nav back did not reload the app page (boot marker intact)', m1.mark === mark0 && m1.navs === 1, JSON.stringify({ mark0, ...m1 }));
    } else check('workspace: app page found for the reload marker', false, ctx.pages().map((p) => p.url()).join(', '));

    // next-task with a sheet as the next planned task -> app window routed to #/sheet/<id>.
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const state = {
      version: 2,
      modules: [{ id: 'wsp-m', name: 'Workspace Test Module', color: '#8B9CF7', priority: 3, playbackSpeed: 2, overhead: 0.2 }],
      lectures: [{ id: 'wsp-l2', moduleId: 'wsp-m', index: 1, title: 'WSP L1', durationMin: 60, watchedFraction: 0, done: false, source: 'manual', echoLessonId: LESSON_Y, url: URL_Y }],
      sheets: [{ id: 'sh-wsp', moduleId: 'wsp-m', title: 'WSP Sheet 1', estMin: 90, progress: 0, done: false, source: 'manual' }],
      availability: { weekly: [600, 600, 600, 600, 600, 600, 600], overrides: {} },
      settings: { startDate: today, targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
      sessions: [],
      updatedAt: new Date(Date.now() + 86400000).toISOString(),
    };
    await dp.evaluate((st) => chrome.storage.local.set({ 'lc:state': st }), state);
    await sleep(800);
    if (appPage) await appPage.evaluate(() => chrome.runtime.onMessage.addListener((m) => void (m?.type === 'lc/app-follow' && (window.__lcFollow = m))));
    const next = await contentSend(studyPage, { type: 'lc/nav', action: 'next-task', lessonId: LESSON_Y });
    const appUrl = await waitFor(async () => {
      const t = await tab(reg1.app.tabId);
      return t?.url?.endsWith('#/sheet/sh-wsp') ? t.url : null;
    }, 5000, 200);
    check('workspace: next-task routes a sheet to the app window #/sheet/<id>', next?.ok === true && next.target?.kind === 'sheet' && !!appUrl,
      JSON.stringify({ next, url: (await tab(reg1.app.tabId))?.url }));
    if (appPage) {
      const follow = await waitFor(() => appPage.evaluate(() => window.__lcFollow), 5000, 100);
      check('workspace: next-task tells the study session what is open now', follow?.kind === 'sheet' && follow?.refId === 'sh-wsp', JSON.stringify(follow));
      const inPlace = await appPage.evaluate(() => ({ mark: window.__lcMark, hash: location.hash, navs: performance.getEntriesByType('navigation').length }));
      check('workspace: next-task showed the sheet IN PLACE (same page, no reload, no URL navigation)', inPlace.mark === mark0 && inPlace.hash === '#/sheet/sh-wsp' && inPlace.navs === 1, JSON.stringify({ mark0, ...inPlace }));
      const regNext = await reg();
      check('workspace: next-task kept the same app tab id', regNext?.app?.tabId === reg1.app.tabId);
    }
    const ctxReply = await contentSend(studyPage, { type: 'lc/lesson-context', lessonId: LESSON_Y });
    check('workspace: lesson context from lc:state', ctxReply?.lectureId === 'wsp-l2' && ctxReply?.next?.task?.refId === 'sh-wsp', JSON.stringify(ctxReply));
  }

  // 4. Prepare sites: reuse the user's Moodle tab, open Echo360 in ONE minimised helper window, detect sign-in page.
  //    Wait until nothing runs in the background: the install-time prepare/refresh, or a refresh the app starts
  //    5 s after the user's Moodle page added course links. Otherwise its final status can overwrite this one.
  const idle = await quiet();
  if (!idle) check('workspace: background work settles before the sign-in check', false, `still busy after 120 s: ${busyWith}`);
  //    Then close every Moodle/Echo360 tab except the study window and the user's tab: the test's own earlier
  //    pages would count as "the user already has it open", and helper tabs from the install-time prepare go too,
  //    so this check always starts from the same place.
  const r4 = await reg();
  await sw.evaluate(async (keep) => {
    const tabs = await chrome.tabs.query({ url: ['https://echo360.org.uk/*', 'https://moodle.warwick.ac.uk/*'] });
    await Promise.all(tabs.filter((t) => !keep.includes(t.id)).map((t) => chrome.tabs.remove(t.id).catch(() => {})));
  }, [r4?.study?.tabId, userTab?.id].filter((x) => x !== undefined));
  await sleep(500);
  localEcho.signedOut = true;
  await ctx.route(/^https:\/\/echo360\.org\.uk\/(directLogin.*)?$/, (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/') return route.fulfill({ status: 302, headers: { location: `${HOST}/directLogin` } });
    return route.fulfill({ status: 200, contentType: 'text/html', body: SIGN_IN_HTML });
  });
  const prep = await extSend({ type: 'lc/prepare-sites', force: true });
  const reg4 = await reg();
  // Headless Chromium shows a window created minimised; the extension re-minimises it within 2 s.
  const helperWin = reg4?.helper ? await waitFor(async () => {
    const w = await win(reg4.helper.windowId);
    return w?.state === 'minimized' ? w : null;
  }, 4000, 200) ?? await win(reg4.helper.windowId) : null;
  const status4 = (await sw.evaluate(() => chrome.storage.local.get('lc:syncStatus')))['lc:syncStatus'];
  check('workspace: prepare-sites reuses the user\'s Moodle tab and opens Echo360 in a minimised helper window',
    prep?.ok === true && !reg4?.tabs?.moodle && reg4?.tabs?.echo?.windowId === reg4?.helper?.windowId && helperWin?.type === 'normal' && helperWin?.state === 'minimized',
    JSON.stringify({ prep, tabs: reg4?.tabs, helper: helperWin && { type: helperWin.type, state: helperWin.state, n: helperWin.tabs.length } }));
  check('workspace: signed-out Echo360 is reported in lc:syncStatus', status4?.echo?.state === 'signed-out', JSON.stringify(status4?.echo));

  // 5. Echo refresh: every known section opened in the helper window, parsed, then closed. Never a lesson page.
  const before = opened.length;
  const hitsBefore = localEcho.hits.length;
  const refresh = await extSend({ type: 'lc/echo-refresh', force: true });
  const done = await waitFor(async () => {
    const st = (await sw.evaluate(() => chrome.storage.local.get('lc:syncStatus')))['lc:syncStatus']?.echo;
    return st && st.state !== 'syncing' && st.state !== 'signed-out' ? st : null;
  }, 120000, 1000);
  const reg5 = await reg();
  const newUrls = [...opened.slice(before).map((f) => f()), ...localEcho.hits.slice(hitsBefore)];
  check('workspace: echo refresh checks every known section and reports ok', refresh?.ok === true && (refresh.total ?? 0) >= 2 && done?.state === 'ok' && done?.progress === undefined,
    JSON.stringify({ refresh, done }));
  check('workspace: echo refresh closes its tabs and opens no lesson pages', (reg5?.refresh ?? []).length === 0 && !newUrls.some((u) => u.includes('/lesson/')),
    JSON.stringify({ left: reg5?.refresh, newUrls }));

  // 6. Windows launcher tab (?launch=startup in an ordinary tab): replaced by the app window and closed.
  const lp = await ctx.newPage();
  await lp.goto(`${APP}?launch=startup`, { waitUntil: 'load' }).catch(() => {});
  const closed = await waitFor(async () => (await sw.evaluate((u) => chrome.tabs.query({ url: u + '*' }), APP)).every((t) => !t.url.includes('launch=startup')) || null, 10000, 250);
  const reg6 = await reg();
  check('workspace: launcher tab is closed and the existing app window is reused', !!closed && reg6?.app?.windowId === reg1?.app?.windowId, JSON.stringify({ closed, app: reg6?.app }));

  // 7. The user's own tab was never touched.
  const ut = await tab(userTab?.id);
  const uw = ut ? await win(ut.windowId) : null;
  check('workspace: pre-existing user tab untouched (same window, same URL, not minimised)',
    !!ut && ut.windowId === userTab.windowId && ut.url === USER_URL && uw?.state !== 'minimized', JSON.stringify({ ut: ut && { w: ut.windowId, url: ut.url }, was: userTab?.windowId, state: uw?.state }));
}

echoServer?.close();
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad || failed ? 1 : 0);
