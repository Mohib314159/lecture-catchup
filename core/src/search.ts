/**
 * Deterministic local full-text search. No network, no models: a small inverted index with
 * BM25F-style ranking. Pure TypeScript (also runs inside a Web Worker).
 *
 * - Tokens are case and diacritic folded; maths tokens such as "L^2", "L²" and "C_0" stay one token.
 * - Light stemming (plurals, -ing, -ed, trailing e) so "subgroups" finds "subgroup".
 * - All query terms must match (AND). "double quotes" require the exact phrase. The last bare
 *   term is also a prefix match, so results appear while typing.
 * - Field boosts: title > body (notes etc.) > text (PDF pages).
 * - A term that occurs nowhere (a typo) falls back to the closest spellings that do, and the hits say so.
 * - find() is what the app shows: documents with every term first, then the closest ones, marked `partial`.
 *   search() alone never invents matches: a document is returned only if every term really occurs in it.
 */
import { teachingWeek } from './notes-match';
import type { AppState, LibraryResource, ModuleId, NoteTarget } from './types';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type SearchType = 'lecture' | 'sheet' | 'question' | 'note' | 'bookmark' | 'confusion' | 'resource' | 'page';

export const SEARCH_TYPES: SearchType[] = ['lecture', 'sheet', 'question', 'note', 'bookmark', 'confusion', 'resource', 'page'];

/** Where a hit jumps to. Always built from real ids and numbers in the data, never guessed. */
export type SearchTarget =
  | { kind: 'lecture'; lectureId: string; sec?: number }
  | { kind: 'sheet'; sheetId: string; questionId?: string; page?: number }
  | { kind: 'resource'; resourceId: string; page?: number }
  | { kind: 'notes' };

export interface SearchDoc {
  /** Unique, stable id, e.g. `lecture:abc`, `page:<resourceId>:3`. */
  id: string;
  type: SearchType;
  moduleId?: ModuleId;
  /** Indexed, highest boost. */
  title: string;
  /** Indexed: notes, hints, module names. */
  body?: string;
  /** Indexed, lowest boost: extracted PDF page text. */
  text?: string;
  /** Display only, not indexed (e.g. the PDF name for a page hit). */
  label?: string;
  /** Display only: attribution such as "Algebra 3 · Lecture 4 · 12:30". */
  source: string;
  target: SearchTarget;
}

export type Range = [number, number];
export type SearchField = 'title' | 'body' | 'text';

export interface SearchHit {
  doc: SearchDoc;
  score: number;
  /** Highlight ranges inside doc.title. */
  titleRanges: Range[];
  /** Best non-title excerpt, if the match is (also) in body or text. */
  snippet?: { field: SearchField; text: string; ranges: Range[] };
  /** Found through a close spelling of something typed, not the word itself. */
  close?: true;
  /** Doesn't contain every word that was typed: one of the closest matches. */
  partial?: true;
}

export interface SearchFilters {
  moduleId?: ModuleId;
  /** Only these types. Empty or missing = all. */
  types?: SearchType[];
  limit?: number;
  /** Any other condition. Only for an index in the same thread. */
  only?: (doc: SearchDoc) => boolean;
  /** Leave out highlights and excerpts, which take most of the time in a long list. */
  bare?: boolean;
}

export interface IndexStats {
  docs: number;
  byType: Record<string, number>;
}

/* ------------------------------------------------------------------ */
/* Tokenizer + stemmer                                                 */
/* ------------------------------------------------------------------ */

interface Tok {
  /** Folded, stemmed term. */
  t: string;
  /** Offsets in the original string. */
  s: number;
  e: number;
}

const SUP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-' };
const SUB: Record<string, string> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
const TOKEN_RE = /[\p{L}\p{N}\p{M}]+(?:[_^]\{?[\p{L}\p{N}\p{M}]+\}?)*/gu;

/** Lowercase, strip diacritics, turn L² / C₀ into l^2 / c_0, drop braces. */
export function fold(raw: string): string {
  let s = raw.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)/gu, (m) => '^' + Array.from(m, (c) => SUP[c] ?? c).join(''));
  s = s.replace(/([₀₁₂₃₄₅₆₇₈₉]+)/gu, (m) => '_' + Array.from(m, (c) => SUB[c] ?? c).join(''));
  s = s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
  return s.replace(/[{}]/g, '');
}

