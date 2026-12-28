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

// Anything a malware scanner or a careful reviewer would stop at. A new one here means: leave it out, or explain it first.
const ALLOWED = ['activeTab', 'scripting', 'storage', 'unlimitedStorage'];
if (JSON.stringify([...manifest.permissions].sort()) !== JSON.stringify(ALLOWED)) fail(`The permissions changed: ${manifest.permissions.join(', ')}`);
const all = readdirSync(dist, { recursive: true }).map(String);
const odd = all.filter((f) => /\.(exe|dll|msi|bat|cmd|vbs|vbe|ps1|scr|lnk|jar|zip|crx|map|ts|tsx)$/i.test(f));
if (odd.length) fail(`These files do not belong in it: ${odd.join(', ')}`);
const NEVER = {
  'a script file for Windows': /WScript|Wscript\.Shell|shell:startup|msedge\.exe|powershell|["'`.]\.?vbs\b|Catch-up\.cmd/i,
  'code made from text': /\beval\s*\(|\bnew Function\s*\(|setTimeout\(\s*["'`]|document\.write\s*\(/,
  'a powerful browser feature': /chrome\.(cookies|history|webRequest|declarativeNetRequest|management|downloads|debugger|proxy|privacy|identity|nativeMessaging|browsingData|topSites|bookmarks|sessions|storage\.sync)\b|connectNative|sendNativeMessage|clipboard\.read|getDisplayMedia|getUserMedia|geolocation|sendBeacon|new WebSocket|document\.cookie/,
  'transcripts, which this copy never reads': /lc\/transcript-(have|save|pull|fetch|open|read)|\/api\/ui\/echoplayer[^"'`]*transcript|serveTranscriptRun/,
  'words for the copy installed from a folder': /:\/\/extensions|Load unpacked|npm run|Set up updates|helper app/,
};
/** Mozilla's PDF reader is used as published. */
const theirs = (f) => /pdf[.-]/.test(f) && f.includes('assets');
for (const f of code) {
  const text = readFileSync(join(dist, f), 'utf8');
  for (const [what, re] of Object.entries(NEVER)) {
    // Mozilla's reader has its own rules, and only the page scripts and the background part could read a transcript at all.
    if ((theirs(f) && !what.startsWith('a script file')) || (f.startsWith('app') && what.startsWith('transcripts'))) continue;
    const hit = re.exec(text);
    if (hit) fail(`${f} has ${what}: ${text.slice(Math.max(0, hit.index - 80), hit.index + 80).replace(/\s+/g, ' ')}`);
  }
}

const zip = join(out, `catch-up-store-${manifest.version}.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-qrDX', zip, '.'], { cwd: dist });
console.log(`${zip}: ${(statSync(zip).size / 1e6).toFixed(1)} MB`);
