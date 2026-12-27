/**
 * Where a module's own notes talk about the question a student is on. Pure and deterministic: the few words of the
 * question that say what it is about, looked up in a search index that holds only those notes. When nothing really
 * matches there is no answer.
 */
import { questionSpots, type PageLines, type PageSpan } from './question-extract';
import { SMALL_WORDS, SearchIndex, fold, stem, terms } from './search';

export interface QuestionText {
  /** The question's own words. */
  text: string;
  /** The opening of the question it is a part of. */
  stem?: string;
}

export interface NotesPage {
  resourceId: string;
  title: string;
  /** 1-based. */
  page: number;
  text: string;
}

export interface NotesPlace {
  resourceId: string;
  title: string;
  page: number;
  /** What the question and the page have in common, the most telling first. */
  words: string[];
}

/* ------------------------------------------------------------------ */
/* The question                                                        */
/* ------------------------------------------------------------------ */

/** The words of one question and of the opening it belongs to, from the lines of its sheet. */
export function questionText(pages: PageLines[], label: string): QuestionText | undefined {
  const spot = questionSpots(pages, [label]).get(label);
  if (!spot) return undefined;
  const read = (spans: PageSpan[]) =>
    spans
      .flatMap(({ page, top, bottom }) => {
        const p = pages.find((x) => x.page === page);
        const corner = p?.corner;
        if (!corner) return [];
        const middle = (l: PageLines['lines'][number]) => corner.y - l.y - (l.size ?? 11) / 2;
        return p.lines.filter((l) => middle(l) >= top && middle(l) < bottom).map((l) => l.text);
      })
      .join('\n');
  const text = read(spot.spans);
  const opening = read(spot.stem);
  return text || opening ? { text, ...(opening ? { stem: opening } : {}) } : undefined;
}

/** Words that end a phrase, on top of the search's own small words. */
const BREAKS = new Set(
  terms(
    `nor neither either under must may might shall whose whom now per via than here once without within because since until although however moreover
    furthermore instead rather hence otherwise thus therefore don doesn didn isn aren wasn won can cannot etc namely together well
    see note recall find prove proof determine compute calculate evaluate state describe discuss draw sketch write name derive deduce verify
    check decide justify conclude consider suppose assume denote define solve identify compare provide refer include including following
    obtain take takes taken taking put call called using based according due http https www com edu org`,
  ),
);

/** Words that say nothing on their own but belong to a phrase: "random variable", "power set", "marginal cost curve". */
const PLAIN_WORDS = new Set(
  terms(
    `point points mark marks pts credit bonus optional hint hints remark exercise problem question part section chapter page figure table answer
    solution reason brief briefly short detail details carefully argument example examples true false statement claim yes above below previous
    next first second third fourth fifth last left right two three four five six seven eight nine ten zero many much several few new old
    different same similar certain particular general simple simply easy hard possible impossible necessary sufficient enough appropriate
    suitable correct incorrect wrong clear clearly able want wish try set known unknown result results satisfy hold exist existence value
    number case term form side kind type time order big small large larger smaller greater less least total whole single multiple various none
    back end start begin line step course lecture class sheet homework assignment submission grade textbook book reading read interpret
    label specify relate relation related expression equation function variable real constant positive negative finite infinite equal equality
    unique distinct arbitrary element member problem change changes year years day today month week people person company amount
    information material list pair idea notion property properties approach method technique process act action effect cause difference
    important interesting recent current common main basic standard complete journal wall street coast full empty high higher low lower long longer increase decrease
    increasing decreasing rise fall keep become happen occur appear seem move moving add added assumption english word words sentence
    paragraph essay discussion opinion view briefly significant digits calculator unit units`,
  ),
);

interface Word {
  t: string;
  /** As it stands in the question. */
  raw: string;
  /** Says something about the subject on its own. */
  strong: boolean;
}

