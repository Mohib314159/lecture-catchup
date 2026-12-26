/** The band's pictures: near-black and purple, and one huge thing. */
import { block, clip, DISPLAY, fitPx, setFont, wrap, type Ctx, type Size, type TextStyle } from '../draw';
import { ADDRESS, type DamageFacts, type Details } from '../types';
import { hours, plural } from '../words';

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
export function frame(c: Ctx, { w, h }: Size, strip: number, address = ADDRESS): number {
  c.fillStyle = BLACK;
  c.fillRect(0, 0, w, h);
  c.fillStyle = PURPLE;
  c.fillRect(0, 0, w, h - strip);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = SOFT;
  const by = 'Estimated by Catch-up';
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