/** Light stemmer: plurals, -ing, -ed, trailing e. Leaves maths tokens and numbers alone. */
export function stem(w: string): string {
  if (w.length < 4 || /[\d_^]/.test(w)) return w;
  let s = w;
  if (s.endsWith('ies') && s.length > 4) s = s.slice(0, -3) + 'y';
  else if (s.endsWith('sses')) s = s.slice(0, -2);
  else if (s.endsWith('s') && !/(ss|us|is)$/.test(s) && s.length > 3) s = s.slice(0, -1);
  let stripped = false;
  if (s.endsWith('ing') && s.length > 5) {
    s = s.slice(0, -3);
    stripped = true;
  } else if (s.endsWith('ed') && s.length > 4) {
    s = s.slice(0, -2);
    stripped = true;
  }
  if (stripped && s.length > 3 && s[s.length - 1] === s[s.length - 2] && !/[aeioulsz]/.test(s[s.length - 1])) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}

/** Tokens of a text with offsets into the original text. */
export function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(text))) {
    const f = fold(m[0]);
    if (!f) continue;
    out.push({ t: stem(f), s: m.index, e: m.index + m[0].length });
  }
  return out;
}

/** Just the terms, for tests and callers that do not need offsets. */
export function terms(text: string): string[] {
  return tokenize(text).map((t) => t.t);
}

/* ------------------------------------------------------------------ */
/* Query parsing                                                       */
/* ------------------------------------------------------------------ */

export interface ParsedQuery {
  /** Loose terms (all required). */
  words: string[];
  /** Exact phrases (all required), each a list of terms. */
  phrases: string[][];
  /** The last loose term (or last phrase term if the quote is open) also matches as a prefix. */
  prefix: { kind: 'word'; index: number } | { kind: 'phrase'; index: number } | null;
}

export function parseQuery(q: string): ParsedQuery {
  const words: string[] = [];
  const phrases: string[][] = [];
  let prefix: ParsedQuery['prefix'] = null;
  const re = /"([^"]*)("|$)|([^\s"]+)/g;
  const endsOpen = !/\s$/.test(q);
  q = q.replace(/\b(?:lect?)\.?\s*(?=\d)/gi, 'lecture ').replace(/\bwk\.?\s*(?=\d)/gi, 'week ');
  let m: RegExpExecArray | null;
  const looseSeq: { terms: string[] }[] = [];
  let lastKind: 'word' | 'phrase' | null = null;
  let openQuote = false;
  while ((m = re.exec(q))) {
    if (m[3] !== undefined) {
      const ts = terms(m[3]);
      for (const t of ts) {
        words.push(t);
        looseSeq.push({ terms: [t] });
      }
      if (ts.length) lastKind = 'word';
    } else {
      const ts = terms(m[1]);
      if (ts.length) {
        phrases.push(ts);
        lastKind = 'phrase';
        openQuote = m[2] === '';
      }
    }
  }
  if (endsOpen && lastKind === 'word' && words.length) prefix = { kind: 'word', index: words.length - 1 };
  else if (endsOpen && lastKind === 'phrase' && openQuote) prefix = { kind: 'phrase', index: phrases.length - 1 };
  return { words, phrases, prefix };
}

/* ------------------------------------------------------------------ */
/* Index                                                               */
/* ------------------------------------------------------------------ */

/** Stemmed words that say nothing about the subject of a question. */
export const SMALL_WORDS = new Set(
  terms(
    `a about after all also always an and any are as at be because been before being between both but by can could did do does doing done
    each ever every explain explained explains for from get gets give given gives going had has have having he her him his how i if in into
    is it its just know let like look looks make makes me mean means more most my need no not of off on one only or other our out over
    really said same say says she should show showing shows so some still such tell than that the their them then there these they thing
    things this those through to too up us use used very was way ways we were what when where whether which while who whole why will with
    work works would you your lecturer lecture professor`,
  ),
);

const FIELDS: SearchField[] = ['title', 'body', 'text'];
const BOOST: Record<SearchField, number> = { title: 3, body: 1.6, text: 1 };
const K1 = 1.2;
const B = 0.75;
const MAX_PREFIX_EXPANSION = 60;

interface Stored {
  doc: SearchDoc;
  /** Whitespace-collapsed field text (offsets of snippets refer to these). */
  f: Record<SearchField, string>;
  /** Weighted length. */
  len: number;
}