/** TeX sets an accent as a mark of its own before its letter ("H¨older"), and long words are broken over two lines. */
const tidy = (s: string) => s.replace(/(\p{L})\s?[¨´`ˆ˜¸]\s?(?=\p{L})/gu, '$1').replace(/(\p{Ll})[-‐] ?\n ?(?=\p{Ll})/gu, '$1');

/** The words of a text that could say what it is about, in the runs that stand together on the page. */
function wordRuns(text: string): Word[][] {
  const runs: Word[][] = [[]];
  for (const m of text.matchAll(/(\p{L}+(?:['’]s(?!\p{L}))?)|([^\s\p{L}])/gu)) {
    const raw = m[1]?.replace(/['’]s$/, '');
    const t = raw && stem(fold(raw));
    if (t && raw.length > 2 && !SMALL_WORDS.has(t) && !BREAKS.has(t)) runs[runs.length - 1].push({ t, raw, strong: !PLAIN_WORDS.has(t) });
    // A hyphen joins ("mean-variance"), anything else ends the run.
    else if (t || !/[-‐–]/.test(m[2])) runs.push([]);
  }
  return runs.filter((r) => r.some((w) => w.strong));
}

/* ------------------------------------------------------------------ */
/* The notes                                                           */
/* ------------------------------------------------------------------ */

/** The opening of a question is shared with its other parts, so it counts for less than the part's own words. */
const OPENING = 0.6;
const LENGTH_COUNTS = 0.3;
/** In a handful of pages every word looks rare; they are weighed as if there were this many. */
const FEW = 30;
/** Pages looked at closely for one question. */
const LOOK_AT = 40;
const MAX_PHRASE = 4;
const MAX_WORDS = 3;
const MAX_PLACES = 3;
/**
 * Below this a page only shares a few words with the question. Measured on eight MIT courses: questions from another
 * subject stay under it 99 times in 100.
 */
const REAL_MATCH = 2;
/** Further places have to be nearly as good as the first. */
const NEARLY = 0.6;

const INTRODUCES = /^\s*(?:\d+(?:\.\d+)*\.?\s+)?(?:definition|theorem|lemma|proposition|corollary|law|principle|rule)\b/i;
/** A list of books shares words with every question. */
const REFERENCES = /^\s*(?:additional |further )?(?:references|bibliography|reading list)/i;
/** A page that only lists what is dealt with elsewhere mentions everything and explains nothing. */
const OUTLINE = /^\W*(?:key (?:points|concepts|ideas)|critical concepts|(?:table of )?contents|outline|overview|agenda|summary|recap)/i;
const OUTLINE_SHARE = 0.5;
const SMALL_PRINT = /https?:\/\/|www\.|©|copyright|all rights reserved|terms of use|opencourseware/i;
const lineKey = (l: string) => l.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

interface Read {
  page: NotesPage;
  toks: string[];
  /** Whether a word stands in a heading, or in the first line of a definition or theorem. */
  head: boolean[];
  title: Set<string>;
  outline: boolean;
}

interface Judged extends NotesPlace {
  /** How strongly the page is about the question, times how much of the question is on it (0 to 1). */
  match: number;
  score: number;
}

export class NotesIndex {
  private ix = new SearchIndex();
  private pages = new Map<string, Read>();
  /** Lines on most pages of a file, or in most files: headers and footers, not what a page is about. */
  private furniture = new Set<string>();
  private words = 0;

  constructor(pages: NotesPage[]) {
    const files = new Map<string, NotesPage[]>();
    for (const p of pages) files.set(p.resourceId, [...(files.get(p.resourceId) ?? []), p]);
    const inFiles = new Map<string, number>();
    for (const ps of files.values()) {
      const onPages = new Map<string, number>();
      for (const p of ps) for (const k of new Set(p.text.split('\n').map(lineKey))) onPages.set(k, (onPages.get(k) ?? 0) + 1);
      for (const [k, n] of onPages) {
        if (n > 3 && n > ps.length / 2) this.furniture.add(k);
        inFiles.set(k, (inFiles.get(k) ?? 0) + 1);
      }
    }
    for (const [k, n] of inFiles) if (n > 3 && n > files.size / 2) this.furniture.add(k);
    for (const page of pages) {
      const lines = this.own(page.text).split('\n');
      const toks: string[] = [];
      const head: boolean[] = [];
      for (const l of lines) {
        const ts = terms(l);
        const introduces = INTRODUCES.test(l) || (ts.length > 0 && ts.length <= 7 && /^[\d.\s]*\p{Lu}/u.test(l) && !/[.,;=]\s*$/.test(l));
        for (const t of ts) {
          toks.push(t);
          head.push(introduces);
        }
      }
      const top = page.text.split('\n').slice(0, 5);
      if (!toks.length || top.some((l) => REFERENCES.test(l))) continue;
      const id = `${page.resourceId}:${page.page}`;
      this.words += toks.length;
      this.pages.set(id, { page, toks, head, title: new Set(terms(page.title)), outline: top.some((l) => OUTLINE.test(l)) });
      this.ix.add({ id, type: 'page', title: '', text: lines.join('\n'), source: '', target: { kind: 'resource', resourceId: page.resourceId, page: page.page } });
    }
  }

  /** A text without headers, footers and web addresses. A sheet often shares those with the notes of its course. */
  private own(text: string): string {
    return tidy(text.split('\n').filter((l) => !this.furniture.has(lineKey(l)) && !SMALL_PRINT.test(l)).join('\n'));
  }

  /** The places in the notes that are about a question, best first. Empty when nothing really matches. */
  places(q: QuestionText, only?: string): NotesPlace[] {
    const real = this.judge(q).filter((j) => j.match >= REAL_MATCH && (!only || j.resourceId === only));
    return real
      .filter((j) => j.score >= real[0].score * NEARLY)
      .slice(0, MAX_PLACES)
      .map(({ resourceId, title, page, words }) => ({ resourceId, title, page, words }));
  }

  private judge(q: QuestionText): Judged[] {
    if (!this.ix.size) return [];
    const N = Math.max(this.ix.size, FEW);
    const most = Math.log(1 + N) * 0.7;
    const rare = (t: string) => {
      const df = this.ix.spread(t);
      return df ? Math.min(most, Math.log(1 + (N - df + 0.5) / (df + 0.5))) : 0;
    };
    const runs = wordRuns(this.own(q.text));
    const opening = wordRuns(this.own(q.stem ?? ''));
    const known = runs.some((r) => r.some((w) => w.strong && this.ix.spread(w.t)));
    // Every clue once: single words, and the pairs that stand next to each other.
    const clues = new Map<string, { ts: string[]; weight: number; rare: number }>();
    for (const [rs, weight] of [[runs, 1], [opening, known ? OPENING : 1]] as const) {
      for (const run of rs) {
        run.forEach((w, i) => {
          const next = run[i + 1];
          for (const ws of [w.strong && [w], next && (w.strong || next.strong) && [w, next]]) {
            if (!ws) continue;
            const ts = ws.map((x) => x.t);
            const key = ts.join(' ');
            const had = clues.get(key);
            if (had) had.weight = Math.max(had.weight, weight) + 0.15;
            else clues.set(key, { ts, weight, rare: Math.min(most * 1.4, ts.reduce((n, t) => n + rare(t), 0)) });
          }
        });
      }
    }
    const singles = [...clues.values()].filter((c) => c.ts.length === 1);
    // A word the notes never use counts against them: it may be what the question is about.
    const all = singles.reduce((n, c) => n + c.weight * (c.rare || most * 0.5), 0);
    const words = singles.filter((c) => c.rare).map((c) => c.ts[0]);
    if (!words.length) return [];

    const out: Judged[] = [];
    for (const hit of this.ix.ask(`${words.join(' ')} `, { limit: LOOK_AT, bare: true })) {
      const { page, toks, head, title, outline } = this.pages.get(hit.doc.id)!;
      // A long page mentions more of everything.
      const long = 1 - LENGTH_COUNTS + (LENGTH_COUNTS * toks.length * this.pages.size) / this.words;
      const at = (ts: string[]) => {
        let n = 0;
        let introduced = false;
        for (let i = 0; i + ts.length <= toks.length; i++) {
          if (toks[i] !== ts[0] || !ts.every((t, j) => toks[i + j] === t)) continue;
          n++;
          introduced ||= head[i];
        }
        return { n, introduced };
      };
      let score = 0;
      let covered = 0;
      const worth = new Map<string, number>();
      for (const c of clues.values()) {
        const { n, introduced } = at(c.ts);
        if (!n) continue;
        const s = c.weight * c.rare * (outline ? OUTLINE_SHARE : 1) * (n / (n + (c.ts.length > 1 ? 0.8 : 1.5) * long)) * (introduced ? 1.3 : 1) * (c.ts.every((t) => title.has(t)) ? 1.3 : 1);
        score += s;
        if (c.ts.length === 1) covered += (c.weight * c.rare) / all;
        worth.set(c.ts.join(' '), s);
      }
      out.push({ resourceId: page.resourceId, title: page.title, page: page.page, words: this.shared([...runs, ...opening], worth, page.text, (ts) => at(ts).n > 0), match: score * covered, score });
    }
    return out.sort((a, b) => b.score - a.score || a.page - b.page);
  }

  /** The longest phrases of the question that stand on the page, then single words, each as the question writes it. */
  private shared(runs: Word[][], worth: Map<string, number>, text: string, on: (ts: string[]) => boolean): string[] {
    const found: Array<{ raw: string; ts: string[]; s: number }> = [];
    for (const run of runs) {
      for (let i = 0; i < run.length; i++) {
        for (let n = Math.min(MAX_PHRASE, run.length - i); n > 0; n--) {
          const ws = run.slice(i, i + n);
          const ts = ws.map((w) => w.t);
          if (!ws.some((w) => w.strong) || (n > 2 ? !on(ts) : !worth.has(ts.join(' ')))) continue;
          let s = 0;
          for (let j = 0; j < n; j++) s += (worth.get(ts[j]) ?? 0) + (j ? (worth.get(`${ts[j - 1]} ${ts[j]}`) ?? 0) : 0);
          // A capital that only starts a sentence goes; a name keeps its own.
          const raw = ws.map((w) => (/^\p{Lu}\p{Ll}+$/u.test(w.raw) && text.includes(w.raw.toLowerCase()) ? w.raw.toLowerCase() : w.raw)).join(' ');
          found.push({ raw, ts, s });
          i += n - 1;
          break;
        }
      }
    }
    found.sort((a, b) => b.s - a.s);
    const used = new Set<string>();
    const names: string[] = [];
    for (const f of found) {
      if (names.length === MAX_WORDS || f.s < found[0].s * 0.3) break;
      if (f.ts.some((t) => used.has(t))) continue;
      f.ts.forEach((t) => used.add(t));
      names.push(f.raw);
    }
    return names;
  }
}

/* ------------------------------------------------------------------ */
/* A whole sheet                                                       */
/* ------------------------------------------------------------------ */

export interface SheetPlacesRequest {
  /** The lines of the sheet's PDF. */
  sheet: PageLines[];
  labels: string[];
  notes: NotesPage[];
  /** Only places in this file: the notes the student chose for the sheet. */
  only?: string;
}

/** The places for every question that is found on the sheet and has any, by label. */
export function placesForSheet({ sheet, labels, notes, only }: SheetPlacesRequest): Record<string, NotesPlace[]> {
  const index = new NotesIndex(notes);
  const out: Record<string, NotesPlace[]> = {};
  for (const label of labels) {
    const q = questionText(sheet, label);
    const places = q ? index.places(q, only) : [];
    if (places.length) out[label] = places;
  }
  return out;
}
