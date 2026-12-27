// Builds the copy for the browser stores and zips it. It is a different build of the same code (core/src/edition.ts):
// it asks for a site only when that is connected, opens no pages by itself and never fetches transcripts.
// Usage: node scripts/make-store.mjs [folder to write to]   (default: store/)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? join(root, 'store'));
const web = join(out, 'web');
const dist = join(out, 'extension');
const fail = (m) => { console.error(m); process.exit(1); };
const run = (dir, args, env) => execFileSync(process.execPath, args, { cwd: join(root, dir), stdio: 'inherit', env: { ...process.env, LC_STORE: '1', ...env } });

rmSync(web, { recursive: true, force: true });
rmSync(dist, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
run('web', ['node_modules/typescript/bin/tsc', '--noEmit'], {});
run('web', ['node_modules/vite/bin/vite.js', 'build', '--outDir', web, '--emptyOutDir'], {});
run('extension', ['build.mjs'], { LC_OUT: dist, LC_WEB_DIST: web });
run('extension', ['icons/gen.mjs', 'store', join(dist, 'icons'), join(out, 'logo-300.png')], {});

// What a reviewer would trip over, or what must never be in this copy.
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
if (manifest.host_permissions || manifest.content_scripts) fail('The store copy must not ask for any site on install.');
if (manifest.key || manifest.update_url) fail('The manifest must have neither a key nor an update_url.');
if (/echo360|moodle/i.test(manifest.name)) fail("Other companies' names must not be in ours.");
if (manifest.description.length > 132) fail('The description is over 132 characters.');
for (const f of ['app/index.html', 'icons/icon128.png']) if (!existsSync(join(dist, f))) fail(`The build has no ${f}`);
const code = readdirSync(dist, { recursive: true }).filter((f) => /\.(m?js|html)$/.test(f));
for (const f of code) if (/<script[^>]+src=["']https?:/i.test(readFileSync(join(dist, f), 'utf8'))) fail(`${f} loads code from the internet`);

const zip = join(out, `catch-up-store-${manifest.version}.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-qrDX', zip, '.'], { cwd: dist });
console.log(`${zip}: ${(statSync(zip).size / 1e6).toFixed(1)} MB`);
