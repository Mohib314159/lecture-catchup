// E2E (offline, mocks only): Moodle session renewal through the background helper tab and the in-page
// fetch proxy. A local HTTPS server answers for moodle.warwick.ac.uk and websignon.warwick.ac.uk
// (the host resolver maps both names to it); nothing leaves this machine.
//   Flow: no Moodle cookie -> the extension page's fetch is bounced to the sign-on host (cannot follow)
//         -> MSG_MOODLE_SESSION loads /my/ in the helper tab, the SSO bounce renews the cookie
//         -> signed-in with a tabId -> MSG_MOODLE_FETCH in the page context works (text and bytes)
//         -> a cookie that never renews is reported signed-out.
// Usage: EXT_DIR=/tmp/lc-m/ext node scripts/e2e-moodle-session.mjs
import { createRequire } from 'node:module';
import { readdirSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import https from 'node:https';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.EXT_DIR ? process.env.EXT_DIR : join(root, 'extension', 'dist');
const CHROME = process.env.CHROME_PATH || (() => {
  const base = '/opt/pw-browsers';
  try { for (const d of readdirSync(base).filter((x) => /^chromium-\d+$/.test(x))) { const p = join(base, d, 'chrome-linux64', 'chrome'); if (existsSync(p)) return p; } } catch {}
  return '';
})();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' -- ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 300) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch {} await sleep(step); }
  return last;
}
if (!existsSync(join(dist, 'manifest.json'))) { console.error('extension build missing'); process.exit(2); }

