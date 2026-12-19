// Vite plugin: serve/copy the PDF.js data files (cMaps, standard fonts, wasm decoders, ICC profile) from
// node_modules into <out>/pdfjs/ so they load from our own origin (no CDN). The quickjs scripting runtime is
// deliberately NOT copied: PDF scripts are never run.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, extname } from 'node:path';

const DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];
const SKIP = /quickjs|LICENSE|\.js$/i;
const TYPES = { '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.icc': 'application/octet-stream' };

function pdfjsRoot() {
  const require = createRequire(import.meta.url);
  return dirname(require.resolve('pdfjs-dist/package.json'));
}

function listFiles(root) {
  const out = [];
  for (const d of DIRS) {
    const dir = join(root, d);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (!SKIP.test(f) && statSync(join(dir, f)).isFile()) out.push(`${d}/${f}`);
  }
  return out;
}

export default function pdfjsAssets() {
  const root = pdfjsRoot();
  return {
    name: 'lc-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/pdfjs\/((?:cmaps|standard_fonts|wasm|iccs)\/[\w.\-]+)(?:\?.*)?$/.exec(req.url || '');
        if (!m || SKIP.test(m[1].split('/')[1])) return next();
        const file = join(root, m[1]);
        if (!existsSync(file)) return next();
        res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const rel of listFiles(root)) {
        this.emitFile({ type: 'asset', fileName: `pdfjs/${rel}`, source: readFileSync(join(root, rel)) });
      }
    },
  };
}
