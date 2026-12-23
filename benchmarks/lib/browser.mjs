// Build the web app and extension into the work folder, serve the web build, and load Playwright.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { ROOT, WORK } from './common.mjs';

export const { chromium } = createRequire(import.meta.url)('playwright');

/** WEB_DIST / EXT_DIR point at existing builds; otherwise both are built into the work folder. */
export function buildWeb() {
  if (process.env.WEB_DIST) return resolve(process.env.WEB_DIST);
  const out = join(WORK, 'web');
  execFileSync(process.execPath, [join(ROOT, 'web/node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: join(ROOT, 'web'), stdio: 'inherit' });
  return out;
}

export function buildExtension(web) {
  if (process.env.EXT_DIR) return resolve(process.env.EXT_DIR);
  const out = join(WORK, 'ext');
  execFileSync(process.execPath, ['build.mjs'], { cwd: join(ROOT, 'extension'), env: { ...process.env, LC_OUT: out, LC_WEB_DIST: web }, stdio: 'ignore' });
  return out;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };

export async function serve(root) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url || '/').split('?')[0]);
    try {
      const body = await readFile(join(root, path === '/' ? 'index.html' : path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] || (path === '/' ? 'text/html' : 'application/octet-stream') });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
