/** The original look's pictures: a night sky with one star for every lecture, and not much said. */
import { block, clip, DISPLAY, seeded, setFont, wrap, fitPx, type Ctx, type Size, type TextStyle } from '../draw';
import { ADDRESS, type DamageFacts } from '../types';
import { hours, plural } from '../words';

const INK = '#eceef5';
const SOFT = '#aab1c2';
const QUIET = '#8c94a9';
const ACCENT = '#a99dff';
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

function night(c: Ctx, { w, h }: Size) {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0a0c13');
  g.addColorStop(0.7, '#10152a');
  g.addColorStop(1, '#171c36');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = QUIET;
  setFont(c, 29, plain);
  c.fillText('Estimated by Catch-up', M, h - 60);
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
  const base = h - 296 - need;

  const sky = { x: M, y: M + 6, w: wide, h: base - 130 - M };
  const mods = d.modules?.filter((m) => m.left > 0) ?? [];
  let first: Star;
  if (mods.length) first = constellations(c, mods, sky, f.lectures, rnd)[0];
  else {
    const stars = scatter(f.lectures, sky, rnd);
    // The one to start with sits where its words have room beside it.
    const want = { x: sky.x + sky.w * 0.42, y: sky.y + sky.h * 0.58 };
    first = stars.reduce((a, b) => ((a.x - want.x) ** 2 + (a.y - want.y) ** 2 <= (b.x - want.x) ** 2 + (b.y - want.y) ** 2 ? a : b));
    setFont(c, 34, plain);
    const clear = { x0: first.x - 26, x1: first.x + 60 + c.measureText('start with this one').width, y0: first.y - 34, y1: first.y + 34 };
    for (const s of stars) {
      if (s === first) continue;
      // Words are never written over a star: one in the way moves up.
      if (s.x > clear.x0 && s.x < clear.x1 && s.y > clear.y0 && s.y < clear.y1) s.y = clear.y0 - 12;
      star(c, s, starSize(f.lectures, rnd), INK, 0.5 + rnd() * 0.5);
    }
    star(c, first, 11, ACCENT, 1);
    c.fillStyle = ACCENT;
    c.fillText('start with this one', first.x + 34, first.y + 11);
  }

  c.fillStyle = INK;
  const text = `${plural(f.lectures, 'lecture')} behind.`;
  setFont(c, fitPx(c, text, wide, bold, 92), bold);
  c.fillText(text, M, base);
  c.fillStyle = SOFT;
  setFont(c, 41, plain);
  c.fillText(`About ${hours(f.studyMin)} of work.`, M, base + 74);
  c.fillText(f.caughtUp ? `All gone by ${f.caughtUp}, in theory.` : 'No end date yet.', M, base + 128);
  setFont(c, 31, plain);
  c.fillStyle = QUIET;
  let y = base + 188;
  extra.forEach((l, i) => {
    block(c, l, M, y, wide, 42, 2);
    y += rows[i] * 42;
  });
}
