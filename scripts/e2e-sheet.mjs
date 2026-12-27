// E2E for the problem-sheet workspace, against the built extension with the made-up demo data and PDFs.
// Usage: node scripts/e2e-sheet.mjs   (EXT_DIR=<built extension> to test another build; SHOT_DIR=<dir> for screenshots)
// Synthetic data and a simulated Echo360 page only: this never talks to real Echo360, Moodle or Warwick.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.EXT_DIR ? process.env.EXT_DIR : join(root, 'extension', 'dist');
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const fx = join(root, 'extension', 'test', 'e2e-fixtures');
const HOST = 'https://echo360.org.uk';
const LESSON = 'G_abc_2026-10-06T10:00:00.000_2026-10-06T11:00:00.000';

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
async function waitFor(fn, ms = 8000, step = 150) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch {} await sleep(step); }
  return last;
}

if (!existsSync(join(dist, 'app', 'index.html'))) { console.error(`${dist}/app missing: build the extension (with the web app) first`); process.exit(2); }

// The demo data is TypeScript in core; bundle it with the extension's own esbuild.
const esbuild = createRequire(join(root, 'extension', 'package.json'))('esbuild');
const bundle = esbuild.buildSync({ entryPoints: [join(root, 'core', 'src', 'demo.ts')], bundle: true, format: 'esm', write: false });
const { demoState, DEMO_RESOURCES, DEMO_SHEET_ID } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);

const pdfs = DEMO_RESOURCES.map((r) => {
  const bytes = readFileSync(join(root, 'demo', 'fixtures', r.file));
  return { ...r, bytes, hash: createHash('sha256').update(bytes).digest('hex') };
});
const nowISO = new Date().toISOString();
const library = {
  syncedAt: nowISO,
  resources: Object.fromEntries(pdfs.map((p, i) => [p.id, {
    id: p.id, courseId: 1, moduleId: p.moduleId, title: p.title, kind: p.kind, modType: 'resource',
    url: 'https://moodle.warwick.ac.uk/', fileName: p.file, mimeType: 'application/pdf', week: p.week, position: i,
    firstSeenAt: nowISO, lastSeenAt: nowISO,
    cached: { hash: p.hash, size: p.bytes.length, mimeType: 'application/pdf', cachedAt: nowISO, checkedAt: nowISO },
  }])),
};
// Lecture 14 is the one sheet 5 follows; give it the simulated recording so the player offers that sheet.
const state = demoState(undefined, {
  lessonId: (l) => (l.id === 'demo-m1-l14' ? LESSON : undefined),
  lectureUrl: (l) => (l.id === 'demo-m1-l14' ? `${HOST}/lesson/${LESSON}/classroom` : undefined),
});
Object.assign(state.sheets.find((s) => s.id === DEMO_SHEET_ID), { resourceId: pdfs[0].id, resourceLink: 'manual' });
state.prefs = {
  desktop: { prepareSitesOnLaunch: false, studyFullscreen: false, autoReturn: false, autoReturnSec: 10, openOnBrowserStart: false },
  library: { autoCacheModules: [], maxCacheMB: 500, hideSolutions: true, autoCacheAll: false },
};

