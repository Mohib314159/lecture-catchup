// E2E: buttons keep working when the browser stops answering the background part, and new files on disk (what the
// Windows updater puts there) are picked up with a restart that keeps the page and the data.
// Usage: npm run build && node scripts/e2e-restart.mjs
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.EXT_DIR ?? join(root, 'extension', 'dist');
if (!existsSync(join(dist, 'manifest.json'))) { console.error('extension/dist missing: run npm run build'); process.exit(2); }
const CHROME = process.env.CHROME_PATH || (() => {
  const base = '/opt/pw-browsers';
  try { for (const d of readdirSync(base).filter((x) => /^chromium-\d+$/.test(x))) { const p = join(base, d, 'chrome-linux64', 'chrome'); if (existsSync(p)) return p; } } catch {}
  return '';
})();
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ' -- ' + detail}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) { const end = Date.now() + ms; let v; while (Date.now() < end) { try { v = await fn(); if (v) return v; } catch {} await sleep(200); } return v; }

const work = mkdtempSync(join(tmpdir(), 'lc-restart-'));
const LESSON = (n) => `https://echo360.org.uk/lesson/G_x${n}_2026-10-06T10:00:00.000_2026-10-06T11:00:00.000/classroom`;
/** What an old copy of the app could have saved: one module and a few lectures. */
const STATE = {
  version: 3,
  modules: [{ id: 'm1', name: 'Social Psychology', code: 'PS111', color: '#8B9CF7', priority: 2, playbackSpeed: 1.5, overhead: 0.2 }],
  lectures: [1, 2, 3, 4, 5].map((n) => ({ id: `l${n}`, moduleId: 'm1', index: n, title: `Lecture ${n}`, durationMin: 50, watchedFraction: 0, done: false, source: 'manual', url: LESSON(n) })),
  sheets: [], sessions: [],
  availability: { weekly: [240, 240, 240, 240, 240, 240, 240], overrides: {} },
  settings: { startDate: new Date().toISOString().slice(0, 10), targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
};

async function open(name, again = false, state = STATE) {
  const dir = join(work, name);
  if (!again) cpSync(dist, dir, { recursive: true });
  const ctx = await chromium.launchPersistentContext(join(work, `${name}-profile`), {
    headless: true, viewport: null, ignoreDefaultArgs: ['--headless'],
    ...(existsSync(CHROME) ? { executablePath: CHROME } : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, '--headless=new', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'],
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('lc:welcomeSeen', '1'); } catch {} });
  // The check of Moodle and Echo360 at the start is answered at the worst moment: just after the app has said that
  // opening lectures has stopped answering, which that answer says nothing about.
  if (name === 'silence') await ctx.addInitScript(() => {
    if (!location.pathname.startsWith('/app/') || !globalThis.chrome?.runtime?.sendMessage) return;
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    globalThis.lateAnswers = 0;
    chrome.runtime.sendMessage = (m, reply) => real(m, (r) => {
      void chrome.runtime.lastError;
      if (!/prepare-sites|echo-refresh/.test(m?.type ?? '')) return reply?.(r);
      const wait = setInterval(() => {
        if (!/stopped answering/.test(document.body.innerText)) return;
        clearInterval(wait);
        reply?.(r);
        globalThis.lateAnswers++;
      }, 20);
    });
  });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 15000 }));
  // An unpacked extension only restarts with Developer mode on, which loading one needs anyway.
  const ext = await ctx.newPage();
  await ext.goto('chrome://extensions');
  await ext.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await ext.close();
  const app = `chrome-extension://${new URL(sw.url()).host}/app/index.html`;
  const page = await ctx.newPage();
  await page.goto(`${app}#/backlog`);
  await until(() => page.evaluate(() => !!document.querySelector('main')), 8000);
  if (again) return { dir, ctx, sw, app, page };
  // Put in from the popup, while the app is not running: an app with nothing in it may save that over this at any moment.
  await page.goto(app.replace('/app/index.html', '/popup/popup.html'));
  await page.evaluate(async (s) => { localStorage.setItem('lc:state', JSON.stringify(s)); await chrome.storage.local.set({ 'lc:state': s }); }, state);
  await page.goto(`${app}#/backlog`);
  const ready = await until(() => page.evaluate(() => !!document.querySelector('main [aria-label^="Play lecture"]')), 25_000);
  if (!ready) throw new Error(`${name}: Backlog never showed the lectures: ${(await page.evaluate(() => document.body.innerText)).slice(0, 300)}`);
  return { dir, ctx, sw, app, page };
}
const appPages = (ctx) => ctx.pages().filter((p) => p.url().includes('/app/index.html'));
const notices = (p) => p.locator('.lc-notice').allInnerTexts();

