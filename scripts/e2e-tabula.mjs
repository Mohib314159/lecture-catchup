// E2E: the timetable read from Tabula, against a made-up Tabula that answers the way Warwick's documentation says, and
// only to a browser that signed in on its own page. Nothing here reaches the real one.
// Usage: npm run build && node scripts/e2e-tabula.mjs      (SHOT_DIR=... keeps pictures of the settings)
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TZ = 'Europe/London';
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
async function until(fn, ms) { const end = Date.now() + ms; let v; while (Date.now() < end) { try { v = await fn(); if (v) return v; } catch {} await sleep(100); } return v; }

const work = mkdtempSync(join(tmpdir(), 'lc-tabula-'));
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const event = (n, from, to, code, eventType, place) => ({
  uid: `${n}${from}`, name: `${code}${eventType[0]}`, title: '', description: '', eventType, context: code, parent: { shortName: code }, comments: 'PRIVATE COMMENT',
  staffUniversityIds: ['0000001'], staff: [{ firstName: 'Secret', lastName: 'Lecturer', email: 'secret@example.invalid', userType: 'Staff' }],
  location: { name: place, locationId: '1' }, start: `${day(n)}T${from}:00`, end: `${day(n)}T${to}:00`,
});
const tabula = { mode: 'ok', hits: [], events: [event(0, '10:00', '11:00', 'PS111', 'Lecture', 'MS.01'), event(0, '13:00', '14:00', 'PS111', 'Seminar', 'H0.52'), event(1, '09:00', '10:00', 'PS111', 'Lecture', 'MS.02')] };

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=tabula.warwick.ac.uk', '-addext', 'subjectAltName=DNS:tabula.warwick.ac.uk', '-keyout', join(work, 'k.pem'), '-out', join(work, 'c.pem')], { stdio: 'ignore' });
const server = https.createServer({ key: readFileSync(join(work, 'k.pem')), cert: readFileSync(join(work, 'c.pem')) }, (req, res) => {
  const u = new URL(req.url, 'https://tabula.warwick.ac.uk');
  if (u.pathname.startsWith('/profiles/')) {
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'made-up-session=1; Path=/; Secure; HttpOnly; SameSite=Lax' });
    return res.end('<!doctype html><title>Timetable</title><h1>Made-up Tabula</h1>');
  }
  if (!u.pathname.startsWith('/api/')) return res.writeHead(404).end();
  tabula.hits.push(`${req.method} ${u.pathname}${u.search}`);
  if (tabula.mode === 'no') return res.writeHead(401, { 'content-type': 'application/json' }).end('{"success":false,"status":"unauthorized","errors":[]}');
  if (tabula.mode === 'down') return res.writeHead(503).end('Temporarily unavailable.');
  if (!/made-up-session=1/.test(req.headers.cookie ?? '')) return res.writeHead(302, { location: 'https://websignon.warwick.ac.uk/origin/hs' }).end();
  res.writeHead(200, { 'content-type': 'application/json;charset=UTF-8' });
  res.end(JSON.stringify({ success: true, status: 'ok', events: tabula.events }));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const STATE = {
  version: 3,
  modules: [{ id: 'm1', name: 'Social Psychology', code: 'PS111', color: '#8B9CF7', priority: 2, playbackSpeed: 1.5, overhead: 0.2 }],
  lectures: [1, 2, 3].map((n) => ({ id: `l${n}`, moduleId: 'm1', index: n, title: `Lecture ${n}`, durationMin: 50, watchedFraction: 0, done: false, source: 'manual', url: `https://echo360.org.uk/lesson/G_x${n}/classroom`, ...(n === 3 ? { recordedAt: `${day(0)}T10:02:00` } : {}) })),
  sheets: [], sessions: [],
  availability: { weekly: [240, 240, 240, 240, 240, 240, 240], overrides: {} },
  settings: { startDate: day(0), targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
};

async function open(name, allowed) {
  const dir = join(work, name);
  cpSync(dist, dir, { recursive: true });
  if (allowed) {
    // The browser's own question cannot be answered from a test, so this copy already has the site.
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    m.host_permissions.push(...m.optional_host_permissions);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m));
  }
  const ctx = await chromium.launchPersistentContext(join(work, `${name}-profile`), {
    headless: true, viewport: { width: 1366, height: 768 }, ignoreDefaultArgs: ['--headless'], ignoreHTTPSErrors: true,
    ...(existsSync(CHROME) ? { executablePath: CHROME } : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, '--headless=new', '--no-proxy-server', '--ignore-certificate-errors',
      `--host-resolver-rules=MAP tabula.warwick.ac.uk 127.0.0.1:${server.address().port} , MAP * ~NOTFOUND , EXCLUDE localhost`],
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('lc:welcomeSeen', '1'); } catch {} });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 15000 }));
  const base = `chrome-extension://${new URL(sw.url()).host}`;
  const page = await ctx.newPage();
  await page.goto(`${base}/popup/popup.html`);
  await page.evaluate(async (s) => { localStorage.setItem('lc:state', JSON.stringify(s)); await chrome.storage.local.set({ 'lc:state': s }); }, STATE);
  await page.goto(`${base}/app/index.html#/settings`);
  await until(() => page.getByText('Your Warwick timetable').count(), 10_000);
  return { ctx, page, base };
}
const stored = (page) => page.evaluate(async () => (await chrome.storage.local.get('lc:state'))['lc:state']);
const main = (page) => page.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));

