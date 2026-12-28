// The copy for the browser stores, in a real Chromium against a made-up Echo360 page:
//  1. just installed: it runs on no site and reads nothing;
//  2. with Echo360 allowed: the class list is kept only once the button on the page is pressed, and nothing opens by itself;
//  3. with both allowed: a Moodle that wants a sign-in, and course lists full of Echo360 links, open no window until asked.
// The browser's own "allow" question cannot be pressed by a test, so parts 2 and 3 use a copy whose manifest already has the sites.
// Usage: node scripts/make-store.mjs && node scripts/e2e-store.mjs   (SHOT_DIR=<dir> also takes pictures)
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = process.env.EXT_DIR ?? join(root, 'store', 'extension');
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const SECTION = '11111111-2222-3333-4444-555555555555';
const PAGE = `https://echo360.org.uk/section/${SECTION}/home`;
const html = readFileSync(join(root, 'extension', 'test', 'e2e-fixtures', 'section.html'), 'utf8');
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === '' ? '' : ` -- ${detail}`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return undefined; }
const CHROME = (() => { try { for (const d of readdirSync('/opt/pw-browsers').filter((x) => /^chromium-\d+$/.test(x))) { const p = join('/opt/pw-browsers', d, 'chrome-linux64', 'chrome'); if (existsSync(p)) return p; } } catch {} return undefined; })();

async function open(dist, routes) {
  const dir = mkdtempSync(join(tmpdir(), 'lc-store-'));
  const ctx = await chromium.launchPersistentContext(dir, {
    ...(CHROME ? { executablePath: CHROME } : { channel: 'chromium' }), headless: true, ignoreDefaultArgs: ['--headless'], viewport: { width: 1366, height: 768 },
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--screen-info={1536x864}', '--window-size=1366,768', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'],
  });
  await ctx.route(/^https:\/\/echo360\.org\.uk\//, (r) => (new URL(r.request().url()).pathname.startsWith('/section/') ? r.fulfill({ status: 200, contentType: 'text/html', body: html }) : r.fulfill({ status: 404, body: '' })));
  await routes?.(ctx);
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 15_000 }));
  const id = new URL(sw.url()).host;
  return { ctx, sw, app: `chrome-extension://${id}/app/index.html`, stored: () => sw.evaluate(() => chrome.storage.local.get(null)), close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } };
}
const watchErrors = (page, list) => page.on('pageerror', (e) => list.push(e.message));

