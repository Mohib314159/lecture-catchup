// Records the two product videos from the built extension, using synthetic data on simulated pages.
//
//   EXT_DIR=<built extension> OUT=<folder> node scripts/record-demo.mjs
//
// Optional: CUT=landscape|vertical (one cut only), KEEP=1 (keep the captured frames),
// REUSE=1 (with KEEP from an earlier run: only re-edit and re-encode), CHROME_PATH,
// STILLS=4,20 (draw only the frames at those seconds, no video: for checking an edit quickly).
// Needs: extension dependencies installed (esbuild), web dependencies (fonts), ffmpeg, Playwright's Chromium.
// Nothing here contacts Warwick, Echo360, Moodle or ChatGPT: all of them are blocked or simulated.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureCut } from './demo-video/capture.mjs';
import { compose } from './demo-video/compose.mjs';
import { film } from './demo-video/film.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const extDir = resolve(process.env.EXT_DIR || join(root, 'extension', 'dist'));
const out = resolve(process.env.OUT || join(tmpdir(), 'catch-up-demo'));
const framesDir = join(out, 'frames');

if (!existsSync(join(extDir, 'app', 'index.html'))) {
  console.error(`${extDir}/app/index.html missing: build the web app, then the extension, first (see docs/DEMO_VIDEO.md)`);
  process.exit(2);
}
mkdirSync(framesDir, { recursive: true });

const esbuild = createRequire(join(root, 'extension', 'package.json'))('esbuild');
const demoBundle = join(framesDir, 'demo.mjs');
await esbuild.build({ entryPoints: [join(root, 'core', 'src', 'demo.ts')], bundle: true, format: 'esm', platform: 'node', outfile: demoBundle, logLevel: 'error' });
const demo = await import(pathToFileURL(demoBundle).href);

const log = (m) => console.log(m);
const results = [];
for (const cut of process.env.CUT ? [process.env.CUT] : ['landscape', 'vertical']) {
  const saved = join(framesDir, `scenes-${cut}.json`);
  let recording;
  if (process.env.REUSE && existsSync(saved)) recording = JSON.parse(readFileSync(saved, 'utf8'));
  else {
    log(`${cut}: recording the product...`);
    const capture = () => captureCut({ cut, root, extDir, outDir: framesDir, demo, log });
    // A headless browser now and then refuses the clipboard write (the app then says "Copying was blocked").
    // The film needs the copied card, so record again, at most twice more, and say why.
    const again = (left) => (e) => {
      if (!left) throw e;
      log(`${cut}: ${e.message.split('\n')[0]} Recording again.`);
      return capture().catch(again(left - 1));
    };
    recording = await capture().catch(again(2));
    writeFileSync(saved, JSON.stringify(recording));
  }
  const { shots, posterAt } = film(cut, recording);
  // Frame paths are relative to the drawing page, which sits next to them.
  const video = join(out, `catch-up-demo-${cut}.mp4`);
  const poster = join(out, `catch-up-demo-${cut}-poster.jpg`);
  log(`${cut}: drawing and encoding...`);
  const stills = process.env.STILLS?.split(',').map(Number);
  const seconds = await compose({ cut, shots, framesDir, root, out: video, poster, posterAt, stills, log });
  if (stills) console.log(`${cut}: the film would be ${seconds.toFixed(1)} s`);
  else results.push({ video, poster, seconds });
}

for (const r of results) {
  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,pix_fmt,r_frame_rate:format=duration', '-of', 'default=nw=1', r.video]).toString().trim().replace(/\n/g, ' ');
  console.log(`\n${r.video}\n  ${(statSync(r.video).size / 1e6).toFixed(2)} MB  ${probe}\n${r.poster}`);
}
if (!process.env.KEEP) rmSync(framesDir, { recursive: true, force: true });