const video = readFileSync(join(fx, 'lecture.webm'));
const userDir = mkdtempSync(join(tmpdir(), 'lc-e2e-sheet-'));
let ctx;
try {
  ctx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    viewport: { width: 1440, height: 900 },
    ...(existsSync(CHROME) ? { executablePath: CHROME } : { channel: 'chromium' }),
    args: [
      `--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--autoplay-policy=no-user-gesture-required',
      // Hermetic: nothing may reach the real sites.
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost',
    ],
    ignoreDefaultArgs: ['--headless'],
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('lc:welcomeSeen', '1'); } catch {} });
} catch (e) {
  console.error('could not launch chromium:', e.message);
  process.exit(2);
}

let failed = false;
const errors = [];
ctx.on('weberror', (e) => errors.push(e.error().message));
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
    if (url.pathname.startsWith('/lesson/')) return route.fulfill({ status: 200, contentType: 'text/html', body: readFileSync(join(fx, 'lesson.html'), 'utf8') });
    return route.fulfill({ status: 404, body: 'not found' });
  });

  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null);
  check('extension service worker starts', !!sw);
  if (!sw) throw new Error('extension did not load');
  const appUrl = `chrome-extension://${new URL(sw.url()).host}/app/index.html`;
  const setStore = (items) => sw.evaluate((x) => chrome.storage.local.set(x), items);
  // A new install opens the app, which saves an empty start state. Let that finish first, or it can land on
  // top of the data seeded here.
  const first = await waitFor(async () => ctx.pages().find((p) => p.url().startsWith(appUrl)), 20000);
  await waitFor(() => sw.evaluate(async () => !!(await chrome.storage.local.get('lc:state'))['lc:state']), 20000);
  await first?.close();
  // Stamped now: the app keeps whichever copy is newer.
  await setStore({ 'lc:state': { ...state, updatedAt: new Date().toISOString() }, 'lc:library': library });

  let app = await ctx.newPage();
  await app.goto(appUrl);
  // The three PDFs into the library's offline store, as if they had been downloaded.
  const putPdf = (hash, b64) => app.evaluate(async ([hash, b64]) => {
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
  }, [hash, b64]);
  for (const p of pdfs) await putPdf(p.hash, p.bytes.toString('base64'));
  await app.reload();

  const go = (hash) => app.evaluate((h) => { location.hash = h; }, hash);
  const sheet = async () => (await sw.evaluate(() => chrome.storage.local.get('lc:state')))['lc:state'].sheets.find((s) => s.id === 'demo-m1-s5');
  const question = async (label) => (await sheet()).questions?.find((q) => q.label === label);
  const running = () => app.evaluate(() => Object.values(JSON.parse(localStorage.getItem('lc:laps') || '{}').sheets ?? {}).some((r) => r.since));
  const timer = () => app.getByRole('region', { name: 'Question timer' });
  const current = async () => (await timer().locator('.sp-q').innerText()).replace(/^Question\s+/, '');
  const onQuestion = async (label) => !!(await waitFor(async () => (await current()) === label));
  const shot = async (name) => { if (shots) await app.screenshot({ path: join(shots, `${name}.png`) }); };
  const press = (title) => app.locator(`button[title="${title}"]`).first().click();

  // ---- detection and the first lap (opened from the Library screen)
  // Reloaded on the Library first: it once took the sheet's address for a missing library item and went back.
  await go('#/library');
  await app.reload();
  await app.getByRole('heading', { name: 'Library' }).first().waitFor();
  await go('#/sheet/demo-m1-s5');
  await waitFor(async () => (await sheet()).questions?.length === 9, 20000);
  check('a sheet opened from the Library stays open', new URL(app.url()).hash === '#/sheet/demo-m1-s5', new URL(app.url()).hash);
  const labels = ((await sheet()).questions ?? []).map((q) => q.label);
  const tops = new Set(labels.map((l) => l.replace(/\(.*/, '')));
  check('opening the sheet detects 6 questions with 5 subparts', tops.size === 6 && labels.filter((l) => l.includes('(')).length === 5, labels.join(' '));
  check('Question 1 starts timing by itself', (await onQuestion('1')) && !!(await waitFor(running)));
  await app.getByRole('button', { name: 'Page number' }).or(app.getByRole('textbox', { name: 'Page number' })).first().waitFor();

  // ---- the three presses, subparts in order, undo
  await sleep(1300);
  await press('Solved (S)');
  check('Solved records a lap and starts 2(a)', (await onQuestion('2(a)')) && (await question('1')).laps?.[0]?.outcome === 'solved' && (await running()));
  await sleep(1300);
  await press('Attempted (A)');
  check('Attempted records a lap and starts 2(b)', (await onQuestion('2(b)')) && (await question('2(a)')).laps?.[0]?.outcome === 'attempted' && (await running()));
  await sleep(1300);
  await press('Skip (K)');
  check('Skip records a lap and starts 2(c)', (await onQuestion('2(c)')) && (await question('2(b)')).laps?.[0]?.outcome === 'skipped' && (await running()));
  await press('Undo the last press (U)');
  check('Undo goes back to 2(b) and removes its lap', (await onQuestion('2(b)')) && !(await question('2(b)')).laps?.length);
  await shot('sheet-1440');

  // ---- full size: one bar over the sheet, the question highlighted, red pen on the finished ones
  await app.getByRole('button', { name: 'Full screen PDF' }).click();
  const drawn = (kind) => app.locator(`[data-plain] .lc-pdf-marks [data-kind="${kind}"]`);
  await drawn('now').first().waitFor();
  const inBar = () => app.getByRole('navigation', { name: 'Questions' }).locator('[aria-current]').innerText();
  check('full size highlights 2(b), and 1 and 2(a) are marked in red pen', (await inBar()) === '2(b)' && (await drawn('now').count()) === 1 && (await drawn('stem').count()) === 1 && (await drawn('solved').count()) === 1 && (await drawn('attempted').count()) === 1);
  // The highlight has to sit on the question's own words.
  const words = await app.locator('[data-plain] .lc-pdf-text span', { hasText: /^\(b\)/ }).first().boundingBox();
  const lit = await drawn('now').first().boundingBox();
  check('the highlight is on the right line', !!words && lit.y <= words.y + 4 && lit.y + lit.height >= words.y + words.height - 4 && lit.height < words.height * 2.5, JSON.stringify([words, lit]));
  await shot('full-1440');
  await app.getByRole('button', { name: 'Tools' }).click();
  await app.getByRole('menuitem', { name: /Search in the sheet/ }).click();
  check('Search in the sheet opens ready to type', !!(await waitFor(() => app.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Search in PDF' || document.activeElement?.getAttribute('placeholder') === 'Search in PDF'))));
  await app.getByRole('button', { name: 'Close search' }).click();
  await app.keyboard.press('Escape');
  check('Esc goes back to the question list, on the same question', await onQuestion('2(b)'));

  // ---- reload, Back, time away
  await sleep(1200);
  await app.reload();
  check('a reload keeps the question and its time', (await onQuestion('2(b)')) && !!(await waitFor(async () => /Time on this question 0:(0[2-9]|[1-5]\d)/.test(await timer().locator('[aria-label^="Time on"]').getAttribute('aria-label')))));
  await app.getByRole('button', { name: 'Back to Library' }).click();
  await waitFor(async () => app.url().endsWith('#/library'));
  await sleep(400);
  const before = (await question('2(b)')).activeSec;
  await sleep(2200);
  check('Back returns to the launching screen and the timer stops while away', app.url().endsWith('#/library') && !(await running()) && (await question('2(b)')).activeSec === before, `${before}s`);

  // ---- from the lecture player's "Problem sheet" button, then Back
  await app.close();
  const lp = await ctx.newPage();
  await lp.goto(`${HOST}/lesson/${LESSON}/classroom`);
  await lp.waitForFunction(() => document.getElementById('v')?.readyState >= 1, null, { timeout: 15000 });
  const overlayClick = (text) => lp.evaluate((t) => {
    const b = [...(document.querySelector('[data-lc-overlay]')?.shadowRoot?.querySelectorAll('button') ?? [])].find((x) => x.textContent.replace(/ in \d+ s$/, '') === t && x.getClientRects().length);
    b?.click();
    return !!b;
  }, text);
  await waitFor(() => lp.evaluate(() => !!document.querySelector('[data-lc-overlay]')?.shadowRoot?.querySelector('.rest')?.getAttribute('aria-label')));
  await lp.evaluate(() => { const v = document.getElementById('v'); v.muted = true; v.currentTime = 89; return v.play(); });
  // The extension only reuses a window it opened itself, so open the app from the player first.
  await waitFor(() => overlayClick('Catch-up'), 10000);
  app = await waitFor(async () => ctx.pages().find((p) => p.url().startsWith(appUrl)), 10000);
  await app.setViewportSize({ width: 1440, height: 900 });
  await app.getByRole('navigation').first().waitFor();
  await go('#/notes');
  await app.getByRole('heading', { name: 'Notes' }).first().waitFor();
  await lp.bringToFront();
  const offered = await waitFor(() => overlayClick('Problem sheet'), 10000);
  const opened = await waitFor(async () => app.url().includes('#/sheet/demo-m1-s5'), 10000);
  check("the player's Problem sheet button opens this sheet", !!offered && !!opened, ctx.pages().map((p) => p.url().split('/').pop()).join(' | '));
  await lp.close();
  await app.bringToFront();
  await app.getByRole('button', { name: 'Back to Today' }).click();
  check('...and Back then goes to Today', !!(await waitFor(async () => app.url().endsWith('#/today'))), app.url());

  // ---- Revisit, hidden solutions, relevant notes
  await go('#/revisit');
  check('the attempted question reaches Revisit', !!(await waitFor(() => app.getByRole('main').getByText('2(a)', { exact: true }).isVisible())));
  const searchFor = async (words) => {
    await go('#/today');
    await go(`#/search?q=${encodeURIComponent(words)}`);
    const box = app.getByRole('main').locator('input').first();
    await box.waitFor();
    await box.fill(words);
    await sleep(2500);
    return app.getByRole('main').innerText();
  };
  await waitFor(async () => /Problem Sheet 5/.test(await searchFor('totally bounded')), 15000, 500);
  const hidden = await searchFor('preimage');
  check('hidden solutions are not in Search', !/as the preimage/i.test(hidden));

  await go('#/sheet/demo-m1-s5');
  await onQuestion('2(b)');
  await app.getByRole('button', { name: 'Open relevant notes' }).click();
  const picked = app.getByRole('dialog').getByRole('button', { name: /Compactness|Chapter/ }).first();
  await Promise.race([picked.waitFor(), app.waitForURL(/#\/library\//)]).catch(() => {});
  if (!/#\/library\//.test(app.url())) await picked.click();
  await app.waitForURL(/#\/library\//);
  // The PDF viewer's own Close button, not the picker's (which may still be on screen).
  const viewer = app.getByRole('dialog').filter({ has: app.getByRole('button', { name: 'Next page' }).or(app.getByRole('textbox', { name: 'Page number' })) });
  await viewer.first().waitFor();
  await viewer.first().getByRole('button', { name: 'Close' }).click();
  check('relevant notes open and close back to the same question', !!(await waitFor(async () => app.url().includes('#/sheet/demo-m1-s5'))) && (await onQuestion('2(b)')));

  // Work up to question 4, whose solution is on page 2.
  for (const next of ['2(c)', '3(a)', '3(b)', '4']) {
    await press('Solved (S)');
    await onQuestion(next);
  }
  check('solutions stay hidden until revealed', (await app.getByRole('tab', { name: 'Solutions' }).count()) === 0 && (await app.getByText('may show answers to other questions').count()) > 0);
  await app.getByRole('button', { name: /^(Show solutions anyway|Reveal solutions)$/ }).first().click();
  const pageBox = app.getByRole('textbox', { name: 'Page number' });
  const loaded = async () => (await app.getByLabel('Page count').allInnerTexts()).some((t) => /\/\s*2/.test(t));
  check('revealing opens the solutions at Question 4 (page 2)', !!(await waitFor(async () => (await loaded()) && (await pageBox.inputValue()) === '2', 15000)));
  await shot('solutions-1440');
  await press('Solved (S)');
  await onQuestion('5');
  const goBtn = app.getByRole('button', { name: 'Go to Question 5' });
  check('moving on offers "Go to Question 5" rather than jumping', !!(await waitFor(() => goBtn.isVisible())) && (await pageBox.inputValue()) === '2');
  const shown = await searchFor('preimage');
  check('revealed solutions can be searched', /as the preimage/i.test(shown));

  // ---- how a solved one went, two questions made one, notes for one question
  await go('#/sheet/demo-m1-s5');
  await onQuestion('5');
  await sleep(1100);
  await press('Solved (S)');
  await onQuestion('6');
  const said = (name) => app.getByRole('group', { name: 'How question 5 went' }).getByRole('button', { name });
  await said('With a hint').click();
  const hinted = await waitFor(async () => (await question('5')).help === 'hint' && (await question('5')).status === 'solved-with-help');
  await said('Still stuck').click();
  const stuck = await waitFor(async () => (await question('5')).status === 'stuck' && !(await question('5')).help);
  await shot('how-it-went-1440');
  await said('Still stuck').click();
  check('Solved can be changed to with a hint, still stuck, and back', !!hinted && !!stuck && !!(await waitFor(async () => (await question('5')).status === 'solved')));

  const details = app.getByRole('button', { name: /^Notes and details for/ });
  if ((await details.getAttribute('aria-expanded')) !== 'true') await details.click();
  const listed = JSON.stringify((await sheet()).questions.map((q) => [q.label, q.status]));
  const spent = (await question('5')).activeSec;
  await app.getByRole('button', { name: 'Merge with 5' }).click();
  const joined = await waitFor(async () => !(await question('6')) && (await question('5')));
  await shot('merged-1440');
  const kept = !!joined && joined.activeSec >= spent && (await onQuestion('5'));
  await app.getByRole('button', { name: 'Undo', exact: true }).last().click();
  check('two questions can be made one, and Undo gives both back', kept && !!(await waitFor(async () => JSON.stringify((await sheet()).questions.map((q) => [q.label, q.status])) === listed)) && (await onQuestion('6')), JSON.stringify((await sheet()).questions.map((q) => [q.label, q.status])));

  await app.getByRole('button', { name: 'Link notes to 6' }).click();
  const chooser = app.getByRole('dialog');
  await chooser.waitFor();
  await shot('question-notes-1440');
  await chooser.getByRole('button', { name: /Compactness|Chapter/ }).first().click();
  const own = await waitFor(async () => (await question('6')).notesLink);
  check('notes can be linked to one question', !!own && !(await question('5')).notesLink);
  if (!app.url().includes('#/sheet/')) await go('#/sheet/demo-m1-s5');

  // ---- a replaced PDF keeps the worked questions
  const worked = (await sheet()).questions.filter((q) => q.laps?.length).map((q) => [q.label, q.status, q.activeSec]);
  const next = Buffer.concat([pdfs[0].bytes, Buffer.from('\n% replaced on Moodle\n')]);
  const hash = createHash('sha256').update(next).digest('hex');
  await putPdf(hash, next.toString('base64'));
  const lib = (await sw.evaluate(() => chrome.storage.local.get('lc:library')))['lc:library'];
  lib.resources[pdfs[0].id].cached = { ...lib.resources[pdfs[0].id].cached, hash, size: next.length };
  await setStore({ 'lc:library': lib });
  await go('#/sheet/demo-m1-s5');
  const update = app.getByRole('button', { name: 'Update the question list' });
  check('a replaced sheet PDF is announced', !!(await waitFor(() => update.isVisible())));
  await shot('replaced-1440');
  await update.click();
  await waitFor(async () => (await sheet()).questionsDetectedFrom?.hash === hash, 15000);
  const after = (await sheet()).questions.filter((q) => q.laps?.length).map((q) => [q.label, q.status, q.activeSec]);
  check('updating keeps every worked question and its time', worked.length >= 6 && JSON.stringify(after.slice(0, worked.length)) === JSON.stringify(worked) && (await sheet()).questions.length === 9, `${worked.length} worked`);
  check('...and the notice goes', !!(await waitFor(async () => !(await update.isVisible()))));

  // ---- a study session running and the ChatGPT panel open: the session bar must not sit on the panel
  await ctx.route(/^https:\/\/chatgpt\.com\//, (route) => route.abort()); // never opened; belt and braces
  await go('#/today');
  await app.getByRole('button', { name: /^(Start studying|Resume at )/ }).click();
  await app.bringToFront();
  await go('#/sheet/demo-m1-s5');
  await app.getByRole('button', { name: 'Ask ChatGPT' }).click();
  const panel = app.getByRole('complementary', { name: 'ChatGPT' });
  const send = panel.getByRole('button', { name: /Copy & open ChatGPT/ });
  const bar = app.getByRole('region', { name: 'Study session' });
  for (const [width, height] of [[1440, 900], [1440, 810], [1024, 768], [960, 1000], [390, 844]]) {
    await app.setViewportSize({ width, height });
    await sleep(500);
    // A trial click checks that nothing covers the button, without pressing it.
    const reachable = await send.click({ trial: true, timeout: 3000 }).then(() => true, () => false);
    const a = await panel.boundingBox();
    const b = (await bar.count()) ? await bar.boundingBox() : null;
    const clear = !b || b.x + b.width <= a.x + 1;
    check(`ChatGPT panel at ${width}x${height}: its button can be clicked and the session bar stops short of it`, reachable && clear && (width < 800 || !!b), b ? `bar ends ${Math.round(b.x + b.width)}, panel starts ${Math.round(a.x)}` : 'bar hidden');
    await shot(`panel-${width}x${height}`);
  }

  check('no page errors', errors.length === 0, errors.join('; '));
} catch (e) {
  failed = true;
  console.error('ERROR', e.stack ?? e.message);
} finally {
  await ctx.close().catch(() => {});
  rmSync(userDir, { recursive: true, force: true });
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(failed || passed !== results.length ? 1 : 0);