/** Words that only make sense for the copy installed from a folder. */
const OURS = /transcript|Prepare Moodle|Refresh Echo360|:\/\/extensions|npm run|Load unpacked|Catch-up folder|extension folder|Set up updates|GitHub|helper app|Echo360 has not synced/i;
async function justInstalled() {
  const b = await open(built);
  const errors = [];
  try {
    const m = await b.sw.evaluate(() => chrome.runtime.getManifest());
    check('it asks for no site when it is installed', !m.host_permissions?.length && !m.content_scripts?.length, JSON.stringify(m.host_permissions));
    check('it cannot see other tabs, history, downloads or cookies', JSON.stringify([...m.permissions].sort()) === '["activeTab","scripting","storage","unlimitedStorage"]', m.permissions.join());
    const echo = await b.ctx.newPage();
    await echo.goto(PAGE);
    await sleep(6000);
    check('nothing runs on an Echo360 page before it is connected', !(await b.stored())['lc:echoSections'] && !(await echo.locator('#lc-add').count()) && !(await echo.locator('.lc-pill').count()));
    const p = await b.ctx.newPage();
    watchErrors(p, errors);
    await p.goto(b.app);
    // The app opens itself as its own window; the page opened here may be the one it replaces.
    check('a new student gets the first screens', await until(async () => b.ctx.pages().some((x) => x.url().includes('#/welcome')), 8000), b.ctx.pages().map((x) => x.url()).join());
    if (shots) await p.screenshot({ path: join(shots, 'welcome-1.png') });
    await p.goto(`${b.app}#/welcome/2`);
    check('both sites are offered, neither is needed', await until(async () => (await p.getByRole('button', { name: 'Connect', exact: true }).count()) === 2, 8000));
    if (shots) (await sleep(900)), await p.screenshot({ path: join(shots, 'welcome-2.png') });
    await p.goto(`${b.app}#/welcome/3`);
    await p.getByRole('button', { name: 'Add a module' }).click();
    await p.getByRole('dialog').getByLabel(/name/i).first().fill('Geography of Cities');
    await p.getByRole('dialog').getByRole('button', { name: 'Add module' }).click();
    check('a module can be added by hand', await until(async () => (await b.stored())['lc:state']?.modules?.some((x) => x.name === 'Geography of Cities'), 8000));
    if (shots) (await sleep(900)), await p.screenshot({ path: join(shots, 'welcome-3.png') });
    await p.goto(`${b.app}#/settings`);
    const updates = p.getByText('Your browser updates this copy by itself');
    check('Settings says the browser updates it', await updates.waitFor({ timeout: 8000 }).then(() => true, () => false));
    await p.getByRole('button', { name: 'Install it on another laptop' }).click();
    const text = await p.locator('body').innerText();
    check('Settings offers nothing this copy does not do', !OURS.test(text), text.split('\n').filter((l) => OURS.test(l)).join(' / '));
    if (shots) await p.screenshot({ path: join(shots, 'settings.png'), fullPage: true });
    check('no page of a site was opened by itself', b.ctx.pages().filter((x) => x.url().startsWith('https:')).length === 1, b.ctx.pages().map((x) => x.url()).join());
    check('no errors', errors.length === 0, errors.join(' | '));
  } finally { await b.close(); }
}
async function echoAllowed() {
  const dist = mkdtempSync(join(tmpdir(), 'lc-store-allowed-'));
  cpSync(built, dist, { recursive: true });
  const m = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
  m.host_permissions = m.optional_host_permissions.filter((h) => h.includes('echo360'));
  writeFileSync(join(dist, 'manifest.json'), JSON.stringify(m));
  const b = await open(dist);
  try {
    check('allowed: the page scripts are in place', await until(async () => (await b.sw.evaluate(() => chrome.scripting.getRegisteredContentScripts())).length === 3, 8000), JSON.stringify(await b.sw.evaluate(() => chrome.scripting.getRegisteredContentScripts())));
    const page = await b.ctx.newPage();
    await page.goto(PAGE);
    const button = page.locator('#lc-add button').first();
    check('the class page offers its lectures', !!(await until(() => button.isVisible(), 12_000)), await page.locator('#lc-add').count());
    const words = await button.innerText().catch(() => '');
    check('and says how many', /^Add these \d+ lectures to Catch-up$/.test(words), words);
    if (shots) await page.screenshot({ path: join(shots, 'class-page.png') });
    await sleep(2500);
    check('nothing is kept until it is pressed', !(await b.stored())['lc:echoSections']);
    await button.click();
    check('one press adds the class', !!(await until(async () => (await b.stored())['lc:echoSections']?.[SECTION], 8000)));
    check('and says so', !!(await until(async () => /Added to Catch-up/.test(await page.locator('#lc-add [role=status]').innerText()), 5000)));
    await page.reload();
    await sleep(6000);
    check('nothing new: no button the next time', (await page.locator('#lc-add').count()) === 0);
    const before = b.ctx.pages().length;
    const app = await b.ctx.newPage();
    await app.goto(b.app);
    await sleep(5000);
    check('opening Catch-up opens no Echo360 page', b.ctx.pages().length === before + 1 && !(await b.sw.evaluate(() => chrome.tabs.query({}))).some((t) => t.windowId && /echo360/.test(t.url ?? '') && !t.url.includes('/section/')));
    const seen = await app.locator('body').innerText();
    check('Today has as many lectures as the button said', new RegExp(`lecture 1 of ${words.match(/\d+/)?.[0]}\\b`).test(seen), `${words} / ${seen.match(/lecture 1 of \d+/)?.[0]}`);
    check('and nothing about Moodle, which is not connected', !/not connected|Check now/i.test(seen), seen.match(/.*(not connected|Check now).*/i)?.[0]);
    if (shots) await app.screenshot({ path: join(shots, 'after-adding.png') });
    const r = await app.evaluate(() => new Promise((ok) => chrome.runtime.sendMessage({ type: 'lc/echo-refresh', force: true }, ok)));
    check('even when asked, it reads no class by itself', r?.skipped === true && r?.reason === 'store', JSON.stringify(r));
  } finally { await b.close(); rmSync(dist, { recursive: true, force: true }); }
}