type Posting = [number, number, number]; // tf per field: title, body, text

/** Words that a number names something after: "week 4" should find week 4 before anything else with a 4 in it. */
const NUMBERED = new Set(terms('lecture week sheet question chapter'));

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** With fewer hits than this, the closest matches are added: at most CLOSEST_HITS, none scoring under this share of the best. */
const ENOUGH_HITS = 10;
const CLOSEST_HITS = 20;
const CLOSEST_SHARE = 0.4;

/** Shortest word that is ever matched by a close spelling. */
const MIN_CLOSE_LEN = 4;
const MAX_CLOSE_TERMS = 5;

/** Letters to change, add, drop or swap to turn a into b; anything over `max` is returned as max + 1. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2] + 1);
      cur.push(d);
      if (d < low) low = d;
    }
    if (low > max) return max + 1;
    before = prev;
    prev = cur;
  }
  return Math.min(prev[b.length], max + 1);
}

export class SearchIndex {
  private docs = new Map<string, Stored>();
  private post = new Map<string, Map<string, Posting>>();
  private totalLen = 0;

  get size(): number {
    return this.docs.size;
  }

  has(id: string): boolean {
    return this.docs.has(id);
  }

  get(id: string): SearchDoc | undefined {
    return this.docs.get(id)?.doc;
  }

  ids(): string[] {
    return [...this.docs.keys()];
  }

  stats(): IndexStats {
    const byType: Record<string, number> = {};
    for (const s of this.docs.values()) byType[s.doc.type] = (byType[s.doc.type] ?? 0) + 1;
    return { docs: this.docs.size, byType };
  }

  /** How many documents contain a term. */
  spread(term: string): number {
    return this.post.get(term)?.size ?? 0;
  }

  /** Add or replace a document. Unchanged documents are skipped. */
  add(doc: SearchDoc): void {
    const f = { title: clean(doc.title), body: clean(doc.body), text: clean(doc.text) };
    const prev = this.docs.get(doc.id);
    if (prev && prev.f.title === f.title && prev.f.body === f.body && prev.f.text === f.text) {
      prev.doc = doc; // display fields / target may change without reindexing
      return;
    }
    if (prev) this.remove(doc.id);
    const tf = new Map<string, Posting>();
    let len = 0;
    FIELDS.forEach((fld, i) => {
      for (const tok of tokenize(f[fld])) {
        let p = tf.get(tok.t);
        if (!p) tf.set(tok.t, (p = [0, 0, 0]));
        p[i]++;
        len += BOOST[fld];
      }
    });
    for (const [term, p] of tf) {
      let m = this.post.get(term);
      if (!m) this.post.set(term, (m = new Map()));
      m.set(doc.id, p);
    }
    this.docs.set(doc.id, { doc, f, len });
    this.totalLen += len;
  }

  remove(id: string): boolean {
    const s = this.docs.get(id);
    if (!s) return false;
    const seen = new Set<string>();
    for (const fld of FIELDS) {
      for (const tok of tokenize(s.f[fld])) {
        if (seen.has(tok.t)) continue;
        seen.add(tok.t);
        const m = this.post.get(tok.t);
        if (m) {
          m.delete(id);
          if (!m.size) this.post.delete(tok.t);
        }
      }
    }
    this.totalLen -= s.len;
    this.docs.delete(id);
    return true;
  }

  /** Remove every document whose id starts with the prefix. Returns how many. */
  removePrefix(prefix: string): number {
    let n = 0;
    for (const id of this.ids()) if (id.startsWith(prefix) && this.remove(id)) n++;
    return n;
  }

  clear(): void {
    this.docs.clear();
    this.post.clear();
    this.totalLen = 0;
  }

  /**
   * The indexed terms spelled most like a word that occurs nowhere, commonest first. One letter may differ,
   * two in long words, never the first. While a word is still being typed, the start of a term counts.
   */
  private closeTerms(word: string, typing: boolean): string[] {
    if (word.length < MIN_CLOSE_LEN || /[\d_^]/.test(word)) return [];
    let best = word.length >= 8 ? 2 : 1;
    let found: string[] = [];
    for (const term of this.post.keys()) {
      if (term[0] !== word[0] || term.length < word.length - best) continue;
      let d = editDistance(word, term, best);
      if (typing && d > 0 && term.length > word.length) d = Math.min(d, editDistance(word, term.slice(0, word.length), best));
      if (d > best) continue;
      if (d < best) {
        best = d;
        found = [];
      }
      found.push(term);
    }
    return found.sort((a, b) => this.post.get(b)!.size - this.post.get(a)!.size).slice(0, MAX_CLOSE_TERMS);
  }

  search(query: string, filters: SearchFilters = {}): SearchHit[] {
    return this.rank(parseQuery(query), filters, false);
  }

  /**
   * What the search box shows: everything that contains every word, then, if that is only a few, the closest
   * matches. So a whole question finds its page although no page repeats all of its words.
   */
  find(query: string, filters: SearchFilters = {}): SearchHit[] {
    // One or two letters of the next word say nothing yet: whatever matches them in full goes on top of what was
    // already there, so the list does not empty and jump while the word is being typed.
    const started = /^(.*\S\s+)\p{L}{1,2}$/u.exec(query);
    if (!started) return this.closest(query, filters);
    const full = this.search(query, filters);
    const have = new Set(full.map((h) => h.doc.id));
    return [...full, ...this.closest(started[1], filters).filter((h) => !have.has(h.doc.id))].slice(0, filters.limit ?? 100);
  }

  private closest(query: string, filters: SearchFilters): SearchHit[] {
    const all = this.search(query, filters);
    if (all.length >= ENOUGH_HITS) return all;
    const have = new Set(all.map((h) => h.doc.id));
    const near = this.ask(query, { ...filters, limit: ENOUGH_HITS + CLOSEST_HITS }).filter((h) => !have.has(h.doc.id));
    const least = (near[0]?.score ?? 0) * CLOSEST_SHARE;
    return [...all, ...near.filter((h) => h.score >= least).slice(0, CLOSEST_HITS).map((h) => ({ ...h, partial: true as const }))].slice(0, filters.limit ?? 100);
  }

  /**
   * Best matches for a question in plain words: small words are ignored and not every other word has to occur.
   * Quoted phrases still do.
   */
  ask(query: string, filters: SearchFilters = {}): SearchHit[] {
    const pq = parseQuery(query);
    const keep = pq.words.map((w, i) => ({ w, i })).filter(({ w }) => !SMALL_WORDS.has(w));
    if (!keep.length) return this.rank(pq, filters, false);
    const at = pq.prefix?.kind === 'word' ? keep.findIndex(({ i }) => i === pq.prefix!.index) : -1;
    const prefix = pq.prefix?.kind === 'word' ? (at >= 0 ? { kind: 'word' as const, index: at } : null) : pq.prefix;
    return this.rank({ words: keep.map(({ w }) => w), phrases: pq.phrases, prefix }, filters, true);
  }

  private rank(pq: ParsedQuery, filters: SearchFilters, any: boolean): SearchHit[] {
    const groups: { terms: string[]; exact: boolean; word: boolean }[] = []; // each group: alternatives for one required term
    const expand = (term: string, prefix: boolean): string[] => {
      // A number that exists is meant as it stands: "l1" is not also lectures 10 to 19.
      if (!prefix || term.length < 2 || (/^l?\d+$/.test(term) && this.post.has(term))) return [term];
      const out: string[] = [];
      for (const k of this.post.keys()) {
        if (k.startsWith(term)) out.push(k);
        if (out.length >= MAX_PREFIX_EXPANSION && !out.includes(term)) break;
      }
      if (this.post.has(term) && !out.includes(term)) out.push(term);
      return out;
    };
    let close = false;
    pq.words.forEach((w, i) => {
      const isPrefix = pq.prefix?.kind === 'word' && pq.prefix.index === i;
      let ts = expand(w, isPrefix);
      if (!ts.some((t) => this.post.has(t))) {
        const near = this.closeTerms(w, isPrefix);
        if (near.length) {
          ts = near;
          close = true;
        }
      }
      groups.push({ terms: ts, exact: !isPrefix, word: true });
    });
    pq.phrases.forEach((ph, pi) => {
      ph.forEach((w, i) => {
        const isPrefix = pq.prefix?.kind === 'phrase' && pq.prefix.index === pi && i === ph.length - 1;
        groups.push({ terms: expand(w, isPrefix), exact: !isPrefix, word: false });
      });
    });
    if (!groups.length) return [];

    // Candidates: docs containing every group (any alternative within a group).
    const sets = groups.map((g) => {
      const ids = new Set<string>();
      for (const t of g.terms) for (const id of this.post.get(t)?.keys() ?? []) ids.add(id);
      return ids;
    });
    let cand: Set<string>;
    if (any) cand = new Set(sets.flatMap((s) => [...s]));
    else {
      sets.sort((a, b) => a.size - b.size);
      cand = sets[0];
      for (let i = 1; i < sets.length && cand.size; i++) {
        const next = new Set<string>();
        for (const id of cand) if (sets[i].has(id)) next.add(id);
        cand = next;
      }
    }
    if (!cand.size) return [];

    const N = this.docs.size;
    const avg = this.totalLen / Math.max(1, N) || 1;
    const types = filters.types?.length ? new Set(filters.types) : null;
    const hits: SearchHit[] = [];

    for (const id of cand) {
      const st = this.docs.get(id)!;
      if (filters.moduleId && st.doc.moduleId !== filters.moduleId) continue;
      if (types && !types.has(st.doc.type)) continue;
      if (filters.only && !filters.only(st.doc)) continue;
      if (pq.phrases.length) {
        const ok = pq.phrases.every((ph, pi) => {
          const pre = pq.prefix?.kind === 'phrase' && pq.prefix.index === pi;
          return FIELDS.some((f) => findPhrase(tokenize(st.f[f]), ph, pre).length > 0);
        });
        if (!ok) continue;
      }
      let score = 0;
      const norm = 1 - B + (B * st.len) / avg;
      for (const g of groups) {
        for (const t of g.terms) {
          const p = this.post.get(t)?.get(id);
          if (!p) continue;
          const tfw = p[0] * BOOST.title + p[1] * BOOST.body + p[2] * BOOST.text;
          const df = this.post.get(t)!.size;
          const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
          const w = g.exact || g.terms.length === 1 ? 1 : 0.8;
          score += w * idf * ((tfw * (K1 + 1)) / (tfw + K1 * norm));
        }
      }
      // A phrase that occurs verbatim in the title is a strong signal.
      if (pq.phrases.length && pq.phrases.every((ph) => findPhrase(tokenize(st.f.title), ph, false).length)) score *= 1.25;
      const named = pq.words.flatMap((w, i) => (NUMBERED.has(w) && /^\d+$/.test(pq.words[i + 1] ?? '') ? [[w, pq.words[i + 1]]] : []));
      if (named.some((n) => findPhrase(tokenize(`${st.f.title} . ${st.f.body}`), n, false).length)) score *= 2;
      hits.push({ doc: st.doc, score, titleRanges: [], snippet: undefined, ...(close ? { close: true as const } : {}) });
    }

    hits.sort((a, b) => b.score - a.score || typeOrder(a.doc.type) - typeOrder(b.doc.type) || (a.doc.id < b.doc.id ? -1 : 1));
    const top = hits.slice(0, filters.limit ?? 100);
    if (filters.bare) return top;
    const matcher = buildMatcher(groups);
    for (const h of top) {
      const st = this.docs.get(h.doc.id)!;
      h.titleRanges = mark(tokenize(st.f.title), matcher, pq);
      h.snippet = snippetFor(st, matcher, pq);
    }
    return top;
  }
}

