/** The recap's blocks on a picture: one for each thing finished, on its day or week. No names on them. */
import type { Ctx } from './draw';
import type { RecapFacts, Stacked } from './types';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Stands the blocks on the foot of `box`. Returns the middle of the top of the highest stack. */
export function drawStacks(c: Ctx, { stacks }: Pick<RecapFacts, 'stacks'>, box: Box, draw: (b: Stacked, at: Box) => void): { x: number; y: number } | null {
  const top = Math.max(0, ...stacks.map((s) => s.length));
  if (!top) return null;
  const gap = stacks.length > 8 ? 8 : 14;
  const w = (box.w - gap * (stacks.length - 1)) / stacks.length;
  const step = Math.min(box.h / Math.max(top, 5), 74);
  const between = step > 14 ? 4 : step > 6 ? 2 : 1;
  const foot = box.y + box.h;
  stacks.forEach((s, i) => s.forEach((b, k) => draw(b, { x: box.x + i * (w + gap), y: foot - (k + 1) * step + between, w, h: step - between })));
  const i = stacks.findIndex((s) => s.length === top);
  return { x: box.x + i * (w + gap) + w / 2, y: foot - top * step + between };
}

/** The face from the lecture page, pleased, standing on `at`. */
export function drawFace(c: Ctx, at: { x: number; y: number }, size: number) {
  c.save();
  c.translate(at.x - size / 2, at.y - size + 2);
  c.scale(size / 88, size / 88);
  const disc = (r: number, color: string) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(44, 44, r, 0, Math.PI * 2);
    c.fill();
  };
  disc(43.5, '#ffffff');
  disc(39.5, '#000000');
  disc(36.5, '#bb91ff');
  c.strokeStyle = c.fillStyle = '#120c1c';
  c.lineWidth = 4;
  c.lineCap = 'round';
  for (const x of [26, 48]) {
    c.beginPath();
    c.moveTo(x, 45);
    c.quadraticCurveTo(x + 7, 36, x + 14, 45);
    c.stroke();
  }
  c.beginPath();
  c.ellipse(44, 56, 8, 8.5, 0, 0, Math.PI);
  c.fill();
  c.fillStyle = '#ff8fb4';
  for (const x of [25, 63]) {
    c.beginPath();
    c.ellipse(x, 56, 4.4, 2.8, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}
