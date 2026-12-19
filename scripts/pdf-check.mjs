// PdfViewer check. Usage: node scripts/pdf-check.mjs
//  1. makes a 3-page PDF with Chromium's page.pdf()
//  2. builds the dashboard + the viewer harness into /tmp/lc-pdf and renders the viewer in plain Chromium
//  3. loads the built dashboard as an extension and runs the same harness under the real MV3 CSP
// Needs the web/ dependencies (already installed) and Playwright's Chromium. Writes only under /tmp/lc-pdf.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, statSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'web');
const OUT = '/tmp/lc-pdf';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' -- ' + detail : ''}`);
};
const CHROME = (() => {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = '/opt/pw-browsers';
  try { for (const d of readdirSync(base).filter((x) => /^chromium-\d+$/.test(x))) { const p = join(base, d, 'chrome-linux64', 'chrome'); if (existsSync(p)) return p; } } catch {}
  return '';
})();
const launchOpts = existsSync(CHROME) ? { executablePath: CHROME } : { channel: 'chromium' };
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'pipe', encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${(r.stdout || '') + (r.stderr || '')}`.slice(-3000));
  return r.stdout;
};

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// ---- 1. sample PDF -------------------------------------------------------------------------
const browser = await chromium.launch(launchOpts);
{
  const p = await browser.newPage();
  const sheet = (n, body) => `<section style="page-break-after:always;font:16px Georgia,serif"><h1>${n}</h1>${body}</section>`;
  await p.setContent(`<html><body style="margin:40px">
    ${sheet('Problem Sheet 3', '<p>MA249 Algebra II. Hand in by Friday.</p><p>Answer all questions. Show your working.</p>')}
    ${sheet('Page two', '<p>Question 1: Show every normal subgroup of S<sub>3</sub> is either trivial, A<sub>3</sub> or S<sub>3</sub>.</p>')}
    ${sheet('Page three', '<p>Question 2: Let G be a finite group and H a subgroup of index 2. Prove H is normal in G.</p>')}
  </body></html>`);
  await p.pdf({ path: join(OUT, 'sample.pdf'), format: 'A4' });
  await p.close();
}
check('sample PDF generated', statSync(join(OUT, 'sample.pdf')).size > 1000);

// ---- 2. builds ---------------------------------------------------------------------------
const viteBin = join(web, 'node_modules', '.bin', 'vite');
console.log('building dashboard to /tmp/lc-pdf/web ...');
const buildLog = run(viteBin, ['build', '--outDir', join(OUT, 'web'), '--emptyOutDir'], { cwd: web });
console.log(buildLog.split('\n').filter((l) => /\.(js|css|mjs)\s|pdf/i.test(l)).slice(-25).join('\n'));
console.log('building harness to /tmp/lc-pdf/web/harness ...');
run(viteBin, ['build', '--config', 'src/components/pdf/harness/vite.config.mjs'], { cwd: web, env: { ...process.env, LC_PDF_OUT: join(OUT, 'web', 'harness') } });
writeFileSync(join(OUT, 'web', 'harness', 'sample.pdf'), readFileSync(join(OUT, 'sample.pdf')));
const hasPdfjsAssets = existsSync(join(OUT, 'web', 'harness', 'pdfjs', 'cmaps')) && existsSync(join(OUT, 'web', 'harness', 'pdfjs', 'wasm', 'qcms_bg.wasm'));
check('pdfjs data files emitted (cmaps, fonts, wasm)', hasPdfjsAssets);
check('no quickjs/scripting runtime shipped', !readdirSync(join(OUT, 'web', 'harness', 'pdfjs', 'wasm')).some((f) => /quickjs/.test(f)));