const TYPE_ORDER: SearchType[] = ['lecture', 'sheet', 'question', 'resource', 'page', 'note', 'bookmark', 'confusion'];
const typeOrder = (t: SearchType) => TYPE_ORDER.indexOf(t);

/** Positions where the phrase occurs as consecutive terms. */
function findPhrase(toks: Tok[], phrase: string[], prefixLast: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i + phrase.length <= toks.length; i++) {
    let ok = true;
    for (let j = 0; j < phrase.length; j++) {
      const t = toks[i + j].t;
      const p = phrase[j];
      if (j === phrase.length - 1 && prefixLast ? !t.startsWith(p) : t !== p) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(i);
  }
  return out;
}

type Matcher = (term: string) => boolean;

function buildMatcher(groups: { terms: string[]; word: boolean }[]): Matcher {
  const set = new Set<string>();
  for (const g of groups) if (g.word) for (const t of g.terms) set.add(t);
  return (t) => set.has(t);
}

/** Highlight ranges: tokens matching a loose term, plus tokens inside an exact phrase occurrence. */
function mark(toks: Tok[], match: Matcher, pq: ParsedQuery): Range[] {
  const inPhrase = new Array<boolean>(toks.length).fill(false);
  pq.phrases.forEach((ph, pi) => {
    const pre = pq.prefix?.kind === 'phrase' && pq.prefix.index === pi;
    for (const i of findPhrase(toks, ph, pre)) for (let j = 0; j < ph.length; j++) inPhrase[i + j] = true;
  });
  const ranges: Range[] = [];
  toks.forEach((t, i) => {
    if (inPhrase[i] || match(t.t)) ranges.push([t.s, t.e]);
  });
  return ranges;
}

