// Turns a list of shots into an mp4. A page in Chromium draws every frame (screenshot, camera crop,
// cursor, click ring, caption, labels) at the exact output size; ffmpeg encodes the frames.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { drawPage } from './page.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

export const FPS = 30;
export const LAYOUT = {
  landscape: { w: 1920, h: 1080, stage: { x: 40, y: 22, w: 1840, h: 902 }, caption: { x: 40, y: 940, w: 1840, h: 124, size: 56 }, tag: { right: 44, bottom: 14 } },
  // Phone video apps put controls over the top and bottom 12% (230 px), so caption, label and picture
  // all sit between y 230 and 1690. The picture is edge to edge and 65% of the height.
  vertical: { w: 1080, h: 1920, stage: { x: 0, y: 440, w: 1080, h: 1250 }, caption: { x: 50, y: 232, w: 980, h: 156, size: 62 }, tag: { right: 20, top: 392 } },
};

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const lerp = (a, b, k) => a + (b - a) * k;

/** Grow a wanted rectangle to the stage's shape and keep it on the source picture. */
export function fit(r, view, stage) {
  const aspect = stage.w / stage.h;
  let { x, y, w, h } = r;
  if (w / h < aspect) {
    x -= (h * aspect - w) / 2;
    w = h * aspect;
  } else {
    y -= (w / aspect - h) / 2;
    h = w / aspect;
  }
  const place = (p, size, max) => (size >= max ? (max - size) / 2 : Math.min(Math.max(p, 0), max - size));
  return { x: place(x, w, view.width), y: place(y, h, view.height), w, h };
}

function cursorAt(path, t) {
  if (!path?.length) return null;
  if (t < path[0].t) return path[0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    if (t <= b.t) {
      const k = ease((t - a.t) / (b.t - a.t || 1));
      return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) };
    }
  }
  return path[path.length - 1];
}

/** What the drawing page shows at local time t of a shot. */
function frameState(shot, t, layout, captionAge, captionLeft) {
  const s = {
    kind: shot.kind,
    caption: shot.caption ?? '',
    captionAlpha: Math.min(ease(captionAge / 0.22), ease(captionLeft / 0.16)),
    tag: shot.tag ?? '',
  };
  if (shot.kind !== 'app') {
    s.t = Math.round((shot.from ?? 0) * 1000 + t * 1000) / 1000;
    return s;
  }
  const { view, frames } = shot.src;
  let file = frames ? frames[0].file : shot.src.file;
  if (frames) for (const f of frames) if (f.at <= t * (shot.rate ?? 1)) file = f.file;
  const stage = layout.stage;
  const [a, b = a] = shot.cam;
  // A `loose` rectangle is not grown to the stage's shape: the card takes the rectangle's shape instead,
  // so one panel or line can be shown large with nothing half-cut beside it.
  const shape = (rect) => (rect.loose ? rect : fit(rect, view, stage));
  const ra = shape(a);
  const rb = shape(b);
  const [m0, m1] = shot.move ?? [0.25, Math.max(1, shot.d * 0.65)];
  const k = ease((t - m0) / (m1 - m0));
  const r = { x: lerp(ra.x, rb.x, k), y: lerp(ra.y, rb.y, k), w: lerp(ra.w, rb.w, k), h: lerp(ra.h, rb.h, k) };
  const scale = Math.min(stage.w / r.w, stage.h / r.h);
  const ox = stage.x + (stage.w - r.w * scale) / 2;
  const oy = stage.y + (stage.h - r.h * scale) / 2;
  // The visible part of the source decides the card's size, so a whole page sits centred with no bars.
  const vx0 = Math.max(0, r.x);
  const vy0 = Math.max(0, r.y);
  const vx1 = Math.min(view.width, r.x + r.w);
  const vy1 = Math.min(view.height, r.y + r.h);
  const card = { x: ox + (vx0 - r.x) * scale, y: oy + (vy0 - r.y) * scale, w: (vx1 - vx0) * scale, h: (vy1 - vy0) * scale };
  s.file = file;
  s.card = card;
  s.img = { x: -vx0 * scale, y: -vy0 * scale, w: view.width * scale, h: view.height * scale };
  const toScreen = (p) => ({ x: ox + (p.x - r.x) * scale, y: oy + (p.y - r.y) * scale });
  const c = cursorAt(shot.cursor, t);
  if (c) s.cursor = toScreen(c);
  if (shot.click !== undefined && c && t >= shot.click && t < shot.click + 0.4) s.ring = { ...toScreen(cursorAt(shot.cursor, shot.click)), k: (t - shot.click) / 0.4 };
  return s;
}

/** With `stills` (times in seconds) only those frames are drawn, as JPEGs beside `out`, and no video. */
export async function compose({ cut, shots, framesDir, root, out, poster, posterAt, stills, log = () => {} }) {
  const layout = LAYOUT[cut];
  const html = join(framesDir, `draw-${cut}.html`);
  writeFileSync(html, drawPage(cut, layout, root));
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    const page = await browser.newPage({ viewport: { width: layout.w, height: layout.h } });
    await page.goto(pathToFileURL(html).href);
    await page.evaluate(() => document.fonts.load('700 40px Jakarta'));

    const total = shots.reduce((a, s) => a + s.d, 0);
    const count = Math.round(total * FPS);
    const starts = [];
    shots.reduce((a, s) => (starts.push(a), a + s.d), 0);
    // A caption may run over several shots: it fades once at its start and once at its end.
    const runStart = shots.map((s, i) => {
      let j = i;
      while (j > 0 && shots[j - 1].caption === s.caption) j--;
      return starts[j];
    });
    const runEnd = shots.map((s, i) => {
      let j = i;
      while (j < shots.length - 1 && shots[j + 1].caption === s.caption) j++;
      return starts[j] + shots[j].d;
    });

    const stateAt = (t) => {
      let i = 0;
      while (i < shots.length - 1 && t >= starts[i] + shots[i].d - 1e-6) i++;
      return frameState(shots[i], t - starts[i], layout, t - runStart[i] + 1 / FPS, runEnd[i] - t);
    };
    if (stills) {
      for (const t of stills) {
        await page.evaluate((s) => window.draw(s), stateAt(t));
        const file = out.replace(/\.mp4$/, `-at-${t}s.jpg`);
        writeFileSync(file, await page.screenshot({ type: 'jpeg', quality: 96 }));
        log(file);
      }
      return total;
    }

    const ffmpeg = spawn(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', out],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    );
    const closed = new Promise((res, rej) => {
      ffmpeg.on('error', rej);
      ffmpeg.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg exited ${c}`))));
    });

    let last = '';
    let buf;
    for (let f = 0; f < count; f++) {
      const state = stateAt(f / FPS);
      const key = JSON.stringify(state);
      if (key !== last) {
        await page.evaluate((s) => window.draw(s), state);
        buf = await page.screenshot({ type: 'jpeg', quality: 96 });
        last = key;
      }
      if (!ffmpeg.stdin.write(buf)) await new Promise((r) => ffmpeg.stdin.once('drain', r));
      if (poster && f === Math.round(posterAt * FPS)) writeFileSync(poster, buf);
    }
    ffmpeg.stdin.end();
    await closed;
    log(`${cut}: ${count} frames, ${total.toFixed(1)} s`);
    return total;
  } finally {
    await browser.close();
  }
}
