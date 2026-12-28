/** The band's pictures: near-black and purple, and one huge thing. */
import { block, clip, DISPLAY, fitPx, setFont, wrap, type Ctx, type Size, type TextStyle } from '../draw';
import { drawFace, drawStacks } from '../stacks';
import { ADDRESS, type ComebackFacts, type DamageFacts, type Details, type RecapFacts } from '../types';
import { countedBy, fellTo, hours, plural, recapNotes } from '../words';

export const PURPLE = '#bb91ff';
export const BLACK = '#141517';
export const INK = '#120c1c';
export const SOFT = '#a2a4a8';
export const WHITE = '#f2f2f0';
export const M = 72;

export const heavy: TextStyle = { family: DISPLAY, weight: 800, track: -0.045 };
export const bold: TextStyle = { family: DISPLAY, weight: 700, track: -0.02 };
export const plain: TextStyle = { family: DISPLAY, weight: 500, track: -0.01 };

/** The purple above, the near-black strip below, and the small print. Returns where the strip starts. */
export function frame(c: Ctx, { w, h }: Size, strip: number, address = ADDRESS, by = 'Estimated by Catch-up'): number {
  c.fillStyle = BLACK;
  c.fillRect(0, 0, w, h);
  c.fillStyle = PURPLE;
  c.fillRect(0, 0, w, h - strip);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = SOFT;
  setFont(c, fitPx(c, `${by} __ ${address}`, w - 2 * M, plain, 29), plain); // one line, however long the address
  c.fillText(by, M, h - 58);
  c.textAlign = 'right';
  c.fillText(address, w - M, h - 58);
  c.textAlign = 'left';
  return h - strip;
}

export function detailLines(d: Details): string[] {
  const out: string[] = [];
  const who = [d.name, d.university].filter(Boolean).join(', ');
  if (who) out.push(who);
  if (d.modules?.length) out.push(d.modules.map((m) => `${m.label} ${m.left}`).join(', '));
  if (d.deadlines?.length) out.push(`Next due: ${d.deadlines.join(', ')}`);
  return out;
}

/** Switched-on details in small type, each on at most two lines. Returns the height they need, or draws them. */
export function details(c: Ctx, lines: string[], y: number, width: number, draw = true): number {
  setFont(c, 31, plain);
  c.fillStyle = SOFT;
  let n = 0;
  for (const l of lines) {
    const rows = Math.min(2, wrap(c, l, width).length);
    if (draw) block(c, l, M, y + n * 42, width, 42, 2);
    n += rows;
  }
  return n * 42;
}

/** What was said, and how many times. */
export function damage(c: Ctx, size: Size, f: DamageFacts) {
  const { w, h } = size;
  const wide = w - 2 * M;
  const extra = detailLines(f.details);
  const need = extra.length ? details(c, extra, 0, wide, false) + 14 : 0;
  const top = frame(c, size, 356 + need);

  // The quote takes one line on the short picture, with its mark out in the margin, and three on the tall one.
  c.fillStyle = INK;
  const tall = h / w > 1.5 && !need;
  let after = M;
  if (tall) {
    const lines = ['\u201cI\u2019ll', 'watch the', 'recording.\u201d'];
    const px = Math.min(...lines.map((l) => fitPx(c, l, wide, heavy, 172)));
    setFont(c, px, heavy);
    lines.forEach((l, i) => c.fillText(l, M, (after = M + px * (0.85 + i * 1.06))));
    after += px * 0.35;
  } else {
    const quote = 'I\u2019ll watch the recording.\u201d';
    const px = fitPx(c, quote, wide, bold, 80);
    setFont(c, px, bold);
    after = M + px * 0.9;
    c.fillText('\u201c', M - c.measureText('\u201c').width, after);
    c.fillText(quote, M, after);
    after += px * 0.38;
  }

  const n = String(f.lectures);
  const free = top - after;
  const px = fitPx(c, `\u00d7${n}`, w - M * 1.5, heavy, (free - 90) / 0.72);
  setFont(c, px, heavy);
  const base = top - (free - px * 0.72) / 2 + (tall ? 0 : px * 0.02);
  const x = M * 0.75 - px * 0.05;
  c.fillText('\u00d7', x, base - px * 0.055); // level with the middle of the figures
  c.fillText(n, x + c.measureText('\u00d7').width, base);

  c.fillStyle = WHITE;
  setFont(c, 54, bold);
  c.fillText(clip(c, `${plural(f.lectures, 'lecture')} behind`, wide), M, top + 98);
  c.fillStyle = SOFT;
  setFont(c, 41, plain);
  c.fillText(`About ${hours(f.studyMin)} of work.`, M, top + 164);
  c.fillText(f.caughtUp ? `Caught up ${f.caughtUp}, in theory.` : 'No end date yet.', M, top + 216);
  if (extra.length) details(c, extra, top + 272, wide);
}