const SNIP = 170;

function snippetFor(st: Stored, match: Matcher, pq: ParsedQuery): SearchHit['snippet'] {
  let best: { field: SearchField; ranges: Range[]; distinct: number } | null = null;
  for (const field of ['body', 'text'] as SearchField[]) {
    const text = st.f[field];
    if (!text) continue;
    const toks = tokenize(text);
    const ranges = mark(toks, match, pq);
    if (!ranges.length) continue;
    const distinct = ranges.length;
    if (!best || distinct > best.distinct) best = { field, ranges, distinct };
  }
  if (!best) return undefined;
  const text = st.f[best.field];
  // Window with the most highlighted tokens.
  let anchor = best.ranges[0][0];
  let bestCount = 0;
  for (const [s] of best.ranges) {
    const c = best.ranges.filter(([a]) => a >= s && a < s + SNIP - 30).length;
    if (c > bestCount) {
      bestCount = c;
      anchor = s;
    }
  }
  let start = Math.max(0, anchor - 40);
  if (start > 0) {
    const sp = text.indexOf(' ', start);
    if (sp >= 0 && sp < anchor) start = sp + 1;
  }
  let end = Math.min(text.length, start + SNIP);
  if (end < text.length) {
    const sp = text.lastIndexOf(' ', end);
    if (sp > anchor) end = sp;
  }
  const pre = start > 0 ? '… ' : '';
  const post = end < text.length ? ' …' : '';
  const out = pre + text.slice(start, end) + post;
  const ranges: Range[] = [];
  for (const [s, e] of best.ranges) {
    if (s >= start && e <= end) ranges.push([s - start + pre.length, e - start + pre.length]);
  }
  return { field: best.field, text: out, ranges };
}