const MOODLE = 'https://moodle.warwick.ac.uk';
const SSO = 'https://websignon.warwick.ac.uk';
const S3 = 'https://uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com';
const EVIL = 'https://files.evil.example';
const PDF = Buffer.from('%PDF-1.4\n' + 'x'.repeat(1_200_000) + '\n%%EOF');
const srv = { renews: true, hits: [], waiting: [] };
const dir = mkdtempSync(join(tmpdir(), 'lc-e2e-tls-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=moodle.warwick.ac.uk',
  '-addext', 'subjectAltName=DNS:moodle.warwick.ac.uk,DNS:websignon.warwick.ac.uk,DNS:uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com,DNS:files.evil.example', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
const tls = { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) };
rmSync(dir, { recursive: true, force: true });
const server = https.createServer(tls, (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const u = new URL(req.url, 'https://' + host);
  srv.hits.push(host + u.pathname);
  const send = (s, body, h = { 'content-type': 'text/html' }) => { res.writeHead(s, h); res.end(body); };
  const hasCookie = /MoodleSession=ok/.test(req.headers.cookie || '');
  // Stand-ins for Warwick's file storage (signed redirect target) and for an untrusted host. Neither
  // sends CORS headers, so only a host the extension has permission for is readable.
  if (host === 'uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com' || host === 'files.evil.example') {
    srv.storageCookies = (srv.storageCookies ?? 0) + (req.headers.cookie ? 1 : 0);
    return send(200, PDF, { 'content-type': 'application/pdf' });
  }
  if (host === 'websignon.warwick.ac.uk') {
    if (!srv.renews) return send(200, '<!doctype html><title>Sign in</title><form><input type="password"></form>');
    return send(302, '', { location: `${MOODLE}/sso-return` });
  }
  // Moodle that takes its time: nothing answers until the test lets go.
  if (srv.hold && host === 'moodle.warwick.ac.uk') { srv.held = (srv.held ?? 0) + 1; return void srv.waiting.push(() => send(503, 'late')); }
  if (u.pathname === '/sso-return') return send(302, '', { location: `${MOODLE}/my/`, 'set-cookie': 'MoodleSession=ok; Path=/; Secure; SameSite=None' });
  if (!hasCookie) return send(302, '', { location: `${SSO}/origin/hs?back=1` });
  if (u.pathname === '/pluginfile.php/1/mod_resource/content/1/a.pdf') return send(200, PDF, { 'content-type': 'application/x-forcedownload' });
  if (u.pathname === '/pluginfile.php/1/mod_resource/content/2/s3.pdf') return send(303, '', { location: `${S3}/ab/cd/abcdef0123?X-Amz-Expires=300&X-Amz-Signature=deadbeef` });
  if (u.pathname === '/pluginfile.php/1/mod_resource/content/3/evil.pdf') return send(303, '', { location: `${EVIL}/x.pdf` });
  if (u.pathname === '/mod/resource/view.php') return send(200, `<!doctype html><title>Resource ${u.searchParams.get('id')}</title><body id="page-mod-resource-view"><h1>Problem Sheet 3</h1></body>`);
  return send(200, '<!doctype html><title>Dashboard</title><body id="page-my-index"><h1>Dashboard</h1></body>');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;

const userDir = mkdtempSync(join(tmpdir(), 'lc-e2e-'));
const ctx = await chromium.launchPersistentContext(userDir, {
  headless: true,
  ...(existsSync(CHROME) ? { executablePath: CHROME } : { channel: 'chromium' }),
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--no-proxy-server',
    `--host-resolver-rules=MAP moodle.warwick.ac.uk 127.0.0.1:${port} , MAP websignon.warwick.ac.uk 127.0.0.1:${port} , MAP uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com 127.0.0.1:${port} , MAP files.evil.example 127.0.0.1:${port} , MAP * ~NOTFOUND , EXCLUDE localhost`, '--ignore-certificate-errors'],
  ignoreHTTPSErrors: true,
  ignoreDefaultArgs: ['--headless'],
});
let failed = false;
try {
  let sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const dp = await ctx.newPage();
  await dp.goto(`chrome-extension://${extId}/popup/popup.html`, { waitUntil: 'load' });
  const send = (msg) => dp.evaluate((m) => new Promise((r) => chrome.runtime.sendMessage(m, (x) => r(x ?? null))), msg);

  const direct = await dp.evaluate(async (u) => { try { const r = await fetch(u, { credentials: 'include' }); return { ok: true, url: r.url }; } catch (e) { return { ok: false, err: String(e) }; } }, `${MOODLE}/my/`);
  check('page fetch cannot follow the sign-on bounce without a Moodle cookie', direct.ok === false, JSON.stringify(direct));

  const s1 = await send({ type: 'lc/moodle-session' });
  check('session warm-up renews the cookie through the sso bounce and reports signed-in with a tab', s1?.ok === true && s1.state === 'signed-in' && typeof s1.tabId === 'number', JSON.stringify(s1));
  check('the bounce really went through the sign-on host', srv.hits.includes('websignon.warwick.ac.uk/origin/hs') && srv.hits.includes('moodle.warwick.ac.uk/sso-return'));

  const after = await dp.evaluate(async (u) => { try { const r = await fetch(u, { credentials: 'include' }); return { ok: r.ok, url: r.url }; } catch (e) { return { ok: false, err: String(e) }; } }, `${MOODLE}/my/`);
  check('after renewal the page fetch works again', after.ok === true, JSON.stringify(after));

  const text = await dp.evaluate(([tabId, url]) => new Promise((r) => chrome.tabs.sendMessage(tabId, { type: 'lc/moodle-fetch', id: 't1', url, method: 'GET', as: 'text' }, (x) => r(x ?? null))), [s1.tabId, `${MOODLE}/my/`]);
  check('in-page fetch returns text with the final url', text?.ok === true && /Dashboard/.test(text.text) && text.url === `${MOODLE}/my/`, JSON.stringify({ ...text, text: text?.text?.slice(0, 40) }));

  const refused = await dp.evaluate(([tabId]) => new Promise((r) => chrome.tabs.sendMessage(tabId, { type: 'lc/moodle-fetch', id: 't2', url: 'https://echo360.org.uk/', method: 'GET', as: 'text' }, (x) => r(x ?? null))), [s1.tabId]);
  check('in-page fetch refuses another origin', refused?.ok === false && refused.error === 'foreign-origin', JSON.stringify(refused));

  const bytes = await dp.evaluate(([tabId, url]) => new Promise((resolve) => {
    const got = [];
    const onConnect = (port) => {
      if (port.name !== 'lc-moodle-bytes:b1') return;
      port.onMessage.addListener((m) => got.push(m));
    };
    chrome.runtime.onConnect.addListener(onConnect);
    chrome.tabs.sendMessage(tabId, { type: 'lc/moodle-fetch', id: 'b1', url, method: 'GET', as: 'bytes', maxBytes: 50e6 }, (reply) => {
      setTimeout(() => {
        chrome.runtime.onConnect.removeListener(onConnect);
        const bin = got.sort((a, b) => a.seq - b.seq).map((c) => atob(c.b64)).join('');
        resolve({ reply, chunks: got.length, last: got.some((c) => c.last), len: bin.length, head: bin.slice(0, 5) });
      }, 800);
    });
  }), [s1.tabId, `${MOODLE}/pluginfile.php/1/mod_resource/content/1/a.pdf`]);
  check('bytes stream over a port as chunks and reassemble (x-forcedownload content type)', bytes.reply?.ok === true && bytes.len === PDF.length && bytes.head === '%PDF-' && bytes.chunks >= 3 && bytes.last, JSON.stringify(bytes));

  // Warwick serves files through a signed redirect to its storage host: one real download, end to end.
  const viaS3 = await dp.evaluate(async (u) => {
    try {
      const r = await fetch(u, { credentials: 'include', redirect: 'follow', cache: 'no-store' });
      const b = new Uint8Array(await r.arrayBuffer());
      return { ok: r.ok, host: new URL(r.url).hostname, len: b.length, head: String.fromCharCode(...b.slice(0, 5)) };
    } catch (e) { return { ok: false, err: String(e) }; }
  }, `${MOODLE}/pluginfile.php/1/mod_resource/content/2/s3.pdf`);
  check('a PDF redirected to Warwick file storage downloads in full from the extension page', viaS3.ok === true && viaS3.host === 'uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com' && viaS3.len === PDF.length && viaS3.head === '%PDF-', JSON.stringify(viaS3));
  check('Moodle cookies are not sent to the storage host', !srv.storageCookies, String(srv.storageCookies ?? 0));
  const viaEvil = await dp.evaluate(async (u) => {
    try { const r = await fetch(u, { credentials: 'include', redirect: 'follow', cache: 'no-store' }); await r.arrayBuffer(); return { ok: true, host: new URL(r.url).hostname }; } catch (e) { return { ok: false, err: String(e).slice(0, 80) }; }
  }, `${MOODLE}/pluginfile.php/1/mod_resource/content/3/evil.pdf`);
  check('a redirect to any other host is not readable (no host permission)', viaEvil.ok === false, JSON.stringify(viaEvil));

  // "Open on Moodle" opens the resource where you can see it, and a background session check
  // (which navigates the helper tab to the dashboard) does not replace it.
  const RES = `${MOODLE}/mod/resource/view.php?id=77`;
  const opened = await send({ type: 'lc/open-managed', purpose: 'moodle', url: RES });
  await waitFor(() => dp.evaluate(async (u) => (await chrome.tabs.query({ url: 'https://moodle.warwick.ac.uk/mod/resource/*' })).some((t) => t.url === u && t.status === 'complete'), RES), 8000);
  await sleep(10500); // past the worker's 10 s "just verified" reuse, so the check really navigates the helper tab
  const s1b = await send({ type: 'lc/moodle-session' });
  await sleep(800);
  const view = await dp.evaluate(async (u) => {
    const reg = (await chrome.storage.session.get('lc:workspace'))['lc:workspace'] ?? {};
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => x.url === u);
    return { tab: t && { id: t.id, windowId: t.windowId }, helper: reg.tabs?.moodle?.tabId, original: reg.tabs?.original?.tabId, helperUrl: tabs.find((x) => x.id === reg.tabs?.moodle?.tabId)?.url };
  }, RES);
  check('Open on Moodle shows the resource itself in the view window, not the background tab', opened?.ok === true && !!view.tab && view.tab.id === view.original && view.tab.id !== view.helper, JSON.stringify({ opened, view }));
  check('a background session check leaves the opened resource alone', s1b?.state === 'signed-in' && !!view.tab, JSON.stringify({ s1b: s1b?.state, helperUrl: view.helperUrl }));

  // The dashboard closes halfway through a Moodle sync: the next one must start it again, not say "Syncing" for ever.
  const APP = `chrome-extension://${extId}/app/index.html`;
  const moodleState = () => dp.evaluate(() => chrome.storage.local.get('lc:syncStatus').then((g) => g['lc:syncStatus']?.moodle?.state));
  const closeApps = async () => { for (const p of ctx.pages()) if (p.url().startsWith(APP)) await p.close(); };
  await closeApps();
  await dp.evaluate(() => chrome.storage.local.remove(['lc:syncStatus', 'lc:libraryMeta']));
  // Today's once-a-day check is already done (it would start a sync by itself and hide the problem).
  await dp.evaluate(() => localStorage.setItem('lc:discovery', JSON.stringify({ lastCheckedAt: new Date().toISOString() })));
  srv.hold = true;
  await (await ctx.newPage()).goto(APP);
  const began = await waitFor(async () => (await moodleState()) === 'syncing' && srv.held > 0, 20000);
  await closeApps();
  srv.hold = false;
  for (const go of srv.waiting.splice(0)) go();
  await sleep(1500);
  const left = await moodleState();
  const before = srv.hits.length;
  await (await ctx.newPage()).goto(APP);
  const ended = await waitFor(async () => { const s = await moodleState(); return s && s !== 'syncing' ? s : null; }, 30000);
  const asked = srv.hits.slice(before).filter((h) => h.startsWith('moodle.')).length;
  check('a Moodle sync cut off by closing the dashboard starts again when it is reopened', !!began && left === 'syncing' && !!ended && asked > 0, JSON.stringify({ began: !!began, left, ended, asked }));
  await closeApps();

  // A cookie that cannot be renewed: the helper tab stays on the sign-on page (>8 s) -> signed-out.
  await dp.evaluate(() => chrome.cookies?.remove?.({ url: 'https://moodle.warwick.ac.uk/', name: 'MoodleSession' }));
  await ctx.clearCookies();
  srv.renews = false;
  await sleep(10500); // past the worker's 10 s "just verified" reuse window
  const t0 = Date.now();
  const s2 = await send({ type: 'lc/moodle-session' });
  check('a lasting sign-in page is reported signed-out (after the grace period)', s2?.state === 'signed-out' && Date.now() - t0 > 7000, JSON.stringify({ s2, ms: Date.now() - t0 }));
} catch (e) {
  failed = true;
  console.log('FAIL  script error: ' + (e?.stack || e));
}
await ctx.close().catch(() => {});
server.close();
rmSync(userDir, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad || failed ? 1 : 0);
