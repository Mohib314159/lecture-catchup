/** The original look's pictures: a star chart with one star for every lecture, and not much said. */
import { block, clip, DISPLAY, seeded, setFont, wrap, fitPx, type Ctx, type Size, type TextStyle } from '../draw';
import { drawFace, drawStacks } from '../stacks';
import { ADDRESS, type ComebackFacts, type DamageFacts, type RecapFacts } from '../types';
import { countedBy, fellTo, hours, plural, recapNotes } from '../words';

const INK = '#eceef5';
const SOFT = '#aab1c2';
const QUIET = '#8c94a9';
const ACCENT = '#a99dff';
/** The app's module colours, without the green one. */
const MODULES = ['#7c8cf8', '#c58cf8', '#f0889c', '#e8b34e', '#6ec1f2', '#d9a27a'];
const M = 80;

const bold: TextStyle = { family: DISPLAY, weight: 700, track: -0.03 };
const plain: TextStyle = { family: DISPLAY, weight: 500, track: -0.005 };

interface Star {
  x: number;
  y: number;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function night(c: Ctx, { w, h }: Size, by = 'Estimated by Catch-up') {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0a0c13');
  g.addColorStop(0.7, '#10152a');
  g.addColorStop(1, '#171c36');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = QUIET;
  setFont(c, fitPx(c, `${by} __ ${ADDRESS}`, w - 2 * M, plain, 29), plain);
  c.fillText(by, M, h - 60);
  c.textAlign = 'right';
  c.fillText(ADDRESS, w - M, h - 60);
  c.textAlign = 'left';
}

/** `n` places in a box, spread out the way stars look: uneven, but none on top of another. */
export function scatter(n: number, b: Box, rnd: () => number, taken: Star[] = []): Star[] {
  const out: Star[] = [];
  for (let i = 0; i < n; i++) {
    let best: Star = { x: 0, y: 0 };
    let far = -1;
    for (let k = 0; k < 5; k++) {
      const p = { x: b.x + rnd() * b.w, y: b.y + rnd() * b.h };
      let near = Infinity;
      for (const q of taken) near = Math.min(near, (p.x - q.x) ** 2 + (p.y - q.y) ** 2);
      for (const q of out) near = Math.min(near, (p.x - q.x) ** 2 + (p.y - q.y) ** 2);
      if (near > far) (far = near), (best = p);
    }
    out.push(best);
  }
  return out;
}

function star(c: Ctx, p: Star, r: number, color: string, alpha: number) {
  const glow = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4);
  glow.addColorStop(0, `${color}66`);
  glow.addColorStop(1, `${color}00`);
  c.globalAlpha = alpha;
  c.fillStyle = glow;
  c.fillRect(p.x - r * 4, p.y - r * 4, r * 8, r * 8);
  c.fillStyle = color;
  c.beginPath();
  c.arc(p.x, p.y, r, 0, Math.PI * 2);
  c.fill();
  c.globalAlpha = 1;
}

const starSize = (n: number, rnd: () => number) => (n > 160 ? 3.4 : n > 60 ? 4.4 : n > 20 ? 5.6 : 7) * (0.65 + rnd() ** 2 * 0.9);

/** The shortest set of lines joining all the stars of one module. */
function joined(stars: Star[]): [Star, Star][] {
  const lines: [Star, Star][] = [];
  const inside = new Set([0]);
  while (inside.size < stars.length) {
    let best: [number, number, number] = [0, 0, Infinity];
    for (const i of inside)
      stars.forEach((q, j) => {
        const d = inside.has(j) ? Infinity : (stars[i].x - q.x) ** 2 + (stars[i].y - q.y) ** 2;
        if (d < best[2]) best = [i, j, d];
      });
    lines.push([stars[best[0]], stars[best[1]]]);
    inside.add(best[1]);
  }
  return lines;
}

/** With module names on, each module is a constellation of its own. */
function constellations(c: Ctx, mods: { label: string; left: number }[], sky: Box, n: number, rnd: () => number): Star[] {
  const cols = mods.length > 3 ? 2 : 1;
  const rows = Math.ceil(mods.length / cols);
  const all: Star[] = [];
  mods.forEach((m, i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, mods.length - row * cols);
    const cw = sky.w / inRow;
    const ch = sky.h / rows;
    const cell = { x: sky.x + (i % cols) * cw, y: sky.y + row * ch, w: cw - 60, h: ch - 88 };
    const stars = scatter(m.left, cell, rnd);
    c.strokeStyle = 'rgb(169 157 255 / 0.34)';
    c.lineWidth = 1.6;
    for (const [a, b] of joined(stars)) {
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }
    for (const s of stars) star(c, s, starSize(n, rnd), INK, 0.6 + rnd() * 0.4);
    c.fillStyle = SOFT;
    setFont(c, 31, plain);
    c.fillText(clip(c, `${m.label} ${m.left}`, cell.w), cell.x, cell.y + cell.h + 50);
    all.push(...stars);
  });
  return all;
}