/* ------------------------------------------------------------------ */
/* Documents from app data                                             */
/* ------------------------------------------------------------------ */

export function formatSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`;
}

/** Documents for everything in AppState and the library (resource titles). No PDF text. */
export function buildDocs(state: AppState, resources: LibraryResource[] = []): SearchDoc[] {
  const mod = new Map(state.modules.map((m) => [m.id, m]));
  const lec = new Map(state.lectures.map((l) => [l.id, l]));
  const sheet = new Map(state.sheets.map((s) => [s.id, s]));
  const res = new Map(resources.map((r) => [r.id, r]));
  const modName = (id?: string) => (id ? mod.get(id)?.name : undefined);
  const out: SearchDoc[] = [];

  const recorded = new Map<string, (string | undefined)[]>();
  for (const l of state.lectures) recorded.set(l.moduleId, [...(recorded.get(l.moduleId) ?? []), l.recordedAt]);

  for (const l of state.lectures) {
    const m = mod.get(l.moduleId);
    const week = teachingWeek(l.recordedAt, recorded.get(l.moduleId)!);
    out.push({
      id: `lecture:${l.id}`,
      type: 'lecture',
      moduleId: l.moduleId,
      title: l.title,
      // "l18" and "week 4" are how students name a lecture.
      body: [`Lecture ${l.index}`, week && `Week ${week}`, m?.name, m?.code, `L${l.index}`].filter(Boolean).join(' '),
      source: `${m?.name ?? 'Module'} · Lecture ${l.index}`,
      target: { kind: 'lecture', lectureId: l.id },
    });
  }

  for (const s of state.sheets) {
    const m = mod.get(s.moduleId);
    out.push({
      id: `sheet:${s.id}`,
      type: 'sheet',
      moduleId: s.moduleId,
      title: s.title,
      body: [m?.name, m?.code].filter(Boolean).join(' '),
      source: `${m?.name ?? 'Module'} · problem sheet`,
      target: { kind: 'sheet', sheetId: s.id },
    });
    for (const q of s.questions ?? []) {
      out.push({
        id: `question:${s.id}:${q.id}`,
        type: 'question',
        moduleId: s.moduleId,
        title: `Question ${q.label}`,
        body: [q.note, q.savedHint].filter(Boolean).join(' '),
        label: s.title,
        source: `${m?.name ?? 'Module'} · ${s.title} · question ${q.label}`,
        target: { kind: 'sheet', sheetId: s.id, questionId: q.id },
      });
    }
  }

  const describe = (t: NoteTarget): { moduleId?: ModuleId; where: string } => {
    switch (t.kind) {
      case 'lecture': {
        const l = lec.get(t.id);
        return { moduleId: l?.moduleId, where: l ? `${modName(l.moduleId) ?? 'Module'} · Lecture ${l.index}${t.sec != null ? ` · ${formatSec(t.sec)}` : ''}` : 'Lecture' };
      }
      case 'sheet': {
        const s = sheet.get(t.id);
        const q = s?.questions?.find((x) => x.id === t.questionId);
        return { moduleId: s?.moduleId, where: `${s?.title ?? 'Sheet'}${q ? ` · question ${q.label}` : ''}${t.page ? ` · page ${t.page}` : ''}` };
      }
      case 'resource': {
        const r = res.get(t.id);
        return { moduleId: r?.moduleId, where: `${r?.title ?? 'Resource'}${t.page ? ` · page ${t.page}` : ''}` };
      }
      case 'module':
        return { moduleId: t.id, where: modName(t.id) ?? 'Module' };
      default:
        return { where: 'General' };
    }
  };

  for (const n of state.notes ?? []) {
    const d = describe(n.target);
    out.push({ id: `note:${n.id}`, type: 'note', moduleId: d.moduleId, title: '', body: n.body, label: 'Note', source: `Note · ${d.where}`, target: { kind: 'notes' } });
  }
  for (const c of state.confusions ?? []) {
    const d = describe(c.target);
    out.push({ id: `confusion:${c.id}`, type: 'confusion', moduleId: d.moduleId, title: '', body: c.text, label: 'Confusion', source: `Confusion · ${d.where}`, target: { kind: 'notes' } });
  }
  for (const b of state.bookmarks ?? []) {
    const l = lec.get(b.lectureId);
    if (!l || (!b.label && !b.tag)) continue;
    out.push({
      id: `bookmark:${b.id}`,
      type: 'bookmark',
      moduleId: l.moduleId,
      title: b.label ?? '',
      body: b.tag ?? '',
      label: `Bookmark at ${formatSec(b.sec)}`,
      source: `${modName(l.moduleId) ?? 'Module'} · Lecture ${l.index} · ${formatSec(b.sec)}`,
      target: { kind: 'lecture', lectureId: l.id, sec: b.sec },
    });
  }

  for (const r of resources) {
    if (r.removed || state.resourceEdits?.[r.id]?.hidden) continue;
    out.push({
      id: `resource:${r.id}`,
      type: 'resource',
      moduleId: r.moduleId,
      title: r.title,
      body: [r.kind, r.section, r.week && `Week ${r.week}`, modName(r.moduleId)].filter(Boolean).join(' '),
      source: `${modName(r.moduleId) ?? 'Library'} · ${r.kind}${r.section ? ` · ${r.section}` : ''}`,
      target: { kind: 'resource', resourceId: r.id },
    });
  }
  return out;
}

export interface PageText {
  page: number;
  text: string;
}

/** Page documents for one cached PDF. Pages with no text are skipped (they cannot match). */
export function buildPageDocs(state: AppState, resource: LibraryResource, pages: PageText[]): SearchDoc[] {
  const m = state.modules.find((x) => x.id === resource.moduleId);
  const sh = state.sheets.find((s) => s.resourceId === resource.id);
  const out: SearchDoc[] = [];
  for (const p of pages) {
    if (!p.text.trim()) continue;
    out.push({
      id: `page:${resource.id}:${p.page}`,
      type: 'page',
      moduleId: resource.moduleId ?? sh?.moduleId,
      title: '',
      text: p.text,
      label: resource.title,
      source: `${m?.name ?? 'Library'} · ${sh ? sh.title : resource.title} · page ${p.page}`,
      target: sh ? { kind: 'sheet', sheetId: sh.id, page: p.page } : { kind: 'resource', resourceId: resource.id, page: p.page },
    });
  }
  return out;
}