/** Everything that is open, and every address that was asked for, while Moodle wants a sign-in and its courses link to Echo360. */
async function bothAllowed() {
  const dist = mkdtempSync(join(tmpdir(), 'lc-store-both-'));
  cpSync(built, dist, { recursive: true });
  const m = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
  m.host_permissions = m.optional_host_permissions;
  writeFileSync(join(dist, 'manifest.json'), JSON.stringify(m));
  const site = { signedIn: false, typed: false, hits: [] };
  const LTI = 'https://moodle.warwick.ac.uk/mod/lti/view.php?id=77';
  const b = await open(dist, async (ctx) => {
    const answer = (r, body, title) => r.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>${title}</title><body id="page-my-index">${body}</body>` });
    await ctx.route(/^https:\/\/(moodle|websignon)\.warwick\.ac\.uk\//, (r) => {
      const u = new URL(r.request().url());
      site.hits.push(`${r.request().isNavigationRequest() ? 'page ' : ''}${u.hostname}${u.pathname}`);
      if (u.hostname.startsWith('websignon')) return answer(r, '<form><input type="password"></form>', 'Sign in');
      // Signed out: the page goes to the sign-on site, as Moodle does. The app's own request cannot follow it there.
      if (!site.signedIn) return r.request().isNavigationRequest() ? answer(r, '<script>location.href="https://websignon.warwick.ac.uk/origin/hs"</script>', 'Moving') : r.abort();
      return answer(r, '<h1>Dashboard</h1>', 'Dashboard');
    });
  });
  try {
    const app = await b.ctx.newPage();
    await app.goto(b.app);
    await sleep(1500);
    // What a finished Moodle sync leaves behind: courses with links to their Echo360 lists.
    await b.sw.evaluate((links) => chrome.storage.local.set({ 'lc:moodle': { scrapedAt: new Date().toISOString(), courses: [{ id: '5', name: 'Geography of Cities', url: 'https://moodle.warwick.ac.uk/course/view.php?id=5', echoLinks: links, resources: [], assignments: [] }] } }), [PAGE, LTI]);
    await sleep(9000);
    const urls = () => b.ctx.pages().map((x) => x.url());
    check('Echo360 links from Moodle open nothing', !urls().some((u) => /^https:/.test(u)), urls().join());
    check('and no hidden window is waiting anywhere', (await b.sw.evaluate(() => chrome.windows.getAll())).every((w) => w.state !== 'minimized'));
    check('the background part made no request for Echo360', !site.hits.some((h) => /lti/.test(h)), site.hits.join());
    const ask = (interactive) => app.evaluate((i) => new Promise((ok) => chrome.runtime.sendMessage({ type: 'lc/moodle-session', interactive: i }, ok)), interactive);
    const quiet = await ask(false);
    check('a check nobody asked for says "signed out" and opens nothing', quiet?.state === 'signed-out' && !urls().some((u) => /^https:/.test(u)), JSON.stringify(quiet));

    const before = (await b.sw.evaluate(() => chrome.windows.getAll())).length;
    const pressed = ask(true);
    const shown = await until(async () => b.ctx.pages().find((x) => x.url().includes('websignon')), 8000);
    const wins = await b.sw.evaluate(() => chrome.windows.getAll());
    check('Sign in opens one window, in plain sight', !!shown && wins.length === before + 1 && wins.every((w) => w.state !== 'minimized'), JSON.stringify(wins.map((w) => w.state)));
    check('it cannot see the address of the sign-in page', await b.sw.evaluate(async (id) => (await chrome.tabs.query({ windowId: id })).every((t) => !t.url && !t.title), wins.at(-1).id));
    await sleep(10_000); // longer than it waits before deciding that this is a sign-in page
    check('and leaves the student alone while signing in', shown.url().includes('websignon') && !shown.isClosed());
    site.signedIn = true;
    await shown.goto('https://moodle.warwick.ac.uk/my/');
    const done = await Promise.race([pressed, sleep(15_000)]);
    check('it notices when that is done', done?.state === 'signed-in', JSON.stringify(done));
    check('and closes its window again', !!(await until(async () => shown.isClosed(), 5000)));

    // More on the same question must not throw away the chat; the address of that window cannot be seen.
    await b.ctx.route(/^https:\/\/chatgpt\.com\//, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Chat</title>' }));
    const chat = (url) => app.evaluate((u) => new Promise((ok) => chrome.runtime.sendMessage({ type: 'lc/assistant-window', action: 'open', dock: 'float', ...(u ? { url: u } : {}) }, ok)), url);
    await chat('https://chatgpt.com/');
    const chatPage = await until(async () => b.ctx.pages().find((x) => x.url().startsWith('https://chatgpt.com')), 8000);
    await chatPage?.goto('https://chatgpt.com/c/abc');
    await chat();
    await sleep(1200);
    check('the ChatGPT window keeps its chat', chatPage?.url() === 'https://chatgpt.com/c/abc' && b.ctx.pages().filter((x) => x.url().startsWith('https://chatgpt.com')).length === 1, chatPage?.url());
  } finally { await b.close(); rmSync(dist, { recursive: true, force: true }); }
}
await Promise.all([justInstalled(), echoAllowed(), bothAllowed()]);
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
