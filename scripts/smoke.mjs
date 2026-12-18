// Browser smoke test: serves web/dist, opens every view at desktop and phone sizes,
// fails on console errors / page errors, and writes screenshots to screenshots/.
// Usage: node scripts/smoke.mjs [--scale 2]
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = resolve(new URL('..', import.meta.url).pathname, 'web/dist');
const outDir = resolve(new URL('..', import.meta.url).pathname, 'screenshots');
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
await new Promise((r) => server.listen(5199, r));
await mkdir(outDir, { recursive: true });

const views = ['today', 'plan', 'backlog', 'insights', 'settings'];
const sizes = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];
const browser = await chromium.launch();
let failures = 0;
for (const size of sizes) {
  const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  for (const v of views) {
    errors.length = 0;
    await page.goto(`http://localhost:5199/#/${v}`);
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
