/**
 * Exam priorities from a module's own past papers: which lectures the marks came from, and what to study first when
 * time is short. Pure. It says what past papers asked, never what the next one will.
 *
 * What was tested on 23 real finals of one course (benchmarks/exam) decided the method: the plain average of the
 * earlier papers. Counting recent papers or the same lecturer's papers more made no clear difference, so neither is
 * done here.
 */
import { questionBlocks, type PageLines } from './question-extract';
import { SMALL_WORDS, terms, tokenize } from './search';

export interface PaperQuestion {
  label: string;
  /** Marks printed on the paper; undefined when it prints none. */
  marks?: number;
  text: string;
}

/* ------------------------------------------------------------------ */
/* Reading a paper                                                     */
/* ------------------------------------------------------------------ */

/** "(10 pts.)", "(4+7=11 pts.)", "[6 marks]", "(3 points)", "20 marks", "[5]" at the end of a line. */
const WITH_UNIT = /[([]?\s*(\d{1,3}(?:\s*\+\s*\d{1,3})*)\s*(?:=\s*(\d{1,3}))?\s*(?:pts?|p ?oints?|marks?)\b\.?\s*(?:each)?\s*[)\]]?/gi;
const BRACKET_ONLY = /\[\s*(\d{1,2})\s*\]\s*$/;
const PART = /^\s*\(?(?:[a-z]|[ivx]{1,4})\s*[).]/i;

const total = (sum: string, equals?: string) => (equals ? Number(equals) : sum.split('+').reduce((a, n) => a + Number(n), 0));

/** Marks for a whole question: the figure by its number, or else its parts added up. */
export function marksOf(lines: readonly string[]): number | undefined {
  const first = lines[0] ?? '';
  const head = PART.test(first) ? null : [...first.matchAll(WITH_UNIT)].find((m) => m.index! < 12);
  if (head) return total(head[1], head[2]) || undefined;
  let sum = 0;
  for (const l of lines) {
    const found = [...l.matchAll(WITH_UNIT)];
    for (const m of found) sum += total(m[1], m[2]);
    if (!found.length) sum += Number(BRACKET_ONLY.exec(l)?.[1] ?? 0);
  }
  return sum || undefined;
}

/** "1 (12 pts.)", "(2) (6+6 pts.)", "3. (11 points) Suppose", "Question 4 [20 marks]": a number with its marks. */
const MARKED = /^\s*(?:question|problem|exercise|q)?\s*\(?(\d{1,2})\s*[).:]*\s*([([]\s*\d[\d\s+=]*(?:pts?|points?|marks?)\b.*)$/i;

/** Read first, before page headers are taken out: "2 (12 pts.)" at the top of every page looks like one. */
function markedQuestions(pages: PageLines[]): PaperQuestion[] {
  const blocks: { label: string; lines: string[] }[] = [];
  for (const l of pages.flatMap((p) => p.lines)) {
    const text = l.text.replace(/\s+/g, ' ').trim();
    const m = MARKED.exec(text);
    if (m && Number(m[1]) === blocks.length + 1) blocks.push({ label: m[1], lines: [m[2]] });
    else if (text) blocks.at(-1)?.lines.push(text);
  }
  return blocks.length >= 3 ? blocks.map(toQuestion) : [];
}

/** "Problem 3:" or "3. Project" at the top of a page, wherever on the line it is printed. */
function onePerPage(pages: PageLines[]): { label: string; lines: string[] }[] {
  const blocks: { label: string; lines: string[] }[] = [];
  for (const p of pages.slice(1)) {
    p.lines.forEach((l, i) => {
      const m = i < 3 ? /^\s*(?:(?:question|problem|exercise)\s*(\d{1,2})\b[.:)]?|(\d{1,2})[.)]\s)\s*(.*)$/i.exec(l.text) : null;
      if (m && Number(m[1] ?? m[2]) === blocks.length + 1) blocks.push({ label: m[1] ?? m[2], lines: [m[3]] });
      else blocks.at(-1)?.lines.push(l.text);
    });
  }
  return blocks;
}

/** The next section's heading and instructions are not part of the question above them. */
function toQuestion(b: { label: string; lines: string[] }): PaperQuestion {
  // "Part A: ..." can be a part of this question, so only "Section" ends it here.
  const next = b.lines.findIndex((l, i) => i > 0 && /^\s*section\b/i.test(l) && HEADING.test(l.trim()));
  const lines = next > 0 ? b.lines.slice(0, next) : b.lines;
  return { label: b.label, marks: marksOf(lines), text: lines.join(' ').slice(0, 4000) };
}

