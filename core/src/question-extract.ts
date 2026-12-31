/**
 * Question detection for problem-sheet PDFs. Pure and deterministic: heuristics over the text lines
 * of a PDF, no AI, and it never invents a question. When the numbering is not consistent it returns
 * only the part that is.
 *
 * How it works
 *  1. Drop page headers/footers (page numbers, lines repeated on several pages). "4. Show that ..." and
 *     "7. Show that ..." are two questions, not a header: numbered lines go only when repeated exactly.
 *  2. Parse every line as a possible top-level marker ("1.", "1)", "Q1", "Question 1", "Exercise 1.2",
 *     "**1.**", "1 Let ...").
 *  3. Keep the longest *consecutive* chain 1,2,3,... (or 1.1,1.2,2.1,...) whose markers share a left
 *     margin. Stray numbers (dates, lists inside proofs, equation numbers) fall out of the chain, and
 *     so does a longer numbered list indented inside one question.
 *  4. Inside each question, find sub-markers the same way: letters (a),(b),... and, when clearly
 *     consistent (at least (i),(ii)), roman numerals, nested under a letter ("1(a)(i)") or directly
 *     under the question ("2(ii)").
 */
export interface DetectedQuestion {
  /** Display label: '1', '1(a)', '2(ii)'. Unique within a sheet. */
  label: string;
  /** Label of the parent for a subquestion ('1' for '1(a)'); absent for top-level questions. */
  parentLabel?: string;
  /** 1-based PDF page where it starts. */
  page: number;
  /** First words of the question (<= 120 chars), for the list and the assistant. */
  text?: string;
}

/** One page's text lines, top to bottom (as pdf.js text content grouped into lines). */
export interface PageLines {
  page: number;
  /** x and y in PDF units, y growing upwards; `right` is where the line ends and `size` its largest letters. */
  lines: Array<{ text: string; x: number; y: number; right?: number; size?: number }>;
  /** The page's left and top edge in the same units; missing on a page that is turned round. */
  corner?: { x: number; y: number };
}

/* ------------------------------------------------------------------ */
/* Line preparation                                                    */
/* ------------------------------------------------------------------ */

interface Line {
  text: string;
  x: number;
  y: number;
  size?: number;
  page: number;
  /** Position in the whole document (after header/footer removal). */
  idx: number;
}

const X_TOL = 8;
const MAX_TEXT = 120;
const MONTHS = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i;
const PAGE_NUMBER_RE = /^(?:page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|[-–—]?\s*\d{1,3}\s*[-–—]?|\d{1,3}\s*(?:\/|of)\s*\d{1,3})$/i;

/** A question number with its punctuation or word ("4. ", "4) ", "Question 4"), not a bare "4 Algebra" page header. */
const NUMBERED_RE = /^(?:\*\*|__)?(?:\d{1,2}(?:\.\d{1,2})?[.)]\s|(?:question|exercise|problem|q)\s*\d)/i;