/** A constellation in the shape of a recording nobody has started: the screen, the play button, and the bar with its
 *  handle still at the beginning. In a box 1 wide and 0.7 high, in the order the stars are handed out. */
const PLAYER: [number, number][] = [
  [0.1, 0.585], // the handle
  [0.41, 0.17], [0.41, 0.43], [0.63, 0.3], // play
  [0.9, 0.57], // the end of the bar
  [0.015, 0.02], [0.985, 0], [1, 0.69], [0, 0.7], // the screen
];
const PLAYER_LINES: [number, number][] = [[0, 4], [1, 2], [2, 3], [3, 1], [5, 6], [6, 7], [7, 8], [8, 5]];

function player(c: Ctx, sky: Box, n: number, rnd: () => number) {
  const w = Math.min(sky.w * 0.86, sky.h / 0.86);
  const x = sky.x + (sky.w - w) / 2;
  const y = sky.y + (sky.h - w * 0.7) / 2;
  const at = PLAYER.slice(0, n).map(([a, b]) => ({ x: x + a * w, y: y + b * w }));
  c.strokeStyle = 'rgb(169 157 255 / 0.5)';
  c.lineWidth = 2.6;
  for (const [i, j] of PLAYER_LINES) {
    if (i >= at.length || j >= at.length) continue;
    c.beginPath();
    c.moveTo(at[i].x, at[i].y);
    c.lineTo(at[j].x, at[j].y);
    c.stroke();
  }
  // The other lectures are the rest of the sky.
  for (const s of scatter(n - at.length, sky, rnd, at)) star(c, s, starSize(n, rnd) * 0.8, INK, 0.35 + rnd() * 0.45);
  at.forEach((p, i) => star(c, p, i ? 8.5 : 13, i ? INK : ACCENT, 1));
}

/** Like the bear: there is a small one and a large one. */
export const constellation = (lectures: number) => (lectures < 15 ? 'Backlog Minor' : 'Backlog Major');

export function damage(c: Ctx, size: Size, f: DamageFacts) {
  const { w, h } = size;
  night(c, size);
  const wide = w - 2 * M;
  const d = f.details;
  const rnd = seeded(f.lectures);
  const extra = [[d.name, d.university].filter(Boolean).join(', '), d.deadlines?.length ? `Next due: ${d.deadlines.join(', ')}` : ''].filter(Boolean);
  setFont(c, 31, plain);
  const rows = extra.map((l) => Math.min(2, wrap(c, l, wide).length));
  const need = rows.reduce((a, b) => a + b, 0) * 42 + (rows.length ? 12 : 0);
  const base = h - 344 - need;

  const sky = { x: M, y: M + 6, w: wide, h: base - 150 - M };
  const mods = d.modules?.filter((m) => m.left > 0) ?? [];
  if (mods.length) constellations(c, mods, sky, f.lectures, rnd);
  else player(c, sky, f.lectures, rnd);

  c.fillStyle = INK;
  const name = constellation(f.lectures);
  setFont(c, fitPx(c, name, wide, bold, 132), bold);
  c.fillText(name, M - 4, base);
  setFont(c, 50, { ...plain, weight: 700, track: -0.02 });
  c.fillText(`${plural(f.lectures, 'lecture')}. Best viewed at 2\u00d7.`, M, base + 82);
  c.fillStyle = SOFT;
  setFont(c, 38, plain);
  c.fillText(`About ${hours(f.studyMin)} of work.`, M, base + 144);
  c.fillText(f.caughtUp ? `All gone by ${f.caughtUp}, in theory.` : 'No end date yet.', M, base + 194);
  setFont(c, 31, plain);
  c.fillStyle = QUIET;
  let y = base + 250;
  extra.forEach((l, i) => {
    block(c, l, M, y, wide, 42, 2);
    y += rows[i] * 42;
  });
}

