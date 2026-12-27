// The public demo: web/demo with made-up data, built to web/demo/dist. The normal build never includes it.
// Usage (from web/): npx vite build --config vite.demo.config.ts
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pdfjsAssets from './src/components/pdf/pdfjs-assets-plugin.mjs';
import { demoState, DEMO_RESOURCES } from '../core/src/demo';
import { lecturePath } from './demo/links';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const fixture = (f: string) => path(`../demo/fixtures/${f}`);
const PDFS = DEMO_RESOURCES.map((r) => r.file);
const FILES: Record<string, string> = Object.fromEntries([...PDFS.map((f) => [f, 'application/pdf']), ['lecture.webm', 'video/webm']]);

/** A lecture page three folders down, pointing back at the root for its files. */
const nested = (html: string) => html.replace('<head>', '<head><base href="../../../">');

function demoFiles(): Plugin {
  return {
    name: 'lc-demo-files',
    enforce: 'post',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        const file = url.startsWith('/fixtures/') ? url.slice('/fixtures/'.length) : '';
        if (file in FILES) {
          const size = statSync(fixture(file)).size;
          const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
          const start = range ? Number(range[1]) : 0;
          const end = range?.[2] ? Number(range[2]) : size - 1;
          res.writeHead(range ? 206 : 200, {
            'Content-Type': FILES[file],
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
          });
          createReadStream(fixture(file), { start, end }).pipe(res);
          return;
        }
        if (/^\/lesson\/[^/]+\/classroom\/$/.test(url)) {
          void server.transformIndexHtml('/lecture.html', nested(readFileSync(path('demo/lecture.html'), 'utf8'))).then((html) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(html);
          });
          return;
        }
        next();
      });
    },
    generateBundle(_options, bundle) {
      for (const f of Object.keys(FILES)) this.emitFile({ type: 'asset', fileName: `fixtures/${f}`, source: readFileSync(fixture(f)) });
      this.emitFile({ type: 'asset', fileName: 'privacy.html', source: readFileSync(path('demo/privacy.html')) });
      const page = bundle['lecture.html'];
      if (!page || page.type !== 'asset') this.error('lecture.html missing from the demo build');
      const html = nested(String(page.source));
      // One small page per lecture, so a static host needs no rewrite rules.
      for (const l of demoState().lectures) this.emitFile({ type: 'asset', fileName: `${lecturePath(l.id)}index.html`, source: html });
      delete bundle['lecture.html'];
    },
  };
}

export default defineConfig({
  root: path('demo'),
  base: './',
  appType: 'mpa',
  publicDir: path('public'),
  plugins: [react(), pdfjsAssets(), demoFiles()],
  define: {
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(path('../extension/manifest.json'), 'utf8')).version),
    __DEMO_PDFS__: JSON.stringify(
      PDFS.map((file) => {
        const bytes = readFileSync(fixture(file));
        return { file, hash: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
      }),
    ),
  },
  resolve: { alias: { '@core': path('../core/src') } },
  server: { fs: { allow: [path('..')] } },
  build: {
    outDir: path('demo/dist'),
    emptyOutDir: true,
    rollupOptions: { input: { index: path('demo/index.html'), lecture: path('demo/lecture.html') } },
  },
});