// ---- serve ---------------------------------------------------------------------------------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.pdf': 'application/pdf' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = join(OUT, 'web', path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(join(OUT, 'web')) || !existsSync(file) || !statSync(file).isFile()) { res.statusCode = 404; return res.end('nf'); }
  res.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/harness/`;

// ---- shared viewer assertions ----------------------------------------------------------------
async function exercise(page, label, errors) {
  await page.waitForSelector('[data-testid="pdf-viewer"] canvas', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('.lc-pdf-text span').length > 5, null, { timeout: 15000 });
  const ink = await page.evaluate(() => {
    const c = document.querySelector('[data-page="1"] canvas');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 128) dark++;
    return { w: c.width, h: c.height, dark };
  });
  check(`${label}: page 1 canvas is non-blank`, ink.dark > 200, `${ink.w}x${ink.h}, ${ink.dark} dark px`);
  const total = await page.textContent('[aria-label="Page count"]');
  check(`${label}: page count shows 3`, /3/.test(total), total.trim());

  // search
  await page.fill('[aria-label="Search in PDF"]', 'normal subgroup');
  await page.waitForFunction(() => document.querySelector('[data-testid="pdf-match-count"]')?.textContent?.includes('1 / 1'), null, { timeout: 15000 });
  await page.waitForSelector('[data-page="2"] mark.lc-hl-cur', { timeout: 10000 });
  const pg = await page.inputValue('[aria-label="Page number"]');
  check(`${label}: search finds "normal subgroup" on page 2`, pg === '2', `page input=${pg}`);
  await page.fill('[aria-label="Search in PDF"]', 'zzzz');
  await page.waitForFunction(() => document.querySelector('[data-testid="pdf-match-count"]')?.textContent?.includes('No matches'), null, { timeout: 10000 });
  check(`${label}: no-match query reports it`, true);
  await page.fill('[aria-label="Search in PDF"]', '');

  // zoom + keyboard navigation + onPageChange
  const w0 = await page.evaluate(() => document.querySelector('[data-page="1"]').getBoundingClientRect().width);
  await page.click('[aria-label="Zoom in"]');
  await sleep(300);
  const w1 = await page.evaluate(() => document.querySelector('[data-page="1"]').getBoundingClientRect().width);
  check(`${label}: zoom in widens the page`, w1 > w0 + 5, `${Math.round(w0)} -> ${Math.round(w1)}`);
  await page.click('[aria-label="Fit width"]');
  await sleep(300);
  await page.focus('[data-testid="pdf-viewer"]');
  await page.keyboard.press('End');
  await page.waitForFunction(() => window.__lc.pageChanges.some(([p, n]) => p === 3 && n === 3), null, { timeout: 8000 }).catch(() => {});
  const changes = await page.evaluate(() => window.__lc.pageChanges);
  check(`${label}: onPageChange fires (End -> page 3)`, changes.some(([p, n]) => p === 3 && n === 3), JSON.stringify(changes));
  await page.keyboard.press('Home');
  await sleep(500);
  check(`${label}: Home returns to page 1`, (await page.inputValue('[aria-label="Page number"]')) === '1');

  // selection
  const box = await page.evaluate(() => {
    const s = [...document.querySelectorAll('[data-page="1"] .lc-pdf-text span')].find((x) => x.textContent.includes('Problem'));
    const r = s?.getBoundingClientRect();
    return r && { x: r.x + 8, y: r.y + r.height / 2 };
  });
  if (box) { await page.mouse.dblclick(box.x, box.y); await sleep(200); }
  const sel = await page.evaluate(() => window.__lc.selections);
  check(`${label}: onSelectText reports a selection from the text layer`, sel.length > 0 && sel[0][1] === 1, JSON.stringify(sel.slice(0, 2)));

  // extractPdfText
  const pages = await page.evaluate(() => window.__lc.extractPdfText(window.__lc.blob));
  check(`${label}: extractPdfText returns 3 pages`, pages.length === 3, pages.map((p) => p.page).join(','));
  check(`${label}: page 1 text`, /Problem Sheet 3/.test(pages[0]?.text ?? ''), JSON.stringify(pages[0]?.text.slice(0, 60)));
  check(`${label}: page 2 text`, /Question 1: Show every normal subgroup/.test(pages[1]?.text ?? ''), JSON.stringify(pages[1]?.text.slice(0, 80)));
  check(`${label}: page 3 text`, /Question 2/.test(pages[2]?.text ?? ''));
  const bad = errors.filter((e) => !/favicon/i.test(e));
  check(`${label}: no console errors / CSP violations`, bad.length === 0, bad.join(' | ').slice(0, 400));
}
const watch = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  page.on('console', (m) => { if ((m.type() === 'error' && !/^Failed to load resource/.test(m.text())) || /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text()); });
  return errors;
};

try {
  // ---- plain Chromium at 1366x768 -------------------------------------------------------------
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = watch(page);
  await page.goto(base + 'index.html?src=sample.pdf', { waitUntil: 'load' });
  await exercise(page, 'chromium', errors);
  await page.goto(base + 'index.html?src=sample.pdf&q=index%202', { waitUntil: 'load' });
  await page.waitForSelector('[data-page="3"] mark.lc-hl-cur', { timeout: 15000 }).then(
    () => check('chromium: searchQuery prop highlights and jumps to the match (page 3)', true),
    () => check('chromium: searchQuery prop highlights and jumps to the match (page 3)', false),
  );
  await page.screenshot({ path: join(OUT, 'shot.png') });
  console.log('screenshot: /tmp/lc-pdf/shot.png');
  // error state
  await page.evaluate(async () => { const r = await fetch('index.html'); window.__bad = await r.blob(); });
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const p2 = await ctx2.newPage();
  await p2.goto(base + 'index.html?src=index.html', { waitUntil: 'load' });
  await p2.waitForSelector('[role="alert"]', { timeout: 15000 }).then(
    () => check('chromium: invalid PDF shows error state with fallback button', true),
    () => check('chromium: invalid PDF shows error state with fallback button', false),
  );
  await ctx2.close();
  await browser.close();

  // ---- real extension (MV3 CSP) -----------------------------------------------------------------
  run('node', ['build.mjs'], { cwd: join(root, 'extension'), env: { ...process.env, LC_OUT: join(OUT, 'ext'), LC_WEB_DIST: join(OUT, 'web') } });
  const userDir = mkdtempSync(join(tmpdir(), 'lc-pdf-'));
  const ectx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    ...launchOpts,
    viewport: { width: 1366, height: 768 },
    args: [`--disable-extensions-except=${join(OUT, 'ext')}`, `--load-extension=${join(OUT, 'ext')}`, '--headless=new'],
    ignoreDefaultArgs: ['--headless'],
  });
  try {
    const sw = ectx.serviceWorkers()[0] ?? (await ectx.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null));
    check('extension loads', !!sw);
    if (sw) {
      const id = new URL(sw.url()).host;
      const csp = JSON.parse(readFileSync(join(OUT, 'ext', 'manifest.json'), 'utf8')).content_security_policy;
      console.log('manifest CSP:', JSON.stringify(csp ?? 'default'));
      const ep = await ectx.newPage();
      const eerrors = watch(ep);
      await ep.goto(`chrome-extension://${id}/app/harness/index.html?src=sample.pdf`, { waitUntil: 'load' });
      await exercise(ep, 'extension', eerrors);
      await ep.screenshot({ path: join(OUT, 'shot-ext.png') });
    }
  } finally {
    await ectx.close().catch(() => {});
    rmSync(userDir, { recursive: true, force: true });
  }
} catch (e) {
  console.log('FAIL  unexpected error -- ' + (e.stack || e.message));
  results.push(false);
} finally {
  server.close();
  await browser.close().catch(() => {});
}
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
