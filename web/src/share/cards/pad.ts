/** The tear-off pad's pictures: one sheet of paper for every lecture, in a pile. */
import { ALBERT, BESLEY, block, clip, fitPx, seeded, setFont, wrap, type Ctx, type Size, type TextStyle } from '../draw';
import { drawFace, drawStacks } from '../stacks';
import { ADDRESS, type ComebackFacts, type DamageFacts, type RecapFacts } from '../types';
import { countedBy, fellTo, hours, recapNotes } from '../words';

const PAGE = '#f5f3ee';
const INK = '#1c1a17';
const SOFT = '#5f5a52';
/** Paper colours: the pad's own, picked so that neighbours never look alike. */
const PAPERS = ['#BB91FF', '#FFB52E', '#6A94F7', '#F58FBB', '#FF7F6B', '#6EC1F2', '#DDB397'];
const M = 72;

const slab: TextStyle = { family: BESLEY, weight: 900, track: -0.022 };
const bold: TextStyle = { family: ALBERT, weight: 700 };
const plain: TextStyle = { family: ALBERT, weight: 500 };

export interface Batch {
  n: number;
  color: string;
}

/** Colours for `n` sheets: runs of one colour, the way handouts pile up. The runs mean nothing. */
export function batches(n: number, seed: number): Batch[] {
  const rnd = seeded(seed);
  const out: Batch[] = [];
  let k = Math.floor(rnd() * PAPERS.length);
  for (let left = n; left > 0; ) {
    const take = Math.min(left, Math.max(1, Math.round(n / 14 + rnd() * (n / 9))));
    out.push({ n: take, color: PAPERS[k % PAPERS.length] });
    k += 1 + Math.floor(rnd() * 3);
    left -= take;
  }
  return out;
}

export interface Pile {
  /** The y of the top sheet, and how far the pile has slid sideways by then. */
  top: number;
  slide: number;
  /** The middle of each batch. */
  middles: number[];
}

/** Every sheet seen edge on, from the bottom up, never thicker than a pad's. */
export function pile(c: Ctx, all: Batch[], x: number, bottom: number, w: number, room: number, seed: number, thick = 34): Pile {
  const rnd = seeded(seed + 7);
  const n = all.reduce((a, b) => a + b.n, 0);
  const t = Math.min(thick, room / Math.max(1, n));
  const line = Math.min(2, t * 0.22);
  const middles: number[] = [];
  let slide = 0;
  let i = 0;
  for (const b of all) {
    middles.push(bottom - (i + b.n / 2) * t);
    for (let k = 0; k < b.n; k++, i++) {
      const at = i / Math.max(10, n);
      slide = Math.sin(at * 5.2) * 24 * Math.min(1, n / 20) + at * 14;
      const jut = (rnd() - 0.5) * (rnd() > 0.9 ? 44 : 14);
      const y = bottom - (i + 1) * t;
      c.fillStyle = b.color;
      c.fillRect(x + slide + jut, y, w, t + 0.5);
      c.fillStyle = 'rgb(28 26 23 / 0.32)';
      c.fillRect(x + slide + jut, y + t - line, w, line);
    }
  }
  return { top: bottom - n * t, slide, middles };
}

function page(c: Ctx, { w, h }: Size, by = 'Estimated by Catch-up') {
  c.fillStyle = PAGE;
  c.fillRect(0, 0, w, h);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = SOFT;
  setFont(c, fitPx(c, `${by} __ ${ADDRESS}`, w - 2 * M, plain, 29), plain);
  c.fillText(by, M, h - 56);
  c.textAlign = 'right';
  c.fillText(ADDRESS, w - M, h - 56);
  c.textAlign = 'left';
}

