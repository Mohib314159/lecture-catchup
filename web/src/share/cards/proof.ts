/** The LaTeX look's pictures: one page of a very short paper. */
import { clip, CMU, fitPx, paragraph, setFont, wrap, block, type Ctx, type Size, type TextStyle } from '../draw';
import { drawStacks } from '../stacks';
import { ADDRESS, type ComebackFacts, type DamageFacts, type RecapFacts } from '../types';
import { countedBy, hours, plural } from '../words';

const INK = '#111';
const SOFT = '#454545';
const M = 92;

const roman: TextStyle = { family: CMU, weight: 500 };

export interface Claim {
  /** '*Theorem 1.* _I will not catch up this weekend._' */
  statement: string;
  proof: string;
  /** What follows from it, or does not. */
  after: string;
}

/** The theorem this backlog deserves. Every number in it is the planner's or the calendar's. */
export function claimOf(studyMin: number, caughtUp: string | null): Claim {
  const work = `about ${hours(studyMin).replace(' ', '~')} of work`;
  const suppose = (when: string, but: string): Claim => ({
    statement: `*Theorem 1.* _I will not catch up ${when}._`,
    proof: `_Proof._ Suppose I do. There ${studyMin < 90 ? 'is' : 'are'} ${work} left, and ${but}. Contradiction.`,
    after: caughtUp ? `*Corollary 2.* _I will catch up on ${caughtUp.replace(' ', '~')}, provided nothing better comes up._` : '*Conjecture 2.* _I will catch up eventually._',
  });
  if (studyMin > 48 * 60) return suppose('this weekend', 'a weekend has~48');
  if (studyMin > 24 * 60) return suppose('tomorrow', 'a day has~24');
  if (studyMin > 5 * 60) return suppose('tonight', 'between 7~pm and midnight there are~5');
  return {
    statement: '*Theorem 1.* _There is an evening on which I catch up._',
    proof: `_Proof._ There ${studyMin < 90 ? 'is' : 'are'} ${work} left. An evening is longer than that.`,
    after: '*Remark 2.* The proof does not say which evening.',
  };
}

/** White page, title, author, and the small print at the foot. Returns the baseline under the author. */
function page(c: Ctx, { w, h }: Size, title: string, author: string[], by = 'Estimated by Catch-up'): number {
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  c.textBaseline = 'alphabetic';
  c.fillStyle = SOFT;
  c.textAlign = 'center';
  setFont(c, fitPx(c, `${by}. ${ADDRESS}`, w - 2 * M, roman, 29), roman);
  c.fillText(`${by}. ${ADDRESS}`, w / 2, h - 58);
  c.fillStyle = INK;
  const px = fitPx(c, title, w - 2 * 64, roman, 100);
  setFont(c, px, roman);
  let y = 84 + px;
  c.fillText(title, w / 2, y);
  y += 20;
  for (const a of author) {
    setFont(c, 42, roman);
    c.fillText(clip(c, a, w - 2 * M), w / 2, (y += 54));
  }
  c.textAlign = 'left';
  return y;
}

function tombstone(c: Ctx, right: number, y: number, px: number) {
  c.lineWidth = Math.max(3, px * 0.055);
  c.strokeStyle = INK;
  const s = px * 0.66;
  c.strokeRect(right - s, y - s, s, s);
}

/** Notes under a short rule, the way the page would number them. Returns the height used. */
function footnotes(c: Ctx, size: Size, notes: string[]): number {
  if (!notes.length) return 0;
  const width = size.w - 2 * M;
  setFont(c, 31, roman);
  const rows = notes.map((n) => Math.min(2, wrap(c, n, width - 24).length));
  const used = rows.reduce((a, b) => a + b, 0) * 42 + 34;
  let y = size.h - 118 - used;
  c.fillStyle = INK;
  c.fillRect(M, y, 300, 2);
  y += 42;
  notes.forEach((n, i) => {
    setFont(c, 21, roman);
    c.fillText(String(i + 1), M, y - 11);
    setFont(c, 31, roman);
    block(c, n, M + 20, y, width - 24, 42, 2);
    y += rows[i] * 42;
  });
  return used;
}

