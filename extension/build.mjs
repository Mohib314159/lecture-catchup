// Builds the extension into extension/dist. Usage: node build.mjs
// The code is minified, as in the store copy. LC_READABLE=1 keeps it readable for debugging.
// LC_STORE=1 builds the copy for the browser stores (core/src/edition.ts); use scripts/make-store.mjs, which builds both halves.
// Env: LC_OUT=<dir> builds somewhere else; LC_WEB_DIST=<dir> bundles that dashboard build instead of web/dist.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = process.env.LC_OUT ? process.env.LC_OUT : join(root, 'dist');
const src = (...p) => join(root, 'src', ...p);

// output path (relative to dist) -> format. Source is src/<same path>.ts
const ENTRIES = {
  'speed/content.js': 'iife',
  'speed/injector.js': 'iife',
  'background/service-worker.js': 'esm',
  'popup/popup.js': 'iife',
  'echo/section-content.js': 'iife',
  'echo/lesson-content.js': 'iife',
  'moodle/content.js': 'iife',
  'bridge/content.js': 'iife',
};

const store = process.env.LC_STORE === '1';
const source = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

const built = [];
const skipped = [];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

for (const [out, format] of Object.entries(ENTRIES)) {
  const entry = src(out.replace(/\.js$/, '.ts'));
  if (!existsSync(entry)) { skipped.push(out); continue; }
  await build({
    entryPoints: [entry],
    outfile: join(dist, out),
    bundle: true,
    format,
    target: 'chrome110',
    alias: { '@core': join(root, '..', 'core', 'src') },
    logLevel: 'warning',
    legalComments: 'none',
    loader: { '.woff2': 'binary' },
    minify: !process.env.LC_READABLE,
    define: store ? { __LC_STORE__: 'true', __LC_SCRIPTS__: JSON.stringify(source.content_scripts) } : {},
  });
  built.push(out);
}

// Manifest: drop content scripts whose entry was skipped.
const manifest = source;
manifest.content_scripts = manifest.content_scripts.filter((cs) => cs.js.every((f) => built.includes(f)));
// The website bridge is off in the shipped build: injecting it on a wildcard host (e.g. *.onrender.com) would hand the
// user's data to any site there. To pair a hosted copy of the dashboard, build with its exact origin(s), e.g.
//   LC_BRIDGE_ORIGINS=https://my-catch-up.onrender.com node build.mjs
const bridgeOrigins = (process.env.LC_BRIDGE_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (bridgeOrigins.length && built.includes('bridge/content.js')) {
  const matches = bridgeOrigins.map((o) => {
    const u = new URL(o);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.hostname.includes('*') || (u.protocol !== 'https:' && !(local && u.protocol === 'http:'))) {
      throw new Error(`LC_BRIDGE_ORIGINS: ${o} must be an exact https origin (or http://localhost)`);
    }
    return `${u.protocol}//${u.hostname}/*`;
  });
  manifest.content_scripts.push({ matches, js: ['bridge/content.js'], run_at: 'document_start' });
  console.log(`  bridge : ${matches.join(', ')}`);
}
if (store) {
  // Sites are asked for when they are connected, and their page scripts registered then (background/site-access.ts).
  manifest.name = 'Catch-up: lecture and problem sheet planner';
  manifest.short_name = 'Catch-up';
  manifest.description = "Plans your lecture and problem sheet backlog around your week, keeps your place, and tells you when you'll be caught up.";
  manifest.optional_host_permissions = manifest.host_permissions;
  delete manifest.host_permissions;
  delete manifest.content_scripts;
  manifest.permissions.push('scripting');
}
writeFileSync(join(dist, 'manifest.json'), JSON.stringify(manifest, null, 2));
// The Windows updater writes its news here. Empty until then, so that looking for it is not an error in the console.
writeFileSync(join(dist, 'update.json'), 'null\n');

// Static files.
for (const f of ['popup.html', 'popup.css']) cpSync(src('popup', f), join(dist, 'popup', f));
cpSync(src('fonts', 'plus-jakarta-sans.woff2'), join(dist, 'popup', 'plus-jakarta-sans.woff2'));
mkdirSync(join(dist, 'icons'), { recursive: true });
for (const f of readdirSync(join(root, 'icons')).filter((f) => f.endsWith('.png'))) cpSync(join(root, 'icons', f), join(dist, 'icons', f));
cpSync(join(root, 'LICENSES'), join(dist, 'LICENSES'), { recursive: true });

const webDist = process.env.LC_WEB_DIST ? process.env.LC_WEB_DIST : join(root, '..', 'web', 'dist');
const hasApp = existsSync(webDist);
if (hasApp) cpSync(webDist, join(dist, 'app'), { recursive: true });

console.log('extension build');
console.log('  built  :', built.join(', '));
console.log('  skipped:', skipped.length ? skipped.join(', ') + ' (source not present yet)' : 'none');
console.log('  app    :', hasApp ? 'copied web/dist -> dist/app' : 'web/dist not found, dashboard not bundled');
