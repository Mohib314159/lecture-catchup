/** The picture: the toast has just come up, and the strip below it is the toaster. */
import { M, PURPLE, SOFT, WHITE, bold, detailLines, details, frame, heavy, plain, INK } from '../src/share/cards/band';
import { clip, fitPx, setFont, type Ctx, type Size } from '../src/share/draw';
import { ADDRESS, type Details } from '../src/share/types';
import { hours, plural } from '../src/share/words';
import { RATINGS, type Level } from './model';
import { CRUST_WIDTH, SHADES, SLICE } from './toast';

export const COOKED_ADDRESS = `${ADDRESS}/cooked`;

export interface CookedFacts {
  level: Level;
  lectures: number;
  sheets: number;
  studyMin: number;
  /** '12 January', or null when there is no end in a year. */
  caughtUp: string | null;
}

export const behind = (f: Pick<CookedFacts, 'lectures' | 'sheets'>) =>
  f.lectures || !f.sheets ? `${plural(f.lectures, 'lecture')} behind` : `${plural(f.sheets, 'problem sheet')} left`;

function slice(c: Ctx, x: number, y: number, side: number, level: Level, text: string) {
  const k = side / 200;
  const shade = SHADES[level];
  c.save();
  c.translate(x, y);
  c.scale(k, k);
  const path = new Path2D(SLICE);
  c.fillStyle = shade.crumb;
  c.fill(path);
  c.lineWidth = CRUST_WIDTH;
  c.lineJoin = 'round';
  c.strokeStyle = shade.crust;
  c.stroke(path);
  c.restore();
  if (!text) return;
  c.fillStyle = shade.mark;
  c.textAlign = 'center';
  const px = fitPx(c, text, side * 0.68, heavy, side * 0.5);
  setFont(c, px, heavy);
  c.fillText(text, x + side / 2 - px * 0.02, y + side * 0.52 + px * 0.36);
  c.textAlign = 'left';
}

/** The toaster's knob, 0 to 6. */
function dial(c: Ctx, cx: number, cy: number, r: number, level: Level) {
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * (0.75 + (i * 1.5) / 6);
    c.fillStyle = i <= level ? PURPLE : '#4a4c50';
    c.beginPath();
    c.arc(cx + Math.cos(a) * r * 1.5, cy + Math.sin(a) * r * 1.5, r * 0.13, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = '#33353a';
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.fill();
  const a = Math.PI * (0.75 + (level * 1.5) / 6);
  c.strokeStyle = WHITE;
  c.lineWidth = r * 0.16;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(cx + Math.cos(a) * r * 0.42, cy + Math.sin(a) * r * 0.42);
  c.lineTo(cx + Math.cos(a) * r * 0.8, cy + Math.sin(a) * r * 0.8);
  c.stroke();
}

export function cooked(c: Ctx, size: Size, f: CookedFacts, d: Details) {
  const { w, h } = size;
  const wide = w - 2 * M;
  const due = d.deadlines?.length ? `Has to be done by ${d.deadlines[0]}` : '';
  const extra = [...detailLines({ ...d, deadlines: undefined }), ...(due ? [due] : [])];
  const need = extra.length ? details(c, extra, 0, wide, false) + 14 : 0;
  const strip = 356 + need;
  const top = h - strip;
  const tall = h / w > 1.5;

  c.fillStyle = PURPLE;
  c.fillRect(0, 0, w, h);
  c.textBaseline = 'alphabetic';
  c.fillStyle = INK;
  setFont(c, 50, bold);
  c.fillText('How cooked am I?', M, M + 44);
  const name = `${RATINGS[f.level].name}.`;
  const px = fitPx(c, name, wide, heavy, tall ? 250 : 156);
  setFont(c, px, heavy);
  const base = M + 44 + (tall ? 70 : 34) + px * 0.8;
  c.fillText(name, M - px * 0.04, base);

  // The slice stands in the slot: its bottom edge is out of sight.
  const room = top - base - px * 0.2;
  const side = Math.min(w * (tall ? 0.88 : 0.72), (room - (tall ? 60 : 26)) / 0.86);
  slice(c, (w - side) / 2, top - side * 0.86, side, f.level, f.lectures || f.sheets ? String(f.lectures || f.sheets) : '');

  c.save();
  c.beginPath();
  c.rect(0, top, w, strip);
  c.clip();
  frame(c, size, strip, COOKED_ADDRESS);
  c.restore();
  dial(c, w - M - 84, top + 132, 58, f.level);

  c.fillStyle = WHITE;
  setFont(c, 54, bold);
  c.fillText(clip(c, behind(f), wide - 220), M, top + 98);
  c.fillStyle = SOFT;
  setFont(c, 41, plain);
  if (!f.studyMin) return void c.fillText('Nothing to catch up on.', M, top + 164);
  c.fillText(`About ${hours(f.studyMin)} of work.`, M, top + 164);
  c.fillText(f.caughtUp ? `Caught up ${f.caughtUp}, in theory.` : 'No end date yet.', M, top + 216);
  if (extra.length) details(c, extra, top + 272, wide);
}