try {
  {
    const { ctx, page } = await open('asks', false);
    const before = await page.evaluate(() => chrome.permissions.contains({ origins: ['https://tabula.warwick.ac.uk/*'] }));
    check('Tabula is not allowed until it is connected', before === false);
    await page.getByRole('button', { name: 'Connect Tabula' }).click();
    await sleep(700);
    check('nothing is asked of Tabula before the browser question is answered', tabula.hits.length === 0, tabula.hits.join(' '));
    await ctx.close();
  }

  const { ctx, page, base } = await open('reads', true);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: 'Connect Tabula' }).click();
  await until(async () => /wants you signed in/.test(await main(page)), 5000);
  check('signed out: it says so and opens nothing by itself', /Tabula wants you signed in/.test(await main(page)) && !ctx.pages().some((p) => /tabula|websignon/.test(p.url())), await main(page));

  const [tab] = await Promise.all([ctx.waitForEvent('page', { timeout: 8000 }), page.getByRole('button', { name: 'Sign in to Tabula' }).click()]);
  await until(async () => /Made-up Tabula/.test(await tab.evaluate(() => document.body.innerText)), 5000);
  check('Sign in to Tabula opens the timetable page', tab.url() === 'https://tabula.warwick.ac.uk/profiles/timetable', tab.url());
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const read = await until(async () => /3 classes, read from Tabula/.test(await main(page)), 6000);
  check('back in Catch-up it reads the timetable by itself', !!read, (await main(page)).slice(0, 400));
  check('and says when the next class is', /Next: (today|\w{3} \d+ \w{3}) at \d\d:\d\d, PS111 (lecture|seminar)\./.test(await main(page)));
  check('it asked for your own timetable only', tabula.hits.length > 0 && tabula.hits.every((h) => /^GET \/api\/v1\/member\/me\/timetable\/events\?academicYear=\d\d%2F\d\d&start=\d\d-\w{3}-\d{4}&end=\d\d-\w{3}-\d{4}$/.test(h)), tabula.hits.join(' '));
  const kept = await until(async () => { const s = await stored(page); return s.calendars?.length ? s : undefined; }, 5000);
  const text = JSON.stringify(kept ?? {});
  check('no names, addresses, comments or cookies are kept', kept?.calendars?.[0]?.classes?.length === 3 && !/Secret|example\.invalid|PRIVATE|0000001|made-up-session/.test(text));
  check('the classes come off the study time', kept?.availability?.busy?.[day(0)] === 120 && kept?.availability?.busy?.[day(1)] === 60, JSON.stringify(kept?.availability?.busy));

  if (process.env.SHOT_DIR) {
    for (const look of ['band', 'pad', 'pad-dark', 'proof', 'proof-dark', 'classic']) {
      const p = await ctx.newPage();
      await p.goto(`${base}/app/index.html#/settings`);
      await until(() => p.getByText('Your Warwick timetable').count(), 8000);
      await p.evaluate((l) => {
        const [name, shade] = l.split('-');
        Object.assign(document.documentElement.dataset, { look: name, palette: name === 'pad' || name === 'proof' ? (shade ? 'night' : 'paper') : 'night' });
      }, look);
      await p.getByText('Your Warwick timetable').scrollIntoViewIfNeeded();
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({ path: join(process.env.SHOT_DIR, `${look}.png`) });
      await p.close();
    }
  }

  await page.goto(`${base}/app/index.html#/today`);
  const card = page.locator('section[aria-label="Today\'s classes"]').first();
  await card.waitFor({ timeout: 8000 });
  await card.getByRole('switch', { name: 'Working from home' }).check();
  const lecture = (await card.innerText()).replace(/\s+/g, ' ');
  check("Today shows today's classes with the recording of the lecture", /10:00–11:00 Social Psychology Lecture Watch recording/.test(lecture) && /13:00–14:00 Social Psychology Seminar · H0\.52/.test(lecture), lecture);
  const home = await until(async () => { const s = await stored(page); return s.availability.busy?.[day(0)] === 60 ? s : undefined; }, 4000);
  check('working from home, the lecture no longer takes study time and the seminar does', !!home, JSON.stringify((await stored(page)).availability.busy));

  await page.goto(`${base}/app/index.html#/settings`);
  await until(() => page.getByRole('button', { name: 'Read again' }).count(), 8000);
  for (const [mode, says] of [['down', /isn't answering/], ['no', /wants you signed in/]]) {
    tabula.mode = mode;
    await page.getByRole('button', { name: /^(Read|Try) again$/ }).click();
    await until(async () => says.test(await main(page)), 5000);
    check(`Tabula ${mode === 'down' ? 'is down' : 'refuses'}: it says so and the classes stay`, says.test(await main(page)) && /3 classes/.test(await main(page)));
  }
  tabula.mode = 'ok';
  const asked = tabula.hits.length;
  await page.reload();
  await until(() => page.getByRole('button', { name: 'Read again' }).count(), 8000);
  await sleep(500);
  check('it does not ask again the same day by itself', tabula.hits.length === asked);
  await page.evaluate(() => localStorage.setItem('lc:tabulaTried', '2000-01-01'));
  tabula.events = tabula.events.slice(0, 2);
  await page.reload();
  check('a day later it looks for changes by itself', !!(await until(async () => /2 classes, read from Tabula/.test(await main(page)), 6000)) && tabula.hits.length === asked + 1, `${tabula.hits.length - asked} asked`);

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await until(async () => /Connect Tabula/.test(await main(page)), 4000);
  const gone = await until(async () => { const s = await stored(page); return !s.calendars?.length && !Object.keys(s.availability.busy ?? {}).length ? s : undefined; }, 4000);
  check('Disconnect takes its classes away and nothing else', !!gone && gone.lectures.length === 3);
  check('no page errors', errors.length === 0, errors.join(' / '));
  await ctx.close();
} finally {
  server.close();
  rmSync(work, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} checks failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