async function silence() {
  const { ctx, sw, page } = await open('silence');
  const lessons = () => page.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl || '').filter((u) => u.includes('/lesson/')));
  let n = 0;
  const press = () => page.evaluate((i) => document.querySelectorAll('main [aria-label^="Play lecture"]')[i].click(), n++);
  const opens = (i, ms) => until(async () => (await lessons()).includes(LESSON(i)), ms);
  await press();
  check('a lecture opens', await opens(1, 6000));
  // As after a laptop has been asleep: one call to the browser that is never answered.
  await sw.evaluate(() => { const real = chrome.windows.get; let once = true; chrome.windows.get = (...a) => (once ? ((once = false), new Promise(() => {})) : real.apply(chrome.windows, a)); });
  await press();
  await sleep(600);
  await press();
  check('the next one still opens', await opens(3, 8000), (await lessons()).join(' '));
  await until(() => page.evaluate(() => globalThis.lateAnswers > 0), 3000);
  await sleep(300);
  check('another check is answered just then', await page.evaluate(() => globalThis.lateAnswers > 0));
  check('and the page says what is wrong, with a way out', (await notices(page)).some((t) => /stopped answering/.test(t) && /Restart Catch-up/.test(t)), (await notices(page)).join(' / '));
  await page.reload();
  await until(() => page.evaluate(() => !!document.querySelector('main [aria-label^="Play lecture"]')), 8000);
  await press();
  check('it recovers by itself', await opens(4, 9000), (await lessons()).join(' '));
  check('and the message goes', await until(async () => !(await notices(page)).some((t) => /stopped answering/.test(t)), 6000));
  await ctx.close();
}

async function newFiles() {
  const { dir, ctx, app, page } = await open('files');
  const put = (version) => { const f = join(dir, 'manifest.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), version })); };
  const facts = (p) => p.evaluate(async () => ({ v: chrome.runtime.getManifest().version, hash: location.hash, lectures: (await chrome.storage.local.get('lc:state'))['lc:state'].lectures.length }));
  const back = (version) => until(async () => { for (const p of appPages(ctx)) { const f = await facts(p); if (f.v === version) return f; } }, 12_000);
  await page.evaluate(() => { location.hash = '#/insights'; });
  put('99.0.0');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  check('with the page open, new files only offer a restart', await until(async () => (await notices(page)).some((t) => t.includes('Version 99.0.0 is in place')), 5000), (await notices(page)).join(' / '));
  await page.locator('.lc-notice button', { hasText: 'Restart Catch-up' }).evaluate((b) => b.click()).catch(() => undefined);
  const a = await back('99.0.0');
  check('the restart uses them, on the same page, with everything saved', a?.hash === '#/insights' && a.lectures === 5, JSON.stringify(a));
  put('99.0.1');
  for (const p of appPages(ctx)) await p.close();
  const next = await ctx.newPage();
  await next.goto(`${app}#/plan`).catch(() => undefined);
  const b = await back('99.0.1');
  check('opening Catch-up with newer files waiting uses them straight away', b?.hash === '#/plan' && b.lectures === 5, JSON.stringify(b));
  await sleep(2500);
  check('once, not over and over', appPages(ctx).length === 1 && (await facts(appPages(ctx)[0])).v === '99.0.1', String(appPages(ctx).length));
  await ctx.close();
}

/** The updater with the browser open: Catch-up is switched off, the files change, it is switched on again. */
async function offAndOn() {
  const { dir, ctx, app, page } = await open('switch');
  const id = new URL(app).host;
  const mine = await ctx.newPage();
  await mine.goto('data:text/html,<title>mine</title>my own tab');
  const ext = await ctx.newPage();
  await ext.goto('chrome://extensions');
  const turn = (on) => ext.evaluate(([i, v]) => chrome.management.setEnabled(i, v), [id, on]);
  await turn(false);
  await until(() => page.isClosed(), 5000);
  const f = join(dir, 'manifest.json');
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), version: '99.2.0' }));
  await turn(true);
  const got = await until(async () => {
    for (const p of appPages(ctx)) {
      const v = await p.evaluate(async () => ({ v: chrome.runtime.getManifest().version, lectures: (await chrome.storage.local.get('lc:state'))['lc:state'].lectures.length }));
      if (v.v === '99.2.0') return v;
    }
  }, 12_000);
  check('switched off, updated and on again: the new version opens by itself with everything saved', got?.lectures === 5, JSON.stringify(got));
  await sleep(2500);
  check('once, and no other tab was touched', appPages(ctx).length === 1 && !mine.isClosed() && (await mine.title()) === 'mine', ctx.pages().map((p) => p.url().slice(0, 60)).join(' ; '));
  await ctx.close();
}