export function damage(c: Ctx, size: Size, f: DamageFacts) {
  const { w, h } = size;
  const d = f.details;
  const top = page(c, size, `On Being ${plural(f.lectures, 'Lecture')} Behind`, [d.name || '(name withheld)', ...(d.university ? [d.university] : [])]);
  const notes = [
    ...(d.modules?.length ? [`${d.modules.map((m) => `${m.left}\u00a0${m.label.replace(/ /g, '\u00a0')}`).join(', ')}.`] : []),
    ...(d.deadlines?.length ? [`Next due: ${d.deadlines.join(', ')}.`] : []),
  ];
  const low = h - 118 - footnotes(c, size, notes);
  const claim = claimOf(f.studyMin, f.caughtUp);
  const width = w - 2 * M;

  // The tall page has room for an abstract and an acknowledgement.
  const tall = h / w > 1.5;
  let start = top;
  let floor = low;
  c.fillStyle = INK;
  if (tall) {
    setFont(c, 36, { ...roman, weight: 700 });
    c.textAlign = 'center';
    c.fillText('Abstract', w / 2, top + 100);
    c.textAlign = 'left';
    const said = claim.statement.includes('not') ? 'cannot be caught up on overnight' : 'can be dealt with in one evening';
    start = paragraph(c, `We show that ${plural(f.lectures, 'lecture')} ${said}. ${f.lectures === 1 ? 'It was not' : 'None of them were'} watched in the writing of this paper.`, M + 90, top + 152, width - 180, 38, 50).y + 24;
    floor = paragraph(c, '*Acknowledgements.* The author thanks the pause button.', M, low - (notes.length ? 100 : 74), width, 38, 50).y - 110;
  }

  // As large as the page allows, the three pieces with even air between them.
  let alone = false;
  const layout = (px: number, draw: boolean, y0: number, air: number) => {
    const lead = px * 1.3;
    let y = y0 + px;
    y = paragraph(c, claim.statement, M, y, width, px, lead, { draw }).y;
    y += lead + air;
    const end = paragraph(c, claim.proof, M, y, width, px, lead, { draw });
    // The box goes on the last line when there is room for it, else on a line of its own.
    alone = end.endX > M + width - px * 1.2;
    y = alone ? end.y + lead * 0.9 : end.y;
    if (draw) tombstone(c, M + width, y, px);
    y += lead + air;
    y = paragraph(c, claim.after, M, y, width, px, lead, { draw }).y;
    return y - y0;
  };
  let px = 72;
  while (px > 40 && layout(px, false, 0, px * 0.8) > floor - start - 100) px -= 1;
  // A slightly smaller size often saves the box from a line of its own.
  for (let less = 1; alone && less < 5; less++) {
    layout(px - less, false, 0, 0);
    if (!alone) px -= less;
  }
  const used = layout(px, false, 0, px * 0.8);
  const free = floor - start - used;
  layout(px, true, start + Math.min(free * 0.45, 150), px * 0.8);
}


/** A plain figure with an axis on two sides, the way a paper has them. Steps, because lectures are whole. */
function figure(c: Ctx, x: number, y: number, w: number, h: number, f: ComebackFacts) {
  const peak = Math.max(...f.points.map((p) => p.left));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => peak / s <= 5) ?? 500;
  const max = Math.ceil(peak / step) * step;
  const span = Math.max(1, f.points[f.points.length - 1].x);
  const px = (d: number) => x + 74 + (d / span) * (w - 104);
  const py = (n: number) => y + h - 56 - (n / max) * (h - 76);
  c.strokeStyle = c.fillStyle = INK;
  c.lineWidth = 2;
  c.strokeRect(x + 74, y + 20, w - 104, h - 76);
  setFont(c, 32, roman);
  c.textAlign = 'right';
  for (let n = 0; n <= max; n += step) {
    c.fillRect(x + 74, py(n) - 1, 14, 2);
    c.fillText(String(n), x + 60, py(n) + 11);
  }
  c.textAlign = 'left';
  c.fillText(f.then.day, x + 74, y + h - 12);
  c.textAlign = 'right';
  c.fillText('today', x + w - 30, y + h - 12);
  c.textAlign = 'left';
  c.lineWidth = 5;
  c.lineJoin = 'miter';
  c.beginPath();
  f.points.forEach((p, i) => {
    if (i) c.lineTo(px(p.x), py(f.points[i - 1].left));
    c[i ? 'lineTo' : 'moveTo'](px(p.x), py(p.left));
  });
  c.stroke();
  c.beginPath();
  c.arc(px(span), py(f.now), 10, 0, Math.PI * 2);
  c.fill();
}

