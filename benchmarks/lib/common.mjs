// Shared helpers for the benchmark scripts: bundling the TypeScript under test, seeded randomness,
// statistics, the machine record and the results file.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WORK = resolve(process.env.BENCH_WORK || join(os.tmpdir(), 'catchup-bench'));
mkdirSync(WORK, { recursive: true });

/** esbuild as already installed for the extension or the web app (no dependency of its own). */
export function esbuild() {
  for (const pkg of ['extension', 'web']) {
    const at = join(ROOT, pkg, 'package.json');
    try {
      return createRequire(at)('esbuild');
    } catch {
      /* try the next package */
    }
  }
  throw new Error('esbuild not found: run npm install in extension/ or web/ first');
}

/** Bundle a TypeScript entry point to ESM in the work folder and import it. */
export async function loadTs(name, entry, plugins = []) {
  const outfile = join(WORK, `${name}-${process.pid}.mjs`);
  await esbuild().build({
    entryPoints: [join(ROOT, entry)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    logLevel: 'error',
    alias: { '@core': join(ROOT, 'core/src') },
    plugins,
  });
  return import(pathToFileURL(outfile).href);
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = (xs) => xs[Math.floor(next() * xs.length)];
  return next;
}

export const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** Median, nearest-rank p95, max and min. */
export function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const n = s.length;
  const median = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  return { median: round(median), p95: round(s[Math.ceil(n * 0.95) - 1]), max: round(s[n - 1]), min: round(s[0]) };
}

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trimEnd();
  } catch {
    return '';
  }
};

export function environment() {
  const changed = git('status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.slice(3));
  return {
    commit: git('rev-parse', 'HEAD') || null,
    uncommittedChanges: changed.length > 0,
    uncommittedFilesOutsideBenchmarks: changed.filter((f) => !f.startsWith('benchmarks/')).length,
    node: process.version,
    cpu: os.cpus()[0]?.model ?? null,
    cpuCount: os.cpus().length,
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    loadAverage: os.loadavg().map((x) => round(x, 2)),
  };
}

export function resultsFile() {
  if (process.env.BENCH_RESULTS) return resolve(process.env.BENCH_RESULTS);
  const date = new Date().toISOString().slice(0, 10);
  return join(ROOT, 'benchmarks', 'results', `${date}-${git('rev-parse', '--short', 'HEAD') || 'nogit'}.json`);
}

/** Write one section of the results file, keeping the sections other scripts wrote. */
export function saveSection(name, section) {
  const file = resultsFile();
  mkdirSync(dirname(file), { recursive: true });
  const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { schema: 1, sections: {} };
  data.sections[name] = { recordedAt: new Date().toISOString(), ...section };
  writeFileSync(`${file}.tmp`, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  console.log(`\nSaved section "${name}" to ${file}`);
}
