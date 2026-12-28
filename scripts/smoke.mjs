// Browser smoke test: serves web/dist, opens every view at desktop and phone sizes,
// fails on console errors / page errors, and writes screenshots to screenshots/.
// Usage: node scripts/smoke.mjs [--scale 2]
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = process.env.WEB_DIST ? resolve(process.env.WEB_DIST) : resolve(new URL('..', import.meta.url).pathname, 'web/dist');
const outDir = process.env.SHOT_DIR ? resolve(process.env.SHOT_DIR) : resolve(new URL('..', import.meta.url).pathname, 'screenshots');
const scale = Number(process.argv[process.argv.indexOf('--scale') + 1]) || 1;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = createServer(async (req, res) => {
  const path = decodeURIComponent((req.url || '/').split('?')[0]);
  try {
    const file = path === '/' ? 'index.html' : path;
    const body = await readFile(join(root, file));
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});
const PORT = Number(process.env.PORT) || 5199;
await new Promise((r) => server.listen(PORT, r));
await mkdir(outDir, { recursive: true });

// Env: VIEWS=today,plan (default all), SIZES=windows (common Windows laptop/desktop sizes) or default desktop+phone.
const views = process.env.VIEWS
  ? process.env.VIEWS.split(',')
  : ['today', 'plan', 'backlog', 'insights', 'library', 'notes', 'inbox', 'search', 'settings', 'revisit', 'transcript', 'welcome', 'damage', 'cooked', 'recap'];
const sizes =
  process.env.SIZES === 'windows'
    ? [
        { name: '1366x768', width: 1366, height: 768 },
        { name: '1536x864', width: 1536, height: 864 },
        { name: '1920x1080', width: 1920, height: 1080 },
        { name: '1280x720', width: 1280, height: 720 },
        { name: 'half-960', width: 960, height: 1040 },
      ]
    : [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'phone', width: 390, height: 844 },
      ];
const browser = await chromium.launch();
let failures = 0;
for (const size of sizes) {
  const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: scale });
  // The first-run welcome redirect would replace #/today; the welcome view is rendered on its own below.
  await ctx.addInitScript(() => localStorage.setItem('lc:welcomeSeen', '1'));
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  for (const v of views) {
    errors.length = 0;
    await page.goto(`http://localhost:${PORT}/#/${v}`);
    await page.waitForTimeout(700);
    const text = (await page.locator('body').innerText()).trim();
    const file = join(outDir, `${v}-${size.name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    const ok = errors.length === 0 && text.length > 50;
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${v} @ ${size.name}${errors.length ? ' errors: ' + errors.slice(0, 3).join(' | ') : ''}${text.length <= 50 ? ' (page nearly empty)' : ''}`);
  }
  await ctx.close();
}
await browser.close();
server.close();
console.log(failures ? `${failures} failure(s)` : 'All views rendered without errors');
process.exit(failures ? 1 : 0);
