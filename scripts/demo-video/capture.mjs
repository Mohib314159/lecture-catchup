// Drives the built extension against simulated pages and records each scene of the demo film as
// screenshots plus the positions of the things being pointed at. Everything on screen is the real
// product; the data, the PDFs and the lecture video are synthetic (core/src/demo.ts, demo/fixtures).
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HOST = 'https://echo360.org.uk';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Viewports in CSS px. Captured at DSF so zoomed crops stay sharp. */
export const CUTS = {
  landscape: { width: 1472, height: 720 },
  // A phone-width window, so the app uses its mobile layout and its text is large in the tall frame.
  vertical: { width: 390, height: 760 },
};
const DSF = { landscape: 2.5, vertical: 3 };
const LESSON_VIEWS = {
  landscape: { width: 1280, height: 720 },
  vertical: { width: 390, height: 460 },
};

const LESSON_HTML = (start) => `<!doctype html><meta charset="utf-8"><title>Demo lecture</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}video{width:100%;height:100%;object-fit:contain}</style>
<video id="v" src="/lecture.webm${start ? `#t=${start}` : ''}" muted playsinline preload="auto"></video>
<div id="playback-speed-menu"><button data-testid="playback-speed-button" style="display:none">1x</button></div>`;

function fail(msg) {
  throw new Error(`demo capture: ${msg}`);
}

async function need(locator, what, timeout = 15000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout });
  } catch {
    fail(`could not find ${what}. The UI may have changed: update scripts/demo-video/capture.mjs.`);
  }
  return locator.first();
}

async function box(locator, what) {
  const el = await need(locator, what);
  const b = await el.boundingBox();
  if (!b) fail(`${what} has no box`);
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}

/** The union of several boxes. */
export function union(...bs) {
  const x = Math.min(...bs.map((b) => b.x));
  const y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
}
const pad = (b, p) => ({ x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p });
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

function demoLibrary(root, DEMO_RESOURCES) {
  const now = new Date().toISOString();
  const files = [];
  const resources = {};
  for (const r of DEMO_RESOURCES) {
    const bytes = readFileSync(join(root, 'demo', 'fixtures', r.file));
    const hash = createHash('sha256').update(bytes).digest('hex');
    files.push({ hash, b64: bytes.toString('base64'), size: bytes.length, name: r.file });
    resources[r.id] = {
      id: r.id, courseId: 1, moduleId: r.moduleId, title: r.title, kind: r.kind, modType: 'resource',
      url: 'https://moodle.warwick.ac.uk/demo', week: r.week, firstSeenAt: now, lastSeenAt: now,
      fileName: r.file, mimeType: 'application/pdf',
      cached: { hash, size: bytes.length, mimeType: 'application/pdf', cachedAt: now, checkedAt: now },
    };
  }
  return { files, resources };
}

export async function captureCut({ cut, root, extDir, outDir, demo, log = () => {} }) {
  const view = CUTS[cut];
  const userDir = mkdtempSync(join(tmpdir(), 'lc-demo-'));
  const ctx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    channel: 'chromium',
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, channel: undefined } : {}),
    viewport: view,
    deviceScaleFactor: DSF[cut],
    colorScheme: 'dark',
    args: [
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      '--headless=new',
      '--autoplay-policy=no-user-gesture-required',
      // Nothing may reach a real site: every page used here is served by ctx.route below.
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
    ignoreDefaultArgs: ['--headless'],
  });
  try {
    return await run(ctx, { cut, view, root, outDir, demo, log });
  } catch (e) {
    // Leave pictures of what was on screen, so a changed UI is quick to fix.
    let i = 0;
    for (const p of ctx.pages()) await p.screenshot({ path: join(outDir, `failed-${cut}-${++i}.png`) }).catch(() => {});
    throw e;
  } finally {
    await ctx.close().catch(() => {});
    rmSync(userDir, { recursive: true, force: true });
  }
}

async function run(ctx, { cut, view, root, outDir, demo, log }) {
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('lc:welcomeSeen', '1');
      // Today's check for new material counts as done: there is no real Moodle behind this recording.
      const at = new Date().toISOString();
      localStorage.setItem('lc:discovery', JSON.stringify({ lastCheckedAt: at, lastResult: { at, status: 'ok', added: 0, updated: 0 }, seen: {} }));
    } catch {}
  });
  const video = readFileSync(join(root, 'demo', 'fixtures', 'lecture.webm'));
  await ctx.route(/^https:\/\/(chatgpt\.com|moodle\.warwick\.ac\.uk)\/.*/, (r) => r.abort());
  await ctx.route(/^https:\/\/echo360\.org\.uk\/.*/, async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/lecture.webm') {
      const range = route.request().headers().range;
      const base = { 'content-type': 'video/webm', 'accept-ranges': 'bytes' };
      if (!range) return route.fulfill({ status: 200, headers: base, body: video });
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      const s = m[1] ? +m[1] : 0;
      const e = m[2] ? Math.min(+m[2], video.length - 1) : video.length - 1;
      return route.fulfill({ status: 206, headers: { ...base, 'content-range': `bytes ${s}-${e}/${video.length}` }, body: video.subarray(s, e + 1) });
    }
    // The lecture after the first one starts part-way, so it does not look like the same title slide again.
    return route.fulfill({ status: 200, contentType: 'text/html', body: LESSON_HTML(u.pathname.includes('demo-m1-l16') ? 1500 : 0) });
  });

  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
  const extId = new URL(sw.url()).host;

  const today = new Date().toISOString().slice(0, 10);
  const state = demo.demoState(today, { lessonId: (l) => l.id, lectureUrl: (l) => `${HOST}/lesson/${l.id}/classroom` });
  const sheet = state.sheets.find((s) => s.id === demo.DEMO_SHEET_ID) ?? fail('demo sheet missing');
  sheet.resourceId = 'demo:sheet-5';
  // Fresh lectures only (no resume prompt), and the lecture with a matching slide video first in today's queue.
  for (const l of state.lectures) if (l.positionSec) Object.assign(l, { positionSec: undefined, watchedFraction: 0 });
  state.queue = { date: today, order: [`lecture:${demo.DEMO_LECTURE_ID}`], skipped: [], added: [] };
  state.prefs = {
    tracking: { introMode: 'button', autoAdvance: false },
    desktop: { prepareSitesOnLaunch: false, studyFullscreen: false, openOnBrowserStart: false, autoReturn: false },
  };
  const { files, resources } = demoLibrary(root, demo.DEMO_RESOURCES);
  const seed = () =>
    sw.evaluate(
      ([state, resources]) => {
        const at = new Date().toISOString();
        const ok = { state: 'ok', at };
        return chrome.storage.local.set({
          'lc:state': state,
          'lc:library': { resources, syncedAt: at },
          'lc:syncStatus': { moodle: ok, library: ok, echo: ok },
          'lc:libraryMeta': { lastAttemptAt: Date.now(), lastOkAt: Date.now(), failures: {}, downloaderVersion: 3 },
        });
      },
      [state, resources],
    );
  // Seed before and after closing whatever the install opened, so no first-run page overwrites it.
  await sw.evaluate(async (files) => {
    const db = await new Promise((res, rej) => {
      const q = indexedDB.open('catchup-library', 1);
      q.onupgradeneeded = () => {
        for (const n of ['files', 'text']) if (!q.result.objectStoreNames.contains(n)) q.result.createObjectStore(n, { keyPath: 'hash' });
      };
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    for (const f of files) {
      const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put({ hash: f.hash, blob: new Blob([bytes], { type: 'application/pdf' }), mimeType: 'application/pdf', size: f.size, storedAt: new Date().toISOString(), name: f.name });
      await new Promise((r, j) => ((tx.oncomplete = r), (tx.onerror = () => j(tx.error))));
    }
    db.close();
  }, files);
  await seed();
  await sleep(1500);
  for (const p of ctx.pages()) if (p.url().startsWith(`chrome-extension://${extId}`)) await p.close();
  await seed();

  const ap = await ctx.newPage();
  const errors = [];
  ap.on('pageerror', (e) => errors.push(e.message));
  await ap.goto(`chrome-extension://${extId}/app/index.html`);

  const scenes = {};
  let n = 0;
  const snap = async (page) => {
    const file = `${cut}-${String(++n).padStart(3, '0')}.png`;
    await page.screenshot({ path: join(outDir, file) });
    return file;
  };
  const still = async (page, extra = {}) => ({ file: await snap(page), view: page.viewportSize(), ...extra });
  /** A short real-time sequence: [{at (s), file}]. */
  const live = async (page, seconds) => {
    const frames = [];
    const t0 = Date.now();
    do {
      const at = (Date.now() - t0) / 1000;
      frames.push({ at, file: await snap(page) });
      await sleep(120);
    } while ((Date.now() - t0) / 1000 < seconds);
    return { frames, view: page.viewportSize() };
  };
  const header = async () => {
    // The accessible name carries all three figures at every window width.
    const progress = ap.getByRole('button', { name: /^Overall progress/ });
    await need(progress, 'the progress figures in the header');
    const t = await progress.first().getAttribute('aria-label');
    const m = /(\d+)% done · (\S+) left · finish (.+?\d+ \w{3})/.exec(t);
    if (!m) fail(`could not read progress from the header: "${t}"`);
    return { done: +m[1], left: m[2], finish: m[3] };
  };
  const settle = async () => {
    await ap.mouse.move(2, view.height - 2);
    // There is no real Moodle behind this recording, so the app's background check reports "offline".
    // Put the status back to what a connected install shows.
    await sw.evaluate(() => {
      const ok = { state: 'ok', at: new Date().toISOString() };
      return chrome.storage.local.set({ 'lc:syncStatus': { moodle: ok, library: ok, echo: ok } });
    });
    await sleep(700);
  };

  // The phone layout's header has no finish date, so the tall cut opens "How much is left", which does.
  const breakdown = async (figures) => {
    await ap.getByRole('button', { name: /^Overall progress/ }).first().click();
    const dialog = ap.getByRole('dialog').first();
    const finish = figures.finish.split(' ').slice(1).join(' ');
    await need(dialog.getByText(finish, { exact: true }), `the finish date (${finish}) in the progress breakdown`);
    await sleep(700);
    const shot = await still(ap, { dialog: await box(dialog, 'the progress breakdown') });
    await ap.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    return shot;
  };

  /* ---------------- Today ---------------- */
  await need(ap.getByRole('button', { name: /Start studying|Resume at/ }), 'the Start studying button');
  const closeSummary = ap.getByRole('button', { name: /^(Dismiss|Close)/ });
  if (await closeSummary.count()) await closeSummary.first().click().catch(() => {});
  await sleep(3500);
  await settle();
  const first = await ap.getByRole('region', { name: 'Next up' }).innerText();
  if (!/Compactness I\b/.test(first)) fail(`expected Compactness I to be next on Today, got: ${first.slice(0, 80)}`);
  const before = await header();
  const startBtn = ap.getByRole('button', { name: /Start studying|Resume at/ });
  const hero = await box(ap.getByRole('region', { name: 'Next up' }), 'the Next up card');
  const headProgress = await box(ap.getByRole('button', { name: /^Overall progress/ }), 'header progress');
  const list = await box(ap.getByRole('region', { name: "Today's list" }), "Today's list");
  const start = await box(startBtn, 'Start studying');
  scenes.today = await still(ap, { hero, headProgress, list, start, before });
  if (cut === 'vertical') scenes.breakdown = await breakdown(before);

  /* ---------------- Lecture ---------------- */
  const opened = ctx.waitForEvent('page', { timeout: 15000 }).catch(() => null);
  await startBtn.click();
  await opened;
  let lp;
  for (let i = 0; i < 40 && !(lp = ctx.pages().find((p) => p.url().includes('/lesson/'))); i++) await sleep(300);
  if (!lp) fail('Start studying did not open a lecture page');
  if (!lp.url().includes(demo.DEMO_LECTURE_ID)) fail(`opened the wrong lecture: ${lp.url()}`);
  lp.on('pageerror', (e) => errors.push(e.message));
  await lp.setViewportSize(LESSON_VIEWS[cut]);
  // The extension opened the tab before the route could attach: load it again through the mock.
  await lp.goto(`${HOST}/lesson/${demo.DEMO_LECTURE_ID}/classroom`);
  const overlay = lp.locator('[data-lc-overlay] .panel');
  await need(overlay, 'the lecture overlay');
  const skip = lp.locator('[data-lc-skip-intro] button.skip');
  await need(skip, 'the Skip intro button');
  await lp.evaluate(() => document.getElementById('v').play());
  await sleep(2500);
  await need(lp.locator('[data-lc-overlay] .eta').filter({ hasText: /left @ 2x/ }), 'the 2x finish time on the overlay');
  const panelBox = await box(overlay, 'overlay panel');
  const skipBox = await box(skip, 'Skip intro');
  scenes.lecture = { ...(await live(lp, 2.4)), panel: panelBox, skip: skipBox };
  await skip.click();
  await sleep(1500);
  await need(lp.locator('[data-lc-overlay] .eta').filter({ hasText: /left @ 2x/ }), 'the finish time after skipping');
  const t = await lp.evaluate(() => document.getElementById('v').currentTime);
  if (t < 290) fail(`Skip intro did not jump (at ${t.toFixed(0)} s)`);
  const nextBtn = lp.locator('[data-lc-overlay] [data-act="next-lecture"]');
  scenes.skipped = { ...(await live(lp, 1.6)), panel: await box(overlay, 'overlay panel'), next: await box(nextBtn, 'Next lecture') };
  await nextBtn.click();
  let np;
  for (let i = 0; i < 40 && !(np = ctx.pages().find((p) => p.url().includes('demo-m1-l16'))); i++) await sleep(300);
  if (!np) fail('Next lecture did not open the next lecture');
  await np.setViewportSize(LESSON_VIEWS[cut]);
  await np.goto(`${HOST}/lesson/demo-m1-l16/classroom`);
  await need(np.locator('[data-lc-overlay] .panel'), 'the overlay on the next lecture');
  await need(np.locator('[data-lc-overlay] .title').filter({ hasText: /Compactness II/ }), 'the next lecture title');
  await np.evaluate(() => document.getElementById('v').play());
  await sleep(1500);
  scenes.next = { ...(await live(np, 1.2)), panel: await box(np.locator('[data-lc-overlay] .panel'), 'overlay panel') };
  await np.evaluate(() => document.getElementById('v').pause());
  await np.close();

  /* ---------------- Problem sheet ---------------- */
  await ap.bringToFront();
  const stop = ap.getByRole('region', { name: 'Study session' }).getByRole('button', { name: 'Stop' });
  if (await stop.count()) await stop.first().click();
  await ap.goto(`chrome-extension://${extId}/app/index.html#/today`);
  await need(ap.getByRole('region', { name: "Today's list" }), "Today's list");
  const sheetRow = ap.getByRole('option').filter({ hasText: 'Problem Sheet 5: Compactness' });
  await need(sheetRow, 'the Problem Sheet 5 row');
  await sheetRow.scrollIntoViewIfNeeded();
  await sheetRow.hover();
  const openSheet = sheetRow.getByRole('button', { name: 'Open sheet' });
  const openBox = await box(openSheet, 'Open sheet');
  scenes.pick = await still(ap, { row: await box(sheetRow, 'sheet row'), open: openBox });
  await openSheet.click();
  const timer = ap.getByRole('region', { name: 'Question timer' });
  await need(timer, 'the question timer (it should start by itself)', 30000);
  // The tall cut's window is narrow enough for the sheet to have PDF and Questions tabs.
  const tabs = ap.getByRole('tab', { name: 'PDF' });
  if (await tabs.count()) {
    await tabs.click();
    await need(ap.locator('canvas'), 'the rendered PDF', 30000);
    await sleep(1500);
    await settle();
    const page = await box(ap.locator('canvas').first(), 'the sheet page');
    scenes.pdf = await still(ap, { page });
    await ap.getByRole('tab').first().click();
  } else await need(ap.locator('canvas').first(), 'the rendered PDF', 30000);
  await sleep(1500);
  await settle();
  const solved = timer.getByRole('button', { name: /Solved/ });
  scenes.q1 = { ...(await live(ap, 2.6)), timer: await box(timer, 'question timer'), solved: await box(solved, 'Solved') };
  await solved.click();
  await need(timer.getByText('2(a)', { exact: true }), 'question 2(a) after Solved');
  await sleep(900);
  await settle();
  scenes.q2 = { ...(await live(ap, 1.6)), timer: await box(timer, 'question timer') };

  /* ---------------- The notes for this question ---------------- */
  const notesBtn = ap.getByRole('button', { name: 'Open relevant notes' });
  scenes.askNotes = await still(ap, { notes: await box(notesBtn, 'Open relevant notes'), timer: await box(timer, 'question timer') });
  await notesBtn.click();
  const dialog = ap.getByRole('dialog').first();
  await need(dialog, 'the relevant notes');
  await need(dialog.locator('canvas'), 'the rendered notes page', 30000);
  await sleep(1500);
  await settle();
  scenes.notes = await still(ap, { dialog: await box(dialog, 'notes') });
  await ap.goBack();
  await need(timer, 'the question timer after closing the notes', 30000);
  await sleep(1500);
  await settle();

  /* ---------------- Hint ---------------- */
  const hint = ap.getByRole('button', { name: 'Hint for question 2(a)' });
  await hint.scrollIntoViewIfNeeded();
  await hint.hover({ force: true });
  await sleep(300);
  const hintBox = await box(hint, 'the Hint button for 2(a)');
  scenes.hintBtn = await still(ap, { hint: hintBox, timer: await box(timer, 'question timer') });
  await hint.click();
  const panel = ap.getByRole('complementary', { name: 'ChatGPT' });
  await need(panel, 'the ChatGPT panel');
  const send = panel.getByRole('button', { name: /Copy & open ChatGPT/ });
  await need(send, 'Copy & open ChatGPT');
  await sleep(1200);
  await settle();
  scenes.composer = await still(ap, { panel: await box(panel, 'panel'), send: await box(send, 'send button') });
  await send.click();
  // The window it opens is for chatgpt.com, which is blocked here and never recorded.
  await need(panel.getByText(/press/i), 'the prepared prompt card');
  await sleep(2000);
  for (const p of ctx.pages()) if (p !== ap && !p.url().startsWith(HOST) && p.url() !== 'about:blank' && !p.url().startsWith('chrome-extension://')) await p.close().catch(() => {});
  await ap.bringToFront();
  await settle();
  const cueText = await panel.innerText();
  if (!/Copied/.test(cueText)) fail(`the prepared card does not say it copied anything:\n${cueText}`);
  const what = panel.getByText('What was copied');
  if (await what.count()) await what.first().click();
  await sleep(500);
  await settle();
  // A taller window for this one picture, so the whole prepared card and prompt are visible.
  await ap.setViewportSize({ width: view.width, height: cut === 'vertical' ? 1500 : 1100 });
  await sleep(700);
  const cue = await box(panel.getByText(/press/i).locator('xpath=ancestor::div[contains(@class,"rounded-lg")][1]'), 'the handoff card');
  // Where the copied prompt's own text starts, so the tall cut can show just its first lines.
  const promptEl = panel.locator('pre').first();
  const prompt = (await promptEl.count()) ? await box(promptEl, 'the copied prompt') : undefined;
  scenes.handoff = await still(ap, { panel: await box(panel, 'panel'), cue, prompt, copied: cueText });
  await ap.setViewportSize(view);

  /* ---------------- Work done, then the new plan ---------------- */
  await panel.getByRole('button', { name: 'Close' }).click();
  await ap.goto(`chrome-extension://${extId}/app/index.html#/today`);
  await need(ap.getByRole('region', { name: "Today's list" }), "Today's list");
  await sleep(800);
  await settle();
  const ticks = [];
  // The rows are listbox options, so their tick buttons are only reachable by label.
  const marks = ap.locator('button[aria-label^="Mark "][aria-label$=" done"]:not([aria-label$=" not done"])');
  const count = await marks.count();
  if (count < 3) fail(`expected several items on Today, found ${count}`);
  const listBox = await box(ap.getByRole('region', { name: "Today's list" }), "Today's list");
  await ap.getByRole('region', { name: "Today's list" }).scrollIntoViewIfNeeded();
  for (let i = 0; i < 12; i++) {
    const open = marks;
    if (!(await open.count())) break;
    const target = open.first();
    await target.scrollIntoViewIfNeeded();
    await ap.mouse.move(2, view.height - 2);
    const b = await box(target, 'a Mark done button');
    ticks.push({ at: centre(b), before: await still(ap, {}) });
    await target.click();
    await sleep(350);
  }
  await ap.evaluate(() => window.scrollTo(0, 0));
  await ap.locator('main').evaluate((m) => m.scrollTo?.(0, 0)).catch(() => {});
  await sleep(1500);
  await settle();
  const after = await header();
  scenes.ticks = { steps: ticks, list: listBox, view: ap.viewportSize() };
  scenes.after = await still(ap, {
    before,
    after,
    head: await box(ap.getByRole('button', { name: /^Overall progress/ }), 'header progress'),
    hero: await box(ap.getByRole('region', { name: 'Next up' }), 'Next up'),
  });
  if (cut === 'vertical') scenes.breakdownAfter = await breakdown(after);
  log(`${cut}: plan before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`);
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  return { scenes, view };
}

export { pad, centre };