/** The same sentence in the past tense. The near-black below falls the way the backlog did, one step for every change. */
export function comeback(c: Ctx, size: Size, f: ComebackFacts) {
  const { w, h } = size;
  const wide = w - 2 * M;
  const tall = h / w > 1.5;
  const extra = detailLines(f.details);
  const need = extra.length ? details(c, extra, 0, wide, false) + 14 : 0;
  const strip = 262 + need;
  const top = frame(c, size, strip, ADDRESS, 'Counted by Catch-up');

  c.fillStyle = INK;
  const quote = 'I watched the recording.\u201d';
  const qpx = fitPx(c, quote, wide, bold, 86);
  setFont(c, qpx, bold);
  c.fillText('\u201c', M - c.measureText('\u201c').width, M + qpx * 0.9);
  c.fillText(quote, M, M + qpx * 0.9);
  const n = `\u00d7${f.watched}`;
  const px = fitPx(c, n, w * 0.8, heavy, tall ? 480 : 330);
  setFont(c, px, heavy);
  const base = M + qpx * 1.3 + px * (tall ? 0.94 : 0.86);
  c.fillText(n, w - M * 0.7 - c.measureText(n).width, base);

  const peak = Math.max(...f.points.map((p) => p.left));
  const span = Math.max(1, f.points[f.points.length - 1].x);
  const high = top - base - (tall ? 90 : 60);
  const y = (left: number) => top - (left / peak) * high;
  const x = (d: number) => (d / span) * (w - 190); // today keeps a step wide enough to stand its number on
  c.fillStyle = BLACK;
  c.beginPath();
  c.moveTo(0, top + 2);
  f.points.forEach((p, i) => {
    c.lineTo(x(p.x), i ? y(f.points[i - 1].left) : y(p.left));
    c.lineTo(x(p.x), y(p.left));
  });
  c.lineTo(w, y(f.now));
  c.lineTo(w, top + 2);
  c.fill();
  setFont(c, 64, heavy);
  c.fillStyle = INK;
  c.textAlign = 'right';
  c.fillText(String(f.now), w - 44, y(f.now) - 20);
  c.textAlign = 'left';

  c.fillStyle = WHITE;
  setFont(c, fitPx(c, `${f.then.left} behind on ${f.then.day}.`, wide, bold, 58), bold);
  c.fillText(`${f.then.left} behind on ${f.then.day}.`, M, top + 62);
  c.fillText(f.now ? `${f.now} today.` : 'None today.', M, top + 132);
  if (extra.length) details(c, extra, top + 192, wide);
}

/** What was finished, standing on the near-black, and the rest in it. */
export function recap(c: Ctx, size: Size, f: RecapFacts) {
  const { w, h } = size;
  const wide = w - 2 * M;
  const extra = recapNotes(f.details);
  const need = extra.length ? details(c, extra, 0, wide, false) + 22 : 0;
  const row = 86;
  const strip = 150 + f.items.length * row + (f.behind ? 62 : 0) + need;
  const top = frame(c, size, strip, ADDRESS, countedBy(f));

  c.fillStyle = INK;
  setFont(c, 48, bold);
  c.fillText(f.title, M, M + 40);
  c.textAlign = 'right';
  setFont(c, fitPx(c, f.dates, wide * 0.6, plain, 40), plain);
  c.fillText(f.dates, w - M, M + 40);
  c.textAlign = 'left';

  const longest = f.done.reduce((a, b) => (b.length > a.length ? b : a));
  const px = fitPx(c, longest, wide, heavy, h / w > 1.5 ? 196 : 150);
  setFont(c, px, heavy);
  f.done.forEach((l, i) => c.fillText(l, M - px * 0.05, M + 80 + px * (0.86 + i)));
  const under = M + 80 + px * f.done.length + 150;
  const at = drawStacks(c, f, { x: M, y: under, w: wide, h: top - under }, (b, r) => {
    c.fillStyle = b.sheet ? '#68459c' : INK;
    c.fillRect(r.x, r.y, r.w, r.h);
  });
  if (at) drawFace(c, at, 104);

  let y = top + 96;
  setFont(c, 66, heavy);
  const col = Math.max(...f.items.map((r) => c.measureText(r.n).width), 0) + 28;
  for (const r of f.items) {
    c.fillStyle = PURPLE;
    setFont(c, 66, heavy);
    c.fillText(r.n, M, y);
    c.fillStyle = WHITE;
    setFont(c, 42, plain);
    c.fillText(clip(c, r.label, wide - col), M + col, y);
    y += row;
  }
  if (f.behind) {
    c.fillStyle = SOFT;
    setFont(c, fitPx(c, fellTo(f.behind), wide, plain, 40), plain);
    c.fillText(fellTo(f.behind), M, y - 14);
    y += 62;
  }
  if (extra.length) details(c, extra, y - 14, wide);
}
