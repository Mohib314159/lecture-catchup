// What happens when the same PDF is opened many times? Drives the real built extension app in Chromium:
// its Moodle sync, its download and SHA-256 store code, its Library viewer and "Check for updates".
// "Moodle" is a stub HTTPS server on 127.0.0.1 with made-up PDFs that counts every request and byte.
// moodle.warwick.ac.uk is mapped to that stub inside Chromium and every other host name is made
// unresolvable, so nothing leaves this machine. The by-hand figures are MODELLED, not measured.
// Usage: node benchmarks/library.mjs     (EXT_DIR=<folder> to use an existing build; needs openssl)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { environment, rng, round, saveSection, stats } from './lib/common.mjs';
import { buildExtension, buildWeb, chromium } from './lib/browser.mjs';

const SEED = 20261223;
const COURSE = 4101;
const SHEET = 101; // the sheet that is opened 10 times and later replaced
const TWIN = 102; // the same bytes behind a different link
const MANY = Array.from({ length: 30 }, (_, i) => 201 + i); // distinct files, for timing
const PDF_BYTES = 200_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash('sha256').update(b).digest('hex');

async function waitFor(what, fn, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await Promise.resolve().then(fn).catch(() => null);
    if (got) return got;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A small valid one-page PDF of about `size` bytes; the label and seed make its bytes unique. */
function makePdf(label, seed, size = PDF_BYTES) {
  const r = rng(seed);
  const pad = Array.from({ length: Math.ceil(size / 80) }, () => `% ${Array.from({ length: 77 }, () => r.int(0, 9)).join('')}`).join('\n');
  const text = `BT /F1 18 Tf 72 760 Td (${label}) Tj ET\n${pad}\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/* ---------------- the stub Moodle ---------------- */

function stubMoodle() {
  const files = new Map();
  const put = (cmid, bytes, rev = 1) => files.set(cmid, { bytes, rev });
  const first = makePdf('Sheet 1', SEED);
  put(SHEET, first);
  put(TWIN, first);
  MANY.forEach((cmid, i) => put(cmid, makePdf(`Sheet ${i + 3}`, SEED + i + 1)));
  const state = { files, put, hits: [], validators: true, lastHit: 0 };

  const activity = (cmid) =>
    `<li class="activity modtype_resource" data-for="cmitem" data-id="${cmid}"><div class="activityname"><a class="aalink" href="https://moodle.warwick.ac.uk/mod/resource/view.php?id=${cmid}"><span class="instancename">Example Sheet ${cmid}<span class="accesshide"> File</span></span></a></div></li>`;
  const coursePage = () =>
    `<!DOCTYPE html><html><head><script>M.cfg = {"sesskey":"Fx81kQ2pLm"};</script></head><body id="page-course-view-topics" class="format-topics path-course course-${COURSE}"><div role="main"><ul class="topics"><li id="section-1" class="section course-section main" data-for="section" data-number="1"><h3 class="sectionname">Week 1</h3><ul data-for="cmlist">${[...files.keys()].map(activity).join('')}</ul></li></ul></div></body></html>`;
  const dashboard = '<!DOCTYPE html><html><head><title>Dashboard</title><script>M.cfg = {"wwwroot":"https:\\/\\/moodle.warwick.ac.uk","sesskey":"Fx81kQ2pLm"};</script></head><body id="page-my-index"><a href="https://moodle.warwick.ac.uk/login/logout.php?sesskey=Fx81kQ2pLm">Log out</a></body></html>';

  state.handle = (req, res) => {
    const u = new URL(req.url, 'https://moodle.warwick.ac.uk');
    const hit = { kind: 'page', path: u.pathname, status: 200, bytes: 0, conditional: !!(req.headers['if-none-match'] || req.headers['if-modified-since']) };
    state.hits.push(hit);
    state.lastHit = Date.now();
    const send = (status, body, headers = {}) => {
      hit.status = status;
      hit.bytes = body.length;
      res.writeHead(status, { 'content-length': Buffer.byteLength(body), ...headers });
      res.end(body);
    };
    const htmlType = { 'content-type': 'text/html; charset=utf-8' };
    if (u.pathname === '/lib/ajax/service.php') {
      const courses = { courses: [{ id: COURSE, fullname: 'MA270 Analysis 3 (2026/27)', shortname: 'MA270-26' }], nextoffset: 1 };
      return send(200, JSON.stringify([{ error: false, data: /timeline/.test(u.search) ? courses : { events: [] } }]), { 'content-type': 'application/json' });
    }
    if (u.pathname === '/course/view.php') return send(200, coursePage(), htmlType);
    if (u.pathname === '/mod/resource/view.php') {
      hit.kind = 'file-link';
      const cmid = Number(u.searchParams.get('id'));
      const f = files.get(cmid);
      if (!f || !u.searchParams.has('redirect')) return send(404, '');
      return send(303, '', { location: `/pluginfile.php/${cmid}/mod_resource/content/${f.rev}/sheet-${cmid}.pdf` });
    }
    const m = /^\/pluginfile\.php\/(\d+)\//.exec(u.pathname);
    if (m) {
      hit.kind = 'file';
      const f = files.get(Number(m[1]));
      const etag = `"${sha(f.bytes).slice(0, 16)}"`;
      const validators = state.validators ? { etag, 'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT' } : {};
      if (state.validators && req.headers['if-none-match'] === etag) return send(304, '', validators);
      return send(200, f.bytes, { 'content-type': 'application/pdf', ...validators });
    }
    return send(200, dashboard, htmlType);
  };
  return state;
}

const moodle = stubMoodle();
const tlsDir = mkdtempSync(join(tmpdir(), 'catchup-tls-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=moodle.warwick.ac.uk', '-addext', 'subjectAltName=DNS:moodle.warwick.ac.uk', '-keyout', join(tlsDir, 'k.pem'), '-out', join(tlsDir, 'c.pem')], { stdio: 'ignore' });
const server = https.createServer({ key: readFileSync(join(tlsDir, 'k.pem')), cert: readFileSync(join(tlsDir, 'c.pem')) }, moodle.handle);
rmSync(tlsDir, { recursive: true, force: true });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

/** What reached the stub since `from`. */
function traffic(from) {
  const hits = moodle.hits.slice(from);
  const of = (kind) => hits.filter((h) => h.kind === kind);
  return {
    requests: hits.length,
    pageRequests: of('page').length,
    fileLinkRedirects: of('file-link').length,
    fileRequests: of('file').length,
    notModified: of('file').filter((h) => h.status === 304).length,
    fileBytes: of('file').reduce((n, h) => n + (h.status === 200 ? h.bytes : 0), 0),
  };
}
const quiet = (ms = 2000) => waitFor('the stub to go quiet', () => Date.now() - moodle.lastHit > ms, 60_000);

/* ---------------- the app ---------------- */

const dist = buildExtension(process.env.EXT_DIR ? '' : buildWeb());

function seedState(autoDownload) {
  const today = new Intl.DateTimeFormat('en-CA').format(new Date());
  return {
    version: 3,
    modules: [{ id: 'a', code: 'MA270', name: 'Analysis 3', color: '#7C8CF8', priority: 2, playbackSpeed: 1.5, overhead: 0.35, moodleCourseId: COURSE }],
    lectures: [],
    sheets: [],
    availability: { weekly: Array(7).fill(240), overrides: {} },
    settings: { startDate: today, targetWeeks: 1, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 6 },
    sessions: [],
    prefs: {
      desktop: { prepareSitesOnLaunch: false, studyFullscreen: false, autoReturn: false, openOnBrowserStart: false },
      // autoCacheAll true is the app's default; false means "download only when opened".
      library: { autoCacheModules: [], autoCacheAll: autoDownload, maxCacheMB: 500, hideSolutions: true },
    },
    isSample: false,
    updatedAt: new Date().toISOString(),
  };
}

/** A fresh browser profile with the extension, seeded and showing the Library. */
async function launch(autoDownload) {
  const profile = mkdtempSync(join(tmpdir(), 'catchup-library-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: 'chromium',
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new', '--no-proxy-server', `--host-resolver-rules=MAP moodle.warwick.ac.uk 127.0.0.1:${port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, '--ignore-certificate-errors'],
    ignoreHTTPSErrors: true,
    ignoreDefaultArgs: ['--headless'],
  });
  const close = async () => {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  };
  try {
    await context.addInitScript(() => {
      try {
        localStorage.setItem('lc:welcomeSeen', '1');
      } catch {}
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const appUrl = `chrome-extension://${new URL(worker.url()).host}/app/index.html`;
    // A new install opens the app, which saves an empty state. Let it finish and close it before seeding.
    const opened = await waitFor('the first app tab', () => context.pages().find((p) => p.url().startsWith(appUrl)), 20_000);
    await waitFor('the empty state', () => worker.evaluate(async () => !!(await chrome.storage.local.get('lc:state'))['lc:state']));
    await opened.close();
    await worker.evaluate(
      async (state) => {
        await chrome.storage.local.clear();
        // "just synced", so the only syncs counted are the ones this script asks for
        await chrome.storage.local.set({ 'lc:state': state, 'lc:libraryMeta': { lastAttemptAt: Date.now(), failures: {}, downloaderVersion: 3 } });
      },
      seedState(autoDownload),
    );
    const page = await context.newPage();
    await page.goto(`${appUrl}#/library`);
    const stored = () => worker.evaluate(async () => (await chrome.storage.local.get('lc:library'))['lc:library']);
    return { context, page, stored, close };
  } catch (e) {
    await close();
    throw e;
  }
}

const id = (cmid) => `moodle:${COURSE}:${cmid}`;

/** Press "Sync now" and wait until the app has finished. */
async function sync({ page, stored }) {
  const before = (await stored())?.syncedAt ?? '';
  await page.getByRole('button', { name: 'Sync now' }).first().click();
  await waitFor('the sync', async () => ((await stored())?.syncedAt ?? '') > before);
  await quiet();
}

async function checkForUpdates({ page }) {
  const from = moodle.hits.length;
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await waitFor('the check to start', () => moodle.hits.length > from);
  await quiet();
}

/**
 * Open one Library item and close it again. `ms` runs in the page from the address change until the
 * viewer holds the file ("Save copy" appears), including the "Download and open" press when needed.
 * The bytes are then taken from the app's own "Save copy" and hashed in the page.
 */
async function open({ page }, cmid) {
  const ms = await page.evaluate(
    (hash) =>
      new Promise((resolve, reject) => {
        const button = (text) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
        let pressed = false;
        const t0 = performance.now();
        const look = () => {
          if (button('Save copy')) {
            seen.disconnect();
            clearTimeout(timer);
            resolve(performance.now() - t0);
          } else if (!pressed && button('Download and open')) {
            pressed = true;
            button('Download and open').click();
          }
        };
        const seen = new MutationObserver(look);
        seen.observe(document.body, { childList: true, subtree: true });
        const timer = setTimeout(() => reject(new Error('the file did not open')), 20_000);
        location.hash = hash;
        look();
      }),
    `#/library/${encodeURIComponent(id(cmid))}`,
  );
  // Catch the blob "Save copy" hands to the browser and hash it, without writing a download to disk.
  const hash = await page.evaluate(async () => {
    const make = URL.createObjectURL;
    const click = HTMLAnchorElement.prototype.click;
    let blob;
    try {
      const got = new Promise((ok) => {
        URL.createObjectURL = (b) => {
          blob = b;
          return make.call(URL, b);
        };
        HTMLAnchorElement.prototype.click = ok;
      });
      [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Save copy').click();
      await got;
    } finally {
      URL.createObjectURL = make;
      HTMLAnchorElement.prototype.click = click;
    }
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  });
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await page.getByRole('button', { name: 'Save copy' }).waitFor({ state: 'detached' });
  return { ms, hash };
}

/** Files in the app's IndexedDB store. */
const storedFiles = ({ page }) =>
  page.evaluate(async () => {
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open('catchup-library');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const all = await new Promise((ok, fail) => {
      const req = db.transaction('files').objectStore('files').getAll();
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    db.close();
    return { files: all.length, bytes: all.reduce((n, f) => n + f.size, 0) };
  });

const serving = (cmid) => sha(moodle.files.get(cmid).bytes);
const ms = (list) => ({ n: list.length, ...stats(list) });
const result = {};

/* ---- A: download only when opened ---- */
let app = await launch(false);
try {
  let from = moodle.hits.length;
  await sync(app);
  result.firstSync = { ...traffic(from), filesListed: Object.keys((await app.stored()).resources).length, stored: await storedFiles(app) };

  from = moodle.hits.length;
  const ten = [];
  for (let i = 0; i < 10; i++) {
    if (i === 5) await app.page.reload(); // half the later opens are after restarting the app page
    ten.push(await open(app, SHEET));
  }
  result.sameSheetTenTimes = { ...traffic(from), stored: await storedFiles(app), correctOpens: ten.filter((o) => o.hash === serving(SHEET)).length, opens: 10 };

  from = moodle.hits.length;
  const twin = await open(app, TWIN);
  result.sameFileSecondLink = { ...traffic(from), stored: await storedFiles(app), correct: twin.hash === serving(TWIN) };

  from = moodle.hits.length;
  const firsts = [];
  const laters = [];
  let correct = 0;
  for (const cmid of MANY) firsts.push(await open(app, cmid));
  result.thirtyFirstOpens = traffic(from);
  from = moodle.hits.length;
  for (const cmid of MANY) laters.push(await open(app, cmid));
  result.thirtyLaterOpens = traffic(from);
  MANY.forEach((cmid, i) => (correct += [firsts[i], laters[i]].filter((o) => o.hash === serving(cmid)).length));
  result.timingMs = { firstOpen: ms(firsts.map((o) => o.ms)), laterOpen: ms(laters.map((o) => o.ms)), correctOpens: correct, opens: 2 * MANY.length };

  from = moodle.hits.length;
  await sync(app);
  result.resyncNothingChanged = { ...traffic(from), stored: await storedFiles(app) };

  from = moodle.hits.length;
  await checkForUpdates(app);
  result.checkNothingChanged = { ...traffic(from), stored: await storedFiles(app) };

  moodle.validators = false;
  from = moodle.hits.length;
  await checkForUpdates(app);
  result.checkNothingChangedNoValidators = { ...traffic(from), stored: await storedFiles(app) };
  moodle.validators = true;

  // The lecturer replaces the sheet: same link, same file name, new content.
  const old = serving(SHEET);
  moodle.put(SHEET, makePdf('Sheet 1 (corrected)', SEED + 999), 2);
  const which = (hash) => (hash === serving(SHEET) ? 'new' : hash === old ? 'old' : 'neither');
  from = moodle.hits.length;
  const beforeSync = await open(app, SHEET);
  result.replacedOpenBeforeAnySync = { ...traffic(from), version: which(beforeSync.hash) };
  from = moodle.hits.length;
  await sync(app);
  const afterSync = await open(app, SHEET);
  result.replacedOpenAfterSync = { ...traffic(from), version: which(afterSync.hash), flaggedStale: !!(await app.stored()).resources[id(SHEET)].cached.stale };
  from = moodle.hits.length;
  await checkForUpdates(app);
  const afterCheck = await open(app, SHEET);
  result.replacedOpenAfterCheck = { ...traffic(from), version: which(afterCheck.hash), stored: await storedFiles(app) };
} finally {
  await app.close();
}

/* ---- B: default settings, automatic download on ---- */
app = await launch(true);
try {
  let from = moodle.hits.length;
  await sync(app);
  const all = moodle.files.size;
  await waitFor('automatic downloads', async () => Object.values((await app.stored()).resources).filter((r) => r.cached).length === all, 60_000);
  await quiet();
  result.defaultSyncBeforeAnythingIsOpened = { ...traffic(from), filesListed: all, stored: await storedFiles(app) };

  from = moodle.hits.length;
  const ten = [];
  for (let i = 0; i < 10; i++) {
    if (i === 5) await app.page.reload();
    ten.push(await open(app, SHEET));
  }
  await quiet();
  result.defaultSameSheetTenTimes = { ...traffic(from), correctOpens: ten.filter((o) => o.hash === serving(SHEET)).length, opens: 10 };
} finally {
  await app.close();
  server.close();
}

/* ---------------- report ---------------- */

const size = moodle.files.get(TWIN).bytes.length;
const byHand = {
  kind: 'modelled',
  note: 'Not measured. Assumes a student presses download on the page each time and the browser fetches and saves a new copy each time.',
  sameSheetTenTimes: { fileRequests: 10, fileBytes: 10 * size, savedFiles: 10 },
  sameFileSecondLink: { fileRequests: 1, fileBytes: size, extraSavedFiles: 1 },
  openBytesMs: null,
  openBytesMsReason: 'Time to find and open a saved file by hand was not measured.',
};

console.log('scenario'.padEnd(36), 'requests  file GETs  304  file bytes  stored');
for (const [name, v] of Object.entries(result)) {
  if (name === 'timingMs') continue;
  console.log(name.padEnd(36), String(v.requests).padStart(8), String(v.fileRequests).padStart(10), String(v.notModified).padStart(4), String(v.fileBytes).padStart(11), String(v.stored?.files ?? '-').padStart(7), v.version ? ` opened: ${v.version}` : v.correctOpens !== undefined ? ` correct ${v.correctOpens}/${v.opens}` : '');
}
console.log(`\nFirst open ms: median ${result.timingMs.firstOpen.median}, max ${result.timingMs.firstOpen.max} (n=${result.timingMs.firstOpen.n})`);
console.log(`Later open ms: median ${result.timingMs.laterOpen.median}, max ${result.timingMs.laterOpen.max} (n=${result.timingMs.laterOpen.n}); correct ${result.timingMs.correctOpens}/${result.timingMs.opens}`);
console.log(`By hand (MODELLED): same sheet 10 times = 10 downloads, ${byHand.sameSheetTenTimes.fileBytes} bytes, 10 files.`);

saveSection('library', {
  note: 'Real built extension app in Chromium (Moodle sync, download, SHA-256 IndexedDB store, Library viewer, Save copy, Check for updates) against a stub Moodle on 127.0.0.1 with synthetic PDFs. The stub sends ETag and Last-Modified and answers 304; real Moodle behaviour was not checked. Times are on loopback with no network delay and include app rendering, not PDF drawing. The 3 day automatic re-check was not simulated.',
  kind: 'observed-synthetic',
  seed: SEED,
  warmups: 0,
  iterations: MANY.length,
  unit: 'requests, bytes, files, ms',
  environment: environment(),
  pdfBytes: size,
  ...result,
  byHand,
});