/** An erratum, which is one line long, and the figure that goes with it. */
export function comeback(c: Ctx, size: Size, f: ComebackFacts) {
  const { w, h } = size;
  const d = f.details;
  const tall = h / w > 1.5;
  const top = page(c, size, 'Erratum', [`to \u201cOn Being ${plural(f.then.left, 'Lecture')} Behind\u201d`, d.name || '(name withheld)', ...(d.university ? [d.university] : [])], 'Counted by Catch-up');
  c.fillStyle = INK;
  const text = `For ${f.then.left}, read ${f.now}.`;
  const px = fitPx(c, text, w - 2 * M, { ...roman, italic: true }, 150);
  setFont(c, px, { ...roman, italic: true });
  c.textAlign = 'center';
  const base = top + (tall ? 130 : 66) + px * 0.8;
  c.fillText(text, w / 2, base);
  c.textAlign = 'left';
  const cap = h - (tall ? 250 : 178);
  const y = base + (tall ? 110 : 56);
  figure(c, M - 10, y, w - 2 * M + 30, Math.min(cap - 66 - y, 1060), f);
  paragraph(c, `*Figure 1.* Lectures left, ${f.then.day.replace(' ', '~')} to today. No smoothing was applied.`, M, Math.min(cap, y + 1126), w - 2 * M, 38, 50);
}

/** The results section: a table with three rules, and the days as a histogram. */
export function recap(c: Ctx, size: Size, f: RecapFacts) {
  const { w, h } = size;
  const d = f.details;
  const tall = h / w > 1.5;
  const wide = w - 2 * M;
  const top = page(c, size, `${f.title.replace(/ (.)/, (_, x: string) => ` ${x.toUpperCase()}`)}: Results`, [d.name || '(name withheld)', ...(d.university ? [d.university] : [])], countedBy(f));
  const low = h - 118 - footnotes(c, size, d.modules?.length ? [`Lectures: ${d.modules.map((m) => `${m.left}\u00a0${m.label.replace(/ /g, '\u00a0')}`).join(', ')}.`] : []);
  const rows = f.done.map((d) => ({ n: d.slice(0, d.lastIndexOf(' ')), label: `${d.slice(d.lastIndexOf(' ') + 1)}${/studied|tried/.test(d) ? '' : ' finished'}` })).concat(f.items, f.behind ? [{ n: `${f.behind.before} to ${f.behind.after}`, label: 'lectures behind, before and after' }] : []);
  const chart = f.stacks.some((x) => x.length > 0);
  const caption = 74;
  const lead = Math.min(tall ? 104 : 80, (low - top - 60 - caption - (chart ? 330 + caption : 0)) / (rows.length + 0.6));
  const px = Math.min(50, lead * 0.62);

  let y = top + (tall ? 90 : 48);
  c.fillStyle = INK;
  c.fillRect(M, y, wide, 5);
  for (const [i, r] of rows.entries()) {
    y += lead;
    setFont(c, px, roman);
    const nw = c.measureText(r.n).width;
    c.fillText(clip(c, r.label[0].toUpperCase() + r.label.slice(1), wide - nw - 50), M + 12, y - lead * 0.2);
    c.textAlign = 'right';
    setFont(c, px, { ...roman, weight: i ? 500 : 700 });
    c.fillText(r.n, M + wide - 12, y - lead * 0.2);
    c.textAlign = 'left';
    if (!i && rows.length > 1) c.fillRect(M, y + 6, wide, 2), (y += 8);
  }
  y += lead * 0.18;
  c.fillRect(M, y, wide, 5);
  const when = f.dates.replace(/^Since/, 'since').replace(/ /g, '~');
  y = paragraph(c, `*Table 1.* ${f.title}, ${when}.`, M, y + 62, wide, 38, 50).y;

  if (!chart) return;
  const foot = Math.min(low - caption - 14, y + (tall ? 780 : 1e4));
  c.strokeStyle = INK;
  drawStacks(c, f, { x: M + 12, y: y + 40, w: wide - 24, h: foot - y - 40 }, (b, r) => {
    c.lineWidth = r.h > 12 ? 2.5 : 1.2;
    c.fillStyle = b.sheet ? '#d4d4d4' : '#fff';
    c.fillRect(r.x, r.y, r.w, r.h + 4);
    c.strokeRect(r.x, r.y, r.w, r.h + 4);
  });
  c.fillStyle = INK;
  c.fillRect(M, foot - 1, wide, 3);
  paragraph(c, '*Figure 1.* One box for each. Sheets are grey.', M, foot + 60, wide, 38, 50);
}