function clean(s: string): string {
  return s.replace(/[\u00a0\u2009\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Same text ignoring digits: "Page 2 of 3" and "Page 3 of 3" are the same footer. */
function skeleton(s: string): string {
  return s.toLowerCase().replace(/\d+/g, '#');
}

/** Flatten pages into lines, dropping page numbers and headers/footers repeated across pages. */
function prepare(pages: PageLines[]): Line[] {
  const cleaned = pages.map((p) => ({ page: p.page, lines: p.lines.map((l) => ({ ...l, text: clean(l.text) })).filter((l) => l.text) }));
  // Skeletons of the first/last two lines of each page; repeated on >= 2 pages => header/footer.
  const edgeCount = new Map<string, number>();
  const exactCount = new Map<string, number>();
  for (const p of cleaned) {
    const seen = new Set<string>();
    const exact = new Set<string>();
    for (const l of [...p.lines.slice(0, 2), ...p.lines.slice(-2)]) {
      seen.add(skeleton(l.text));
      exact.add(l.text);
    }
    for (const k of seen) edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
    for (const k of exact) exactCount.set(k, (exactCount.get(k) ?? 0) + 1);
  }
  const repeated = (text: string) => {
    if (cleaned.length < 2 || (edgeCount.get(skeleton(text)) ?? 0) < 2) return false;
    return (exactCount.get(text) ?? 0) >= 2 || !NUMBERED_RE.test(text);
  };
  const out: Line[] = [];
  for (const p of cleaned) {
    p.lines.forEach((l, i) => {
      const edge = i < 2 || i >= p.lines.length - 2;
      if (edge && (PAGE_NUMBER_RE.test(l.text) || repeated(l.text))) return;
      out.push({ ...l, page: p.page, idx: out.length });
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Generic "longest consecutive chain sharing a margin"                */
/* ------------------------------------------------------------------ */

interface Cand {
  line: Line;
  /** Left margin; undefined = flexible (the marker sat inside another line). */
  x?: number;
}

function longestChain<T extends Cand>(cands: T[], startOK: (c: T) => boolean, nextOK: (prev: T, c: T) => boolean, all?: { chain: T[]; x: number }[]): T[] {
  const anchors = [...new Set(cands.filter((c) => c.x !== undefined).map((c) => c.x as number))];
  if (!anchors.length) anchors.push(0);
  let best: T[] = [];
  let bestX = Infinity;
  for (const ax of anchors) {
    const sub = cands.filter((c) => c.x === undefined || Math.abs(c.x - ax) <= X_TOL);
    const len: number[] = [];
    const back: number[] = [];
    let end = -1;
    sub.forEach((c, i) => {
      len[i] = startOK(c) ? 1 : 0;
      back[i] = -1;
      for (let j = i - 1; j >= 0; j--) {
        // Latest predecessor wins ties, so a stray earlier repeat is dropped in favour of the real one.
        if (len[j] > 0 && nextOK(sub[j], c) && len[j] + 1 > len[i]) {
          len[i] = len[j] + 1;
          back[i] = j;
        }
      }
      if (len[i] > 0 && (end < 0 || len[i] > len[end])) end = i;
    });
    if (end < 0) continue;
    const chain: T[] = [];
    for (let i = end; i >= 0; i = back[i]) chain.unshift(sub[i]);
    all?.push({ chain, x: ax });
    if (chain.length > best.length || (chain.length === best.length && ax < bestX)) {
      best = chain;
      bestX = ax;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Top-level markers                                                   */
/* ------------------------------------------------------------------ */

interface TopCand extends Cand {
  major: number;
  minor?: number;
  /** Introduced by a word (Question/Exercise/...), as opposed to a bare number. */
  keyword: boolean;
  /** "1 Let ..." with no punctuation: the weakest evidence. */
  bare: boolean;
  /** Text after the marker. */
  rest: string;
}

const KEYWORD_RE = /^(?:\*\*|__)?(question|qu|q|exercise|ex|problem|solution)\s*[.:]?\s*(\d{1,2})(?:\.(\d{1,2}))?(?![\d])\s*(?:[.):\-–—]|\*\*|__)?\s*(.*)$/i;
// A star on the number ("3*.", "*3.") marks a harder question.
const PLAIN_RE = /^(?:\*\*|__|[*†]\s?)?(\d{1,2})(?:\.(\d{1,2}))?(?:[*†](?=[.)]))?(?:([.)])(?=\s|\*|_|$)|(?=\s|\*|_))\s*(?:\*\*|__)?\s*(.*)$/;

function parseTop(line: Line): TopCand | undefined {
  const k = KEYWORD_RE.exec(line.text);
  if (k) {
    // "Q" must be glued to its number or at least followed by it ("Question" words never match prose like "Problem sheet").
    return { line, x: line.x, major: +k[2], minor: k[3] !== undefined ? +k[3] : undefined, keyword: true, bare: false, rest: k[4].trim() };
  }
  const m = PLAIN_RE.exec(line.text);
  if (!m) return undefined;
  const bare = !m[3];
  const rest = m[4].trim();
  if (bare) {
    // "12 October 2026", "3 marks", "2 Page": only a capital/math start counts for a bare number.
    if (!rest || !/^[A-Z$\\(]/.test(rest) || MONTHS.test(rest) || /^(?:marks?|pages?|points?)\b/i.test(rest)) return undefined;
  }
  return { line, x: line.x, major: +m[1], minor: m[2] !== undefined ? +m[2] : undefined, keyword: false, bare, rest };
}

const topStart = (c: TopCand): boolean => (c.minor === undefined ? c.major === 1 : c.minor === 1);
const topNext = (p: TopCand, c: TopCand): boolean => {
  if ((p.minor === undefined) !== (c.minor === undefined)) return false;
  if (c.minor === undefined) return c.major === p.major + 1;
  return (c.major === p.major && c.minor === (p.minor as number) + 1) || (c.major === p.major + 1 && c.minor === 1);
};

/** The best chain among the numbering styles present (keyword/plain, dotted or not). */
function topLevelChain(lines: Line[]): TopCand[] {
  const cands = lines.map(parseTop).filter((c): c is TopCand => !!c);
  const groups = new Map<string, TopCand[]>();
  for (const c of cands) {
    const key = `${c.keyword ? 'k' : 'p'}${c.minor !== undefined ? 'd' : 'n'}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  let best: TopCand[] = [];
  const all: { chain: TopCand[]; x: number }[] = [];
  for (const g of groups.values()) {
    const chain = longestChain(g, topStart, topNext, all);
    // A lone bare "1 Let ..." is not evidence of a question.
    if (chain.length < (chain.every((c) => c.bare) ? 2 : 1)) continue;
    const better = chain.length > best.length || (chain.length === best.length && chain.some((c) => c.keyword) && !best.some((c) => c.keyword));
    if (better) best = chain;
  }
  // A numbered list inside one question (steps, axioms) can be longer than the sheet's own numbering.
  const from = best[0]?.line.idx;
  const to = best[best.length - 1]?.line.idx;
  const bestX = Math.min(...best.map((c) => c.x ?? Infinity));
  const outer = all.find(
    ({ chain, x }) => chain.length >= 3 && chain.every((c) => !c.bare) && x < bestX - X_TOL && chain.some((c, i) => i + 1 < chain.length && c.line.idx < from && chain[i + 1].line.idx > to),
  );
  return outer?.chain ?? best;
}

/* ------------------------------------------------------------------ */
/* Sub-markers                                                         */
/* ------------------------------------------------------------------ */

interface SubCand extends Cand {
  token: string;
  /** a..z -> 1..26 for single letters; undefined for multi-letter romans. */
  letter?: number;
  roman?: number;
  rest: string;
  /** Written straight after its letter on the same line: "(a)(i)". */
  glued?: boolean;
}

const ROMANS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
const SUB_RE = /^\(?([a-z]{1,4})(?:\)|\.(?=\s))\s*(.*)$/;

function parseSub(text: string, line: Line, x: number | undefined): SubCand | undefined {
  const m = SUB_RE.exec(text);
  if (!m) return undefined;
  // A bare "a." / "i." needs a space-separated body ("a. Show"); "(a)" and "a)" need only the bracket.
  const token = m[1];
  const letter = token.length === 1 ? token.charCodeAt(0) - 96 : undefined;
  const r = ROMANS.indexOf(token) + 1;
  if (letter === undefined && !r) return undefined;
  return { line, x, token, letter, roman: r || undefined, rest: m[2].trim() };
}

function truncate(s: string): string {
  return s.length <= MAX_TEXT ? s : `${s.slice(0, MAX_TEXT - 1).trimEnd()}…`;
}

/** Strip mark allocations like "(5 marks)", "[10]" from the start/end of a question's text. */
function stripMarks(s: string): string {
  return s
    .replace(/^[\s([]*\d+\s*marks?[)\]]?\s*[:.–-]?\s*/i, '')
    .replace(/\s*[([]\s*\d+\s*(?:marks?)?\s*[)\]]\s*$/i, '')
    .trim();
}

/** Marker line text plus following plain lines (until the next marker) up to MAX_TEXT chars. */
function questionText(rest: string, following: Line[], isMarker: (l: Line) => boolean): string | undefined {
  let t = stripMarks(rest);
  for (const l of following) {
    if (t.length >= 60 || isMarker(l)) break;
    t = `${t} ${stripMarks(l.text)}`.trim();
  }
  return t ? truncate(t) : undefined;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

export function detectQuestions(pages: PageLines[]): DetectedQuestion[] {
  return detect(prepare(pages ?? [])).map(({ from: _, ...q }) => q);
}

/** The questions, each with the line it starts on. */
function detect(lines: Line[]): (DetectedQuestion & { from: number })[] {
  if (!lines.length) return [];
  const top = topLevelChain(lines);
  if (!top.length) return [];

  const out: (DetectedQuestion & { from: number })[] = [];
  const topIdx = new Set(top.map((t) => t.line.idx));

  top.forEach((t, ti) => {
    const label = t.minor !== undefined ? `${t.major}.${t.minor}` : String(t.major);
    const endIdx = ti + 1 < top.length ? top[ti + 1].line.idx : lines.length;
    const block = lines.slice(t.line.idx + 1, endIdx);

    // Sub-marker candidates: the rest of the marker line ("1. (a) Show...") and the following lines.
    const subs: SubCand[] = [];
    let lastLetter: string | undefined;
    const add = (text: string, l: Line, x: number | undefined) => {
      const s = parseSub(text, l, x);
      if (!s) return undefined;
      const part = s.letter !== undefined ? parseSub(s.rest, l, x) : undefined;
      const inner = part?.roman !== undefined ? part : undefined;
      // "(a)(ii)" after "(a)(i)" says which letter it is under; it does not start (a) again.
      if (!(inner && s.token === lastLetter)) subs.push(s);
      if (inner) subs.push({ ...inner, letter: undefined, glued: true });
      if (s.letter !== undefined) lastLetter = s.token;
      return s;
    };
    const head = add(t.rest, t.line, undefined);
    for (const l of block) add(l.text, l, l.x);

    const letters = longestChain(
      subs.filter((s) => s.letter !== undefined),
      (c) => c.letter === 1,
      (p, c) => (c.letter as number) === (p.letter as number) + 1,
    );
    const letterSet = new Set(letters.map((s) => s.line.idx));
    const romanPool = subs.filter((s) => s.roman !== undefined && (s.glued || !letterSet.has(s.line.idx)));
    const romanChain = (pool: SubCand[]) =>
      longestChain(
        pool,
        (c) => c.roman === 1,
        (p, c) => (c.roman as number) === (p.roman as number) + 1,
      );

    const isMarker = (l: Line) => topIdx.has(l.idx) || subs.some((s) => s.line.idx === l.idx);
    const textAfter = (rest: string, from: Line) => questionText(rest, lines.slice(from.idx + 1, endIdx), isMarker);

    out.push({ label, page: t.line.page, text: textAfter(head ? '' : t.rest, t.line), from: t.line.idx });
    const push = (sub: SubCand, subLabel: string, parent: string) =>
      out.push({ label: subLabel, parentLabel: parent, page: sub.line.page, text: textAfter(sub.rest, sub.line), from: sub.line.idx });

    if (letters.length >= 2) {
      letters.forEach((s, i) => {
        const lab = `${label}(${s.token})`;
        push(s, lab, label);
        // Romans between this letter and the next belong to it; need (i),(ii) at least.
        const from = s.line.idx;
        const to = i + 1 < letters.length ? letters[i + 1].line.idx : Infinity;
        const inside = romanChain(romanPool.filter((r) => (r.line.idx > from || (r.glued && r.line.idx === from)) && r.line.idx < to));
        if (inside.length >= 2) for (const r of inside) push(r, `${lab}(${r.token})`, lab);
      });
    } else {
      const chain = romanChain(romanPool);
      if (chain.length >= 2) for (const r of chain) push(r, `${label}(${r.token})`, label);
    }
  });
  return out;
}

/** A stretch of one page, in PDF units from its top left corner. */
export interface PageSpan {
  page: number;
  top: number;
  bottom: number;
}

export interface QuestionSpot {
  /** Where the question is; more than one stretch when it runs over a page. */
  spans: PageSpan[];
  /** The opening words of the question a part belongs to ("Let K be compact..." for 3(b)). */
  stem: PageSpan[];
}

/**
 * Where the questions called `labels` sit on the page. A label that is not found (typed by hand, a scan) is left out.
 * A question whose parts are not listed separately includes them.
 */
export function questionSpots(pages: PageLines[], labels: readonly string[]): Map<string, QuestionSpot> {
  const lines = prepare(pages ?? []);
  const found = detect(lines);
  const wanted = new Set(labels);
  const corners = new Map((pages ?? []).map((p) => [p.page, p.corner]));
  const size = (l: Line) => l.size ?? 11;

  const stretch = (from: number, to: number): PageSpan[] => {
    const byPage = new Map<number, Line[]>();
    for (const l of lines.slice(from, to)) byPage.set(l.page, [...(byPage.get(l.page) ?? []), l]);
    const spans: PageSpan[] = [];
    for (const [page, ls] of byPage) {
      const corner = corners.get(page);
      if (!corner) return [];
      // The line the text starts on sits below any raised letters in it, which count as lines of their own.
      const highest = page === lines[from].page ? lines[from] : ls[0];
      const next = lines[to]?.page === page ? lines[to] : undefined;
      // Likewise raised letters of the line that comes next: they are read before it, but they are not ours.
      const mine = ls.filter((l) => l === highest || !next || l.y >= next.y + size(next));
      const bottom = Math.min(...mine.map((l) => l.y - size(l) * 0.3));
      spans.push({ page, top: corner.y - highest.y - size(highest), bottom: corner.y - (next ? Math.max(bottom, next.y + size(next)) : bottom) });
    }
    return spans.filter((s) => s.bottom > s.top);
  };

  const spots = new Map<string, QuestionSpot>();
  found.forEach((q, i) => {
    if (!wanted.has(q.label) || spots.has(q.label)) return;
    const inside = (x: DetectedQuestion) => x.label.startsWith(`${q.label}(`);
    const next = found.slice(i + 1).find((x) => wanted.has(x.label) || !inside(x));
    const spans = stretch(q.from, Math.max(q.from + 1, next?.from ?? lines.length));
    if (!spans.length) return;
    const parent = found.findIndex((x) => x.label === q.parentLabel);
    const opening = parent >= 0 && !wanted.has(found[parent].label) ? stretch(found[parent].from, found[parent + 1].from) : [];
    spots.set(q.label, { spans, stem: opening });
  });
  return spots;
}

/** A top-level question with every line up to the next one: what a past paper is read from. */
export interface QuestionBlock {
  label: string;
  page: number;
  lines: string[];
}

export function questionBlocks(pages: PageLines[]): QuestionBlock[] {
  const lines = prepare(pages ?? []);
  const top = topLevelChain(lines);
  return top.map((t, i) => ({
    label: t.minor !== undefined ? `${t.major}.${t.minor}` : String(t.major),
    page: t.line.page,
    lines: [t.rest, ...lines.slice(t.line.idx + 1, i + 1 < top.length ? top[i + 1].line.idx : lines.length).map((l) => l.text)].filter(Boolean),
  }));
}
