/** Small canvas helpers for the share pictures: text that fits its space, wrapped and mixed-style text. No React. */

export type Ctx = CanvasRenderingContext2D;

export interface Size {
  w: number;
  h: number;
}

/** 4:5 for a chat, 9:16 for a story. */
export const SIZES = { chat: { w: 1080, h: 1350 }, story: { w: 1080, h: 1920 } } as const;
export type SizeId = keyof typeof SIZES;

export const DISPLAY = '"Plus Jakarta Sans Variable"';
export const BESLEY = '"Besley"';
export const ALBERT = '"Albert Sans"';
export const CMU = '"CMU Serif"';

export interface TextStyle {
  family: string;
  weight?: number;
  italic?: boolean;
  /** Letter spacing in em. Browsers without it draw normal spacing, and everything still fits. */
  track?: number;
}

export function setFont(c: Ctx, px: number, s: TextStyle) {
  c.font = `${s.italic ? 'italic ' : ''}${s.weight ?? 500} ${px}px ${s.family}`;
  if ('letterSpacing' in c) c.letterSpacing = `${(s.track ?? 0) * px}px`;
}

/** The largest size up to `max` at which `text` is no wider than `width`. */
export function fitPx(c: Ctx, text: string, width: number, s: TextStyle, max: number): number {
  setFont(c, 100, s);
  const w = c.measureText(text).width;
  return w > 0 ? Math.min(max, (width / w) * 100) : max;
}

export function wrap(c: Ctx, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/[ \n]+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && c.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return line ? [...lines, line] : lines;
}

/** Wrapped text from the first baseline down. Returns the next baseline. More than `max` lines end in an ellipsis. */
export function block(c: Ctx, text: string, x: number, y: number, width: number, lineHeight: number, max = Infinity): number {
  let lines = wrap(c, text, width);
  if (lines.length > max) {
    lines = lines.slice(0, max);
    lines[max - 1] = clip(c, `${lines[max - 1]}\u2026`, width);
  }
  for (const l of lines) {
    c.fillText(clip(c, l, width), x, y);
    y += lineHeight;
  }
  return y;
}

/** One line, cut with an ellipsis when a name is longer than its space. */
export function clip(c: Ctx, text: string, width: number): string {
  if (c.measureText(text).width <= width) return text;
  let t = text.replace(/\u2026$/, '');
  while (t.length > 1 && c.measureText(`${t}\u2026`).width > width) t = t.slice(0, -1).trimEnd();
  return `${t}\u2026`;
}

/** The same numbers every time for the same seed, so a picture never changes between looking and saving. */
export function seeded(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- a paragraph set the way LaTeX does ---------------- */

type Face = 'r' | 'i' | 'b';
interface Word {
  /** Pieces that stay together: 'n' in italic followed by '.' upright. */
  bits: { t: string; f: Face }[];
}

/** '*bold*' and '_italic_' in a line of text, split into words that keep their pieces together. */
export function parseRich(text: string): Word[] {
  const words: Word[] = [];
  let face: Face = 'r';
  let cur: Word = { bits: [] };
  const add = (ch: string) => {
    const last = cur.bits[cur.bits.length - 1];
    if (last && last.f === face) last.t += ch;
    else cur.bits.push({ t: ch, f: face });
  };
  for (const ch of text) {
    if (ch === '*') face = face === 'b' ? 'r' : 'b';
    else if (ch === '_') face = face === 'i' ? 'r' : 'i';
    else if (ch === ' ') {
      if (cur.bits.length) words.push(cur);
      cur = { bits: [] };
    } else add(ch === '~' ? '\u00a0' : ch);
  }
  if (cur.bits.length) words.push(cur);
  return words;
}

const faceStyle = (f: Face): TextStyle => ({ family: CMU, weight: f === 'b' ? 700 : 500, italic: f === 'i' });

/** Justified paragraph. Returns the baseline of its last line and where that line ends. */
export function paragraph(c: Ctx, text: string, x: number, y: number, width: number, px: number, leading: number, o: { draw?: boolean; centre?: boolean } = {}): { y: number; endX: number } {
  const words = parseRich(text);
  const widthOf = (w: Word) => w.bits.reduce((a, b) => (setFont(c, px, faceStyle(b.f)), a + c.measureText(b.t).width), 0);
  setFont(c, px, faceStyle('r'));
  const space = c.measureText(' ').width;
  const sized = words.map((w) => ({ w, n: widthOf(w) }));
  // Break where the spaces stay most even over the whole paragraph, as TeX does, not line by line.
  const best: { cost: number; from: number }[] = [{ cost: 0, from: 0 }];
  for (let end = 1; end <= sized.length; end++) {
    best[end] = { cost: Infinity, from: end - 1 };
    let natural = 0;
    for (let from = end - 1; from >= 0; from--) {
      natural += sized[from].n;
      const gaps = end - 1 - from;
      const gap = gaps ? (width - natural) / gaps : natural > width ? -1 : space * 6;
      if (gap < space * 0.7) {
        if (gaps) break;
        if (natural > width) best[end] = { cost: best[from].cost + 1e4, from };
        continue;
      }
      const last = end === sized.length;
      const bad = last ? (gaps === 0 && sized.length > 1 ? 4 : 0) : (gap / space - 1) ** 2 * (gap > space ? 1 : 6);
      if (best[from].cost + bad < best[end].cost) best[end] = { cost: best[from].cost + bad, from };
    }
  }
  const lines: (typeof sized)[] = [];
  for (let end = sized.length; end > 0; end = best[end].from) lines.unshift(sized.slice(best[end].from, end));
  let endX = x;
  lines.forEach((l, i) => {
    const natural = l.reduce((a, s) => a + s.n, 0);
    const last = i === lines.length - 1;
    const full = natural + (l.length - 1) * space;
    const gap = (last && full <= width) || o.centre ? space : (width - natural) / Math.max(1, l.length - 1);
    let at = o.centre ? x + (width - full) / 2 : x;
    for (const s of l) {
      for (const b of s.w.bits) {
        setFont(c, px, faceStyle(b.f));
        if (o.draw !== false) c.fillText(b.t, at, y + i * leading);
        at += c.measureText(b.t).width;
      }
      at += gap;
    }
    endX = at - gap;
  });
  return { y: y + (lines.length - 1) * leading, endX };
}