/** The same sky later on: a small ring for every star that has gone out. */
export function comeback(c: Ctx, size: Size, f: ComebackFacts) {
  const { w, h } = size;
  night(c, size, 'Counted by Catch-up');
  const wide = w - 2 * M;
  const who = [f.details.name, f.details.university].filter(Boolean).join(', ');
  const base = h - 330 - (who ? 48 : 0);
  const rnd = seeded(f.then.left);
  const sky = { x: M, y: M + 6, w: wide, h: base - 160 - M };
  const all = scatter(f.then.left, sky, rnd);
  all.forEach((s, i) => {
    if (i < f.now) return star(c, s, starSize(f.then.left, rnd) * 1.5, INK, 0.75 + rnd() * 0.25);
    c.strokeStyle = 'rgb(169 157 255 / 0.42)';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(s.x, s.y, f.then.left > 100 ? 6 : 8, 0, Math.PI * 2);
    c.stroke();
  });
  const was = constellation(f.then.left);
  const is = f.now ? constellation(f.now) : 'Clear sky';
  c.fillStyle = INK;
  setFont(c, fitPx(c, is, wide, bold, 132), bold);
  c.fillText(is, M - 4, base);
  setFont(c, 50, { ...plain, weight: 700, track: -0.02 });
  c.fillText(is === was ? 'Fading. It turns out watching helps.' : `Formerly ${was}.`, M, base + 82);
  c.fillStyle = SOFT;
  setFont(c, 38, plain);
  c.fillText(`${plural(f.then.left, 'lecture')} on ${f.then.day}.`, M, base + 144);
  c.fillText(f.now ? `${f.now} still visible today.` : 'None today.', M, base + 194);
  c.fillStyle = QUIET;
  setFont(c, 31, plain);
  if (who) c.fillText(clip(c, who, wide), M, base + 250);
}

/** The blocks under the night sky, each in its module's colour. */
export function recap(c: Ctx, size: Size, f: RecapFacts) {
  const { w, h } = size;
  night(c, size, countedBy(f));
  const wide = w - 2 * M;
  const notes = recapNotes(f.details);
  setFont(c, 31, plain);
  const noteRows = notes.map((n) => Math.min(2, wrap(c, n, wide).length));
  const row = 66;
  const base = h - 200 - (f.items.length + (f.behind ? 1 : 0)) * row - noteRows.reduce((a, b) => a + b, 0) * 42;

  const rnd = seeded(f.stacks.length * 7 + f.items.length);
  for (const s of scatter(110, { x: 0, y: 0, w, h: base }, rnd)) star(c, s, 1.4 + rnd() * 1.6, INK, 0.16 + rnd() * 0.24);

  c.fillStyle = SOFT;
  setFont(c, 40, plain);
  c.fillText(f.title, M, M + 40);
  c.textAlign = 'right';
  c.fillText(f.dates, w - M, M + 40);
  c.textAlign = 'left';
  c.fillStyle = INK;
  const longest = f.done.reduce((a, b) => (b.length > a.length ? b : a));
  const px = fitPx(c, longest, wide, bold, h / w > 1.5 ? 170 : 128);
  setFont(c, px, bold);
  f.done.forEach((l, i) => c.fillText(l, M - px * 0.05, M + 76 + px * (0.86 + i * 1.04)));

  const under = M + 76 + px * 1.04 * f.done.length + 140;
  const at = drawStacks(c, f, { x: M, y: under, w: wide, h: base - under }, (b, r) => {
    const color = MODULES[(b.m + MODULES.length) % MODULES.length];
    c.beginPath();
    c.roundRect(r.x, r.y, r.w, r.h, Math.min(8, r.h / 3));
    c.globalAlpha = b.sheet ? 1 : 0.42;
    c.fillStyle = c.strokeStyle = color;
    c.lineWidth = 3;
    if (b.sheet && r.h > 12) c.stroke();
    else c.fill();
    c.globalAlpha = 1;
  });
  if (at) drawFace(c, at, 100);
  c.fillStyle = 'rgb(236 238 245 / 0.35)';
  c.fillRect(M, base + 4, wide, 2);

  let y = base + 12 + row;
  for (const r of f.items) {
    c.fillStyle = INK;
    setFont(c, 44, bold);
    c.fillText(r.n, M, y);
    const x = c.measureText(r.n).width + 16;
    c.fillStyle = SOFT;
    setFont(c, 38, plain);
    c.fillText(clip(c, r.label, wide - x), M + x, y);
    y += row;
  }
  c.fillStyle = SOFT;
  if (f.behind) {
    setFont(c, 38, plain);
    c.fillText(clip(c, fellTo(f.behind), wide), M, y);
    y += row;
  }
  c.fillStyle = QUIET;
  setFont(c, 31, plain);
  notes.forEach((n, i) => {
    block(c, n, M, y - 8, wide, 42, 2);
    y += noteRows[i] * 42;
  });
}
