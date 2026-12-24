// Page text exactly as Catch-up reads it: the app's own PDF extractor in a real browser.
// Usage: node benchmarks/retrieval/prepare.mjs <folder from fetch.py>    writes pages.json next to the files
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ROOT } from '../lib/common.mjs';

const { chromium } = createRequire('/')('playwright');
const dir = process.argv[2];
const dev = spawn('npx', ['vite', '--port', '5416', '--strictPort'], { cwd: join(ROOT, 'web'), stdio: 'ignore', detached: true });
const browser = await chromium.launch();
try {
  for (let i = 0; i < 40 && !(await fetch('http://localhost:5416/').then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 400));
  const page = await browser.newPage();
  page.setDefaultTimeout(60_000);
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.route('**/file/**', (r) => r.fulfill({ body: readFileSync(join(dir, decodeURIComponent(new URL(r.request().url()).pathname.slice(6)))) }));
  await page.goto('http://localhost:5416/blank');
  // Whole-course copies of the same notes are left out, so each page is there once.
  const files = [...['algebra-notes', 'analysis-notes'].flatMap((d) => readdirSync(join(dir, d)).map((f) => `${d}/${f}`)), 'diffyqs.pdf'].filter((f) => !/lec_full|basic_analysis/.test(f));
  const pages = [];
  for (const f of files) {
    const text = await page.evaluate(async (at) => {
      const { extractPdfText } = await import('/src/lib/pdf.ts');
      return (await extractPdfText(await (await fetch(`/file/${at}`)).blob())).map((x) => x.text);
    }, f);
    text.forEach((t, i) => t.trim().length > 60 && pages.push({ id: `${f}#${i + 1}`, text: t }));
  }
  writeFileSync(join(dir, 'pages.json'), JSON.stringify(pages));
  console.log(files.length, 'files,', pages.length, 'pages with text');
} finally {
  await browser.close();
  process.kill(-dev.pid);
}