/** "Section B", "Part 2: answer one question": where one set of questions ends and the next begins. */
const HEADING = /^\s*(?:section|part)\s+([a-h]|[1-9]|i{1,3}|iv)\b\s*(?:[:.\-–—(].{0,60})?$/i;
const NUMBERED = /^\s*(?:question|q)?\s*(\d{1,2})\s*(?:[.):]|\s(?=[\p{Lu}('"‘“[]))\s*(.*)$/iu;

/** Essay papers often start again at 1 in each section: "A1", "A2", "B1". */
function bySection(pages: PageLines[]): PaperQuestion[] {
  const sections = new Map<string, { label: string; lines: string[] }[]>();
  let name = '';
  let blocks: { label: string; lines: string[] }[] = [];
  for (const l of pages.flatMap((p) => p.lines)) {
    const text = l.text.replace(/\s+/g, ' ').trim();
    const heading = HEADING.exec(text);
    if (heading) [name, blocks] = [heading[1].toUpperCase(), []];
    else if (name && text) {
      const m = NUMBERED.exec(text);
      if (m && Number(m[1]) === blocks.length + 1) {
        blocks.push({ label: `${name}${m[1]}`, lines: [m[2]] });
        sections.set(name, blocks);
      } else blocks.at(-1)?.lines.push(text);
    }
  }
  return sections.size > 1 ? [...sections.values()].flat().map(toQuestion) : [];
}

/** Whether the paper says only some of its questions have to be answered. */
export function hasChoice(pages: PageLines[]): boolean {
  const text = pages.flatMap((p) => p.lines.map((l) => l.text)).join(' ').replace(/\s+/g, ' ');
  return /\b(?:answer|attempt|choose)\s+(?:only\s+|any\s+|exactly\s+|just\s+)?(?:one|two|three|four|five|six|[1-9])\b/i.test(text);
}

/** The questions of a past paper with their marks, or [] when its numbering can't be followed. */
export function readPaper(pages: PageLines[]): PaperQuestion[] {
  const sectioned = bySection(pages);
  if (sectioned.length) return sectioned;
  const marked = markedQuestions(pages);
  if (marked.length) return marked;
  const whole = questionBlocks(pages);
  const inside = questionBlocks(pages.slice(1));
  // A front page often has a numbered list of its own (instructions, sections, a table of marks).
  const front = pages.length > 3 && whole.filter((b) => b.page === pages[0].page).length > 2;
  const blocks = front || inside.length > whole.length ? inside : whole;
  const paged = onePerPage(pages);
  const best = paged.length > Math.max(2, blocks.length) ? paged : blocks;
  return best.length > 1 ? best.map(toQuestion) : [];
}

/* ------------------------------------------------------------------ */
/* Which lecture a question is about                                   */
/* ------------------------------------------------------------------ */

export interface LectureText {
  id: string;
  title: string;
  /** Transcript, notes: whatever is saved for it. */
  text: string;
}

/** How much the whole question counts when one of its parts is matched. */
const CONTEXT = 0.3;
/** How an essay question asks, not what it is about. */
const ASKING = new Set(terms('discuss critically extent essay outline assess answer section marks following view'));
const subject = (text: string) => tokenize(text).map((w) => w.t).filter((w) => w.length > 1 && !SMALL_WORDS.has(w) && !ASKING.has(w) && !/^\d+$/.test(w));

function counts(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of subject(text)) out.set(w, (out.get(w) ?? 0) + 1);
  return out;
}

/** BM25 over whole lectures: shared words, rare ones worth more, long lectures not favoured. The best gets 1. */
function scorer(texts: string[]): (words: Map<string, number>) => number[] {
  const docs = texts.map(counts);
  const size = docs.map((d) => [...d.values()].reduce((a, n) => a + n, 0));
  const mean = size.reduce((a, n) => a + n, 0) / size.length || 1;
  const inDocs = new Map<string, number>();
  for (const d of docs) for (const w of d.keys()) inDocs.set(w, (inDocs.get(w) ?? 0) + 1);
  return (words) => {
    const scores = docs.map((d, i) => {
      let s = 0;
      for (const [w, n] of words) {
        const f = d.get(w);
        if (!f) continue;
        const rare = Math.log(1 + (docs.length - inDocs.get(w)! + 0.5) / (inDocs.get(w)! + 0.5));
        s += Math.sqrt(Math.min(n, 3)) * rare * ((f * 2.2) / (f + 0.6 + (0.6 * size[i]) / mean));
      }
      return s;
    });
    const top = Math.max(...scores, 0);
    return top ? scores.map((s) => s / top) : scores;
  };
}

/** Lecture id -> share of the question, adding up to 1. Empty when nothing matches. */
export type LectureShares = Record<string, number>;

/** Titles say what a lecture is about, transcripts catch what they leave out. */
export function lectureMatcher(lectures: readonly LectureText[]): (question: string) => LectureShares {
  const byTitle = scorer(lectures.map((l) => l.title));
  const byText = scorer(lectures.map((l) => l.text));
  // With one transcript saved, that lecture would win every question on ordinary words. So texts only count
  // as much as titles once every lecture has one.
  const trust = (lectures.filter((l) => l.text.trim()).length / lectures.length) ** 2;
  const both = (text: string) => {
    const w = counts(text);
    const a = byTitle(w);
    const b = byText(w);
    return a.map((x, i) => x + trust * b[i]);
  };
  return (question) => {
    const whole = both(question);
    const parts = question.split(/(?=(?:^|\s)\(?[a-h]\)\s)/).filter((p) => subject(p).length);
    const out: LectureShares = {};
    for (const part of parts) {
      const scores = both(part).map((s, i) => s + CONTEXT * whole[i]);
      const best = Math.max(...scores, 0);
      if (best > 0) out[lectures[scores.indexOf(best)].id] = (out[lectures[scores.indexOf(best)].id] ?? 0) + 1;
    }
    const n = Object.values(out).reduce((a, x) => a + x, 0);
    for (const id in out) out[id] /= n;
    return out;
  };
}

/* ------------------------------------------------------------------ */
/* What past papers were about, and the best use of limited time       */
/* ------------------------------------------------------------------ */

export interface MatchedQuestion extends PaperQuestion {
  lectures: LectureShares;
  /** Chosen by the student, so never matched again. */
  fixed?: boolean;
}

export interface ExamPaper {
  id: string;
  name: string;
  questions: MatchedQuestion[];
  /** The paper says only some questions have to be answered. */
  choice?: boolean;
}

export interface LectureWorth {
  /** Average share of a paper's marks, 0 to 1. */
  share: number;
  /** Papers with at least one question on it. */
  papers: number;
}

/** Every paper counts the same, whatever it is marked out of. */
export function lectureWorth(papers: readonly ExamPaper[]): Map<string, LectureWorth> {
  const out = new Map<string, LectureWorth>();
  const read = papers.filter((p) => p.questions.length);
  for (const p of read) {
    const marks = p.questions.map((q) => q.marks ?? 100 / p.questions.length);
    const all = marks.reduce((a, m) => a + m, 0);
    const seen = new Set<string>();
    p.questions.forEach((q, i) => {
      for (const [id, part] of Object.entries(q.lectures)) {
        const w = out.get(id) ?? { share: 0, papers: 0 };
        w.share += (marks[i] / all) * (part / read.length);
        if (!seen.has(id)) w.papers++;
        seen.add(id);
        out.set(id, w);
      }
    });
  }
  return out;
}

/** What the student says about a lecture. */
export type Grasp = 'new' | 'shaky' | 'solid';
/** Share of a lecture's marks still to be gained by studying it. Assumptions, not measurements: the page says so. */
export const TO_GAIN: Record<Grasp, number> = { new: 1, shaky: 0.5, solid: 0.1 };

export interface StudyItem {
  id: string;
  /** Marks to gain, in any unit. */
  gain: number;
  minutes: number;
}

const STEP_MIN = 5;

/** The set of lectures with the most to gain in the time there is (0/1 knapsack, solved exactly in 5-minute steps). */
export function bestUse(items: readonly StudyItem[], minutes: number): Set<string> {
  const room = Math.floor(Math.max(0, minutes) / STEP_MIN);
  const worth = items.filter((i) => i.gain > 0);
  const size = worth.map((i) => Math.ceil(Math.max(0, i.minutes) / STEP_MIN));
  let best = new Float64Array(room + 1);
  const took = worth.map((item, i) => {
    const next = best.slice();
    const mine = new Uint8Array(room + 1);
    for (let r = size[i]; r <= room; r++) {
      const gain = best[r - size[i]] + item.gain;
      if (gain > next[r] + 1e-12) [next[r], mine[r]] = [gain, 1];
    }
    best = next;
    return mine;
  });
  const out = new Set<string>();
  for (let i = worth.length - 1, r = room; i >= 0; i--) {
    if (!took[i][r]) continue;
    out.add(worth[i].id);
    r -= size[i];
  }
  return out;
}