/** What the updater does when nothing is open: the browser is closed, the files change, the browser is opened again. */
async function whileClosed() {
  const first = await open('closed');
  await first.ctx.close();
  const f = join(first.dir, 'manifest.json');
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), version: '99.1.0' }));
  writeFileSync(join(first.dir, 'update.json'), JSON.stringify({ checkedAt: new Date().toISOString(), ready: null, asks: null, failed: null }));
  const { ctx, page, app } = await open('closed', true);
  const got = await until(() => page.evaluate(async () => { const s = (await chrome.storage.local.get('lc:state'))['lc:state']; return s && { v: chrome.runtime.getManifest().version, lectures: s.lectures.length }; }), 8000);
  check('after an update with the browser closed: new version, same data, no restart needed', app === first.app && got?.v === '99.1.0' && got.lectures === 5 && !(await notices(page)).some((t) => /in place|answering/.test(t)), JSON.stringify(got));
  await page.evaluate(() => { location.hash = '#/settings'; });
  const line = await until(async () => /Catch-up 99\.1\.0\s+This is the newest version\. Checked just now\./.exec(await page.locator('main').innerText())?.[0], 6000);
  check('Settings shows the version and that it is the newest', !!line, (await page.locator('main').innerText()).slice(0, 200));
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, 'settings-version.png') });
  await ctx.close();
}

/**
 * What a read of Echo360 leaves behind when the browser stops the background part halfway: a saved "reading 0 of 3" with
 * nothing doing it. (The worker cannot really be stopped here: the test's own connection keeps it alive.)
 */
async function cutOff() {
  // Without the read at launch, which would hide one that never carries on.
  const { ctx, page } = await open('cutoff', false, { ...STATE, prefs: { desktop: { prepareSitesOnLaunch: false } } });
  for (const p of appPages(ctx)) if (p !== page) await p.close(); // the window that opens at install started before that was set
  const status = () => page.evaluate(async () => (await chrome.storage.local.get('lc:syncStatus'))['lc:syncStatus']?.echo);
  const reading = () => page.evaluate(async () => (await chrome.tabs.query({})).filter((t) => (t.url || t.pendingUrl || '').includes('/section/')).length);
  const at = new Date(Date.now() - 10 * 60_000).toISOString();
  await page.evaluate(async ([links, at]) => {
    await chrome.storage.local.set({
      'lc:moodle': { fetchedAt: at, courses: links.map((l, i) => ({ id: i + 1, name: `Course ${i + 1}`, echoLinks: [l] })) },
      'lc:syncStatus': { echo: { state: 'syncing', at, attempts: 0, progress: { done: 0, total: 3 } } },
    });
  }, [[1, 2, 3].map((n) => `https://echo360.org.uk/section/0000000${n}-0000-4000-8000-000000000000/home`), at]);
  // Finding new Echo360 links on Moodle also starts a read, a few seconds on. That is not what is tested.
  await page.evaluate((map) => chrome.storage.local.set({ 'lc:echoCourseMap': map }), Object.fromEntries([1, 2, 3].map((n) => [`0000000${n}-0000-4000-8000-000000000000`, n])));
  const moved = await until(async () => (await status()).at !== at, 40_000);
  check('a read of Echo360 that was cut off is not left at 0 of 3', moved, JSON.stringify(await status()));
  check('and it carries on by itself', await until(async () => (await status()).state === 'syncing' && (await reading()) > 0, 5000), JSON.stringify(await status()));
  // No site can be reached in this test, so what opens is the browser's own "can't reach this page".
  check("and when Echo360 can't be reached, it says so", await until(async () => (await status()).unreachable === true, 25_000), JSON.stringify(await status()));
  await ctx.close();
}

try {
  await Promise.all([silence(), newFiles(), whileClosed(), offAndOn(), cutOff()]);
} catch (e) {
  check('finished', false, e.stack);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