/** The top sheet, still on its pad and a little crooked. `inside` writes on it, from its own top left corner. */
function topSheet(c: Ctx, x: number, bottom: number, w: number, h: number, color: string, tilt: number, inside: () => void) {
  c.save();
  c.translate(x + w / 2, bottom);
  c.rotate((tilt * Math.PI) / 180);
  c.translate(-w / 2, -h);
  c.fillStyle = color;
  c.fillRect(0, 54, w, h - 54);
  c.fillStyle = INK;
  c.beginPath();
  c.roundRect(0, 0, w, 58, [12, 12, 0, 0]);
  c.fill();
  c.fillStyle = PAGE;
  for (let i = 0; i < 13; i++) {
    c.beginPath();
    c.arc((w / 13) * (i + 0.5), 29, 15, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = 'rgb(28 26 23 / 0.55)';
  for (let i = 8; i < w - 4; i += 14) c.fillRect(i, 60, 6, 6);
  c.fillStyle = INK;
  inside();
  c.restore();
}

/** The pile, to scale. With module names on, each module is its own batch with its name beside it. */
export function damage(c: Ctx, size: Size, f: DamageFacts) {
  const { w, h } = size;
  page(c, size);
  const wide = w - 2 * M;
  const d = f.details;
  const who = [d.name, d.university].filter(Boolean).join(', ');
  const due = d.deadlines?.length ? `Next due: ${d.deadlines.join(', ')}` : '';
  setFont(c, 31, plain);
  const dueRows = due ? Math.min(2, wrap(c, due, wide).length) : 0;

  const foot = h - 304 - (dueRows ? dueRows * 42 + 10 : 0);
  const sheetH = 352;
  const mods = d.modules?.filter((m) => m.left > 0) ?? [];
  const all = mods.length ? mods.map((m, i) => ({ n: m.left, color: PAPERS[i % PAPERS.length] })) : batches(f.lectures, f.lectures);
  const labels = mods.length ? 330 : 0;
  const p = pile(c, all, M + 14, foot, wide - 44 - labels, foot - sheetH - 64, f.lectures);

  if (labels) {
    // Names keep a line each even when a module's batch is thinner than its name.
    const lead = 44;
    const ys = p.middles.map((m) => m + 11);
    for (let i = 1; i < ys.length; i++) ys[i] = Math.min(ys[i], ys[i - 1] - lead);
    c.fillStyle = INK;
    mods.forEach((m, i) => {
      if (ys[i] < p.top + 24) return;
      const x = w - M - labels + 36;
      setFont(c, 34, bold);
      const n = String(m.left);
      const nw = c.measureText(n).width;
      c.fillText(n, x, ys[i]);
      setFont(c, 34, plain);
      c.fillText(clip(c, m.label, labels - 36 - nw - 12), x + nw + 12, ys[i]);
    });
  }

  const sw = wide - 8;
  topSheet(c, M + 4 + p.slide * 0.3, p.top + 12, sw, sheetH, PAPERS[1], -1.4, () => {
    setFont(c, 38, bold);
    c.fillText(clip(c, who || 'Lectures I said I\u2019d watch later', sw - 72), 36, 122);
    const text = `${f.lectures} behind`;
    const px = fitPx(c, text, sw - 66, slab, 250);
    setFont(c, px, slab);
    c.fillText(text, 36 - px * 0.03, sheetH - 54);
  });

  c.fillStyle = INK;
  setFont(c, 44, bold);
  c.fillText('One sheet per lecture. To scale.', M, foot + 76);
  c.fillStyle = SOFT;
  setFont(c, 39, plain);
  c.fillText(`About ${hours(f.studyMin)} of work.`, M, foot + 134);
  c.fillText(f.caughtUp ? `Down to nothing by ${f.caughtUp}, in theory.` : 'No end date yet.', M, foot + 184);
  if (due) {
    setFont(c, 31, plain);
    block(c, due, M, foot + 236, wide, 42, 2);
  }
}

/** A few of the recorded days, evenly apart: the first, today, and whichever real ones fall nearest in between. */
export function pick<T extends { x: number }>(points: T[], most: number): T[] {
  const last = points[points.length - 1];
  const out = [points[0]];
  for (let i = 1; i < most - 1; i++) {
    const want = (last.x * i) / (most - 1);
    const p = points.reduce((a, b) => (Math.abs(b.x - want) < Math.abs(a.x - want) ? b : a));
    if (p.x - out[out.length - 1].x >= last.x / most / 1.5 && last.x - p.x >= last.x / most / 1.5) out.push(p);
  }
  return [...out, last];
}

/** The same pile on a few of the recorded days, going down, and the sheet it is down to. */
export function comeback(c: Ctx, size: Size, f: ComebackFacts) {
  const { w, h } = size;
  page(c, size, 'Counted by Catch-up');
  const wide = w - 2 * M;
  const who = [f.details.name, f.details.university].filter(Boolean).join(', ');
  const foot = h - 310;
  const days = pick(f.points, 4);
  const peak = Math.max(...days.map((p) => p.left));
  const sheetH = 330;
  topSheet(c, M + 4, 60 + sheetH, wide - 8, sheetH, PAPERS[1], -1.2, () => {
    setFont(c, 38, bold);
    c.fillText(clip(c, who || `It was ${f.then.left} on ${f.then.day}`, wide - 80), 36, 122);
    const text = f.now ? `${f.now} behind` : 'All watched';
    const px = fitPx(c, text, wide - 74, slab, 230);
    setFont(c, px, slab);
    c.fillText(text, 36 - px * 0.03, sheetH - 54);
  });

  const gap = 34;
  const pw = (wide - gap * (days.length - 1)) / days.length;
  const room = foot - (60 + sheetH) - 130;
  // One stack, so the sheets that are left keep their colours from pile to pile.
  const all = batches(peak, f.then.left);
  days.forEach((p, i) => {
    let left = p.left;
    const some = all.map((b) => ({ ...b, n: Math.min(b.n, Math.max(0, (left -= b.n) + b.n)) })).filter((b) => b.n > 0);
    const x = M + i * (pw + gap);
    const top = p.left ? pile(c, some, x, foot, pw - 14, (room * p.left) / peak, f.then.left, 30).top : foot;
    c.fillStyle = INK;
    setFont(c, 60, slab);
    c.fillText(String(p.left), x, top - 22);
    c.fillStyle = SOFT;
    setFont(c, fitPx(c, i === days.length - 1 ? 'Today' : p.day, pw, plain, 33), plain);
    c.fillText(i === days.length - 1 ? 'Today' : p.day, x, foot + 48);
  });

  c.fillStyle = INK;
  setFont(c, 44, bold);
  c.fillText('One sheet per lecture. To scale.', M, foot + 130);
  c.fillStyle = SOFT;
  setFont(c, 39, plain);
  c.fillText(`${f.watched} torn off, one at a time.`, M, foot + 186);
}

/** The blocks are paper too, on the top sheet. The rest is on the sheets under it. */
export function recap(c: Ctx, size: Size, f: RecapFacts) {
  const { w, h } = size;
  page(c, size, countedBy(f));
  const wide = w - 2 * M;
  const notes = recapNotes(f.details);
  setFont(c, 31, plain);
  const noteRows = notes.map((n) => Math.min(2, wrap(c, n, wide).length));
  const foot = h - 150 - (f.behind ? 66 : 0) - noteRows.reduce((a, b) => a + b, 0) * 42 - (notes.length ? 8 : 0);
  const each = 118;
  const sheetH = foot - 60 - each * f.items.length;
  // From the bottom up, so that each sheet lies on the one below it.
  for (let i = f.items.length - 1; i >= 0; i--) {
    const r = f.items[i];
    const inset = (i + 1) * 12;
    const y = 60 + sheetH + i * each;
    c.fillStyle = PAPERS[[1, 4, 2][i % 3]];
    c.fillRect(M + inset, y + 6, wide - 2 * inset, each - 6);
    c.fillStyle = INK;
    setFont(c, 66, slab);
    c.fillText(r.n, M + 48, y + 84);
    const x = M + 48 + c.measureText(r.n).width + 24;
    setFont(c, 40, bold);
    c.fillText(clip(c, r.label, w - M - inset - x - 24), x, y + 84);
  }
  topSheet(c, M, 60 + sheetH, wide, sheetH, '#ffffff', 0, () => {
    const inner = wide - 96;
    setFont(c, 40, bold);
    c.fillText(f.title, 48, 132);
    c.textAlign = 'right';
    setFont(c, 38, plain);
    c.fillText(f.dates, wide - 48, 132);
    c.textAlign = 'left';
    const longest = f.done.reduce((a, b) => (b.length > a.length ? b : a));
    const px = fitPx(c, longest, inner, slab, h / w > 1.5 ? 160 : 122);
    setFont(c, px, slab);
    f.done.forEach((l, i) => c.fillText(l, 46, 160 + px * (0.88 + i * 1.04)));
    const under = 160 + px * 1.04 * f.done.length + 140;
    const at = drawStacks(c, f, { x: 48, y: under, w: inner, h: sheetH - under }, (b, r) => {
      const fold = b.sheet ? Math.min(16, r.h * 0.6) : 0;
      c.fillStyle = PAPERS[(b.m + PAPERS.length) % PAPERS.length];
      c.beginPath();
      c.moveTo(r.x, r.y);
      c.lineTo(r.x + r.w - fold, r.y);
      c.lineTo(r.x + r.w, r.y + fold);
      c.lineTo(r.x + r.w, r.y + r.h);
      c.lineTo(r.x, r.y + r.h);
      c.fill();
    });
    if (at) drawFace(c, at, 100);
  });

  let y = foot + 62;
  if (f.behind) {
    c.fillStyle = INK;
    setFont(c, fitPx(c, fellTo(f.behind), wide, bold, 40), bold);
    c.fillText(fellTo(f.behind), M, y);
    y += 58;
  }
  c.fillStyle = SOFT;
  setFont(c, 31, plain);
  notes.forEach((n, i) => {
    block(c, n, M, y, wide, 42, 2);
    y += noteRows[i] * 42;
  });
}
