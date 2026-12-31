// Turns a build that passed every check into the files of a GitHub release.
// Usage: node scripts/make-release.mjs <folder with the build> <folder to write to>
//   catch-up-X.Y.Z.zip     the extension, with its manifest at the top: what the updater installs and a store accepts
//   latest.json            what the updater asks for first: version, file name, SHA-256
//   catch-up-update.ps1    the updater, which keeps itself up to date from here
//   notes.md               how to install it, then this version's part of CHANGELOG.md
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [build, out] = process.argv.slice(2).map((p) => resolve(p));
const fail = (m) => { console.error(m); process.exit(1); };
if (!build || !out) fail('Usage: node scripts/make-release.mjs <build> <out>');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

const manifest = json(join(build, 'manifest.json'));
const { version } = manifest;
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`Version ${version} is not X.Y.Z`);
if (version !== json(join(root, 'extension', 'manifest.json')).version) fail('The build is not of this version of the code.');
// A key would turn it into a different extension for everyone who loaded the folder, with none of their data.
if (manifest.key || manifest.update_url) fail('The manifest must have neither a key nor an update_url.');
for (const f of ['app/index.html', manifest.background.service_worker]) if (!existsSync(join(build, f))) fail(`The build has no ${f}`);

const log = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').replace(/\r/g, '');
const part = log.split(/^## /m).find((s) => s.startsWith(`${version} `) || s.startsWith(`${version}\n`));
if (!part) fail(`CHANGELOG.md says nothing about ${version}`);

mkdirSync(out, { recursive: true });
const file = `catch-up-${version}.zip`;
execFileSync('zip', ['-qrDX', join(out, file), '.'], { cwd: build });
cpSync(join(root, 'windows', 'updater', 'catch-up-update.ps1'), join(out, 'catch-up-update.ps1'));
writeFileSync(join(out, 'latest.json'), JSON.stringify({ version, file, sha256: sha(join(out, file)), size: statSync(join(out, file)).size, updaterSha256: sha(join(out, 'catch-up-update.ps1')) }, null, 2) + '\n');
const repo = 'https://github.com/Mohib314159/lecture-catchup';
const install = `**New here?** Download [${file}](${repo}/releases/download/v${version}/${file}) (not "Source code"), extract it to a folder you will keep, open \`edge://extensions\` or \`chrome://extensions\`, turn on Developer mode, press **Load unpacked** and choose that folder. [All the steps](${repo}#install-in-edge-or-chrome)`;
writeFileSync(join(out, 'notes.md'), `${install}\n\n${part.slice(part.indexOf('\n') + 1).trim()}\n`);
console.log(`${file}: ${(statSync(join(out, file)).size / 1e6).toFixed(1)} MB`);
