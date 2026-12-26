// Windows ignores upper and lower case in file names, so Pad.tsx beside pad.ts makes './pad' mean either one and
// the build fails there while it passes on Linux. Stops the build when two files or folders could be confused.
// Usage: node scripts/check-filenames.mjs
import { execFileSync } from 'node:child_process';

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const CODE = /(\.d\.ts|\.[cm]?[jt]sx?|\.json)$/i;
const seen = new Map();
const add = (key, name) => seen.set(key, (seen.get(key) ?? new Set()).add(name));
for (const f of files) {
  const parts = f.split('/');
  parts.forEach((_, i) => add(`path ${parts.slice(0, i + 1).join('/').toLowerCase()}`, parts.slice(0, i + 1).join('/')));
  if (CODE.test(f)) add(`import ${f.replace(CODE, '').toLowerCase()}`, f);
}
const clashes = [...seen.values()].filter((names) => {
  if (names.size < 2) return false;
  const stems = new Set([...names].map((n) => n.replace(CODE, '')));
  return stems.size > 1; // same spelling with another ending (a.ts, a.json) is told apart everywhere
});
if (clashes.length) {
  for (const c of clashes) console.error(`These differ only in upper and lower case: ${[...c].join('  ')}`);
  process.exit(1);
}
console.log(`${files.length} file names are safe on Windows`);
