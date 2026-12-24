// Text lines of each paper, read by the app's own code in a real browser.
// Usage: node benchmarks/exam/prepare.mjs <folder from fetch.py>    writes lines.json there
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ROOT } from '../lib/common.mjs';

const { chromium } = createRequire('/')('playwright');
const dir = process.argv[2];
const dev = spawn('npx', ['vite', '--port', '5417', '--strictPort'], { cwd: join(ROOT, 'web'), stdio: 'ignore', detached: true });
const browser = await chromium.launch();
try {
  for (let i = 0; i < 40 && !(await fetch('http://localhost:5417/').then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 400));
  const page = await browser.newPage();
  page.setDefaultTimeout(60_000);
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.route('**/file/**', (r) => r.fulfill({ body: readFileSync(join(dir, new URL(r.request().url()).pathname.slice(6))) }));
  await page.goto('http://localhost:5417/blank');
  const out = {};
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.pdf'))) {
    out[f.slice(0, -4)] = await page.evaluate(async (at) => {
      const { readPdfLines } = await import('/src/integrations/pdf/detect-questions.ts');
      return (await readPdfLines(await (await fetch(`/file/${at}`)).blob())) ?? [];
    }, f);
  }
  writeFileSync(join(dir, 'lines.json'), JSON.stringify(out));
  console.log(Object.keys(out).length, 'files read');
} finally {
  await browser.close();
  process.kill(-dev.pid);
}
