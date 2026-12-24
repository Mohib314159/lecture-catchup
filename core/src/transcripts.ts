/**
 * Lecture transcripts: parsing Echo360's transcript JSON (and VTT/SRT captions) and searching the
 * locally saved cues. Pure, deterministic, on-device. See docs/TRANSCRIPTS.md.
 */
import { SearchIndex, parseQuery, tokenize, type ParsedQuery, type Range } from './search';
import type { Lecture } from './types';

export interface TranscriptCue {
  /** Recording seconds. */
  start: number;
  end: number;
  text: string;
}

/** One lecture's saved transcript, keyed by Echo360 lesson id. 'none' = Echo360 had nothing to give. */
export interface TranscriptRecord {
  lessonId: string;
  status: 'ok' | 'none';
  cues: TranscriptCue[];
  fetchedAt: string;
}

export const MAX_CUES = 20_000;
export const MAX_CUE_TEXT = 1_000;
/** A "no transcript" answer is asked again after this long (captions can be added later). */
export const NONE_RETRY_MS = 7 * 24 * 3600_000;

/* ------------------------------------------------------------------ */
/* Parsing                                                             */
/* ------------------------------------------------------------------ */

const cleanText = (s: string) =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CUE_TEXT);

/** Sorted, valid, de-duplicated (rolling captions repeat a line) and capped. */
export function tidyCues(cues: readonly Partial<TranscriptCue>[]): TranscriptCue[] {
  const list: TranscriptCue[] = [];
  for (const c of cues) {
    if (!c || typeof c.text !== 'string' || typeof c.start !== 'number' || !Number.isFinite(c.start) || c.start < 0) continue;
    const text = cleanText(c.text);
    if (!text) continue;
    const end = typeof c.end === 'number' && Number.isFinite(c.end) && c.end >= c.start ? c.end : c.start;
    list.push({ start: c.start, end, text });
  }
  list.sort((a, b) => a.start - b.start);
  const out: TranscriptCue[] = [];
  for (const c of list) {
    const prev = out[out.length - 1];
    if (prev && prev.text === c.text && c.start - prev.end < 1) prev.end = Math.max(prev.end, c.end);
    else out.push(c);
    if (out.length >= MAX_CUES) break;
  }
  return out;
}

/** "01:02:03.500", "02:03,5", "75" -> seconds. */
export function clockToSec(raw: string): number | undefined {
  const s = raw.trim().replace(',', '.');
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s)) return undefined;
  return s.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
}

/** WebVTT and SRT: blocks with a "start --> end" line followed by text. */
export function parseVtt(raw: string): TranscriptCue[] {
  const cues: TranscriptCue[] = [];
  for (const block of raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = clockToSec(a);
    const end = clockToSec((b ?? '').trim().split(/\s+/)[0] ?? '');
    if (start === undefined) continue;
    cues.push({ start, end: end ?? start, text: lines.slice(i + 1).join(' ') });
  }
  return tidyCues(cues);
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);

const MS_KEYS = { start: ['startMs', 'start_ms', 'startMillis'], end: ['endMs', 'end_ms', 'endMillis'] };
const SEC_KEYS = { start: ['start', 'startTime', 'start_time', 'begin'], end: ['end', 'endTime', 'end_time'] };

function timeOf(c: Obj, which: 'start' | 'end'): { v: number; ms: boolean } | undefined {
  for (const [keys, ms] of [[MS_KEYS[which], true], [SEC_KEYS[which], false]] as const) {
    for (const k of keys) {
      const raw = c[k];
      if (typeof raw === 'number' && Number.isFinite(raw)) return { v: raw, ms };
      if (typeof raw === 'string') {
        const n = clockToSec(raw);
        if (n !== undefined) return { v: n, ms };
      }
    }
  }
  return undefined;
}

const textOf = (c: Obj) => (typeof c.content === 'string' ? c.content : typeof c.text === 'string' ? c.text : undefined);

/** The first array of timed text objects anywhere in the response, or an explicitly empty `cues`. */
function findCueList(x: unknown, depth = 0): Obj[] | undefined {
  if (depth > 8) return undefined;
  if (Array.isArray(x)) {
    if (x.length && x.every(isObj) && x.some((c) => textOf(c) !== undefined && timeOf(c, 'start'))) return x as Obj[];
    for (const item of x) {
      const found = findCueList(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (!isObj(x)) return undefined;
  if (Array.isArray(x.cues) && x.cues.length === 0) return [];
  for (const v of Object.values(x)) {
    const found = findCueList(v, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** undefined = the shape is not recognised (not the same as "no transcript"). */
export function parseTranscriptJson(data: unknown): TranscriptCue[] | undefined {
  const list = findCueList(data);
  if (!list) return undefined;
  // Plain "start"/"end" numbers beyond eight hours can only be milliseconds.
  const plainMs = list.some((c) => {
    const t = timeOf(c, 'start');
    return !!t && !t.ms && t.v > 8 * 3600;
  });
  const sec = (c: Obj, which: 'start' | 'end') => {
    const t = timeOf(c, which);
    return t ? (t.ms || plainMs ? t.v / 1000 : t.v) : undefined;
  };
  return tidyCues(list.map((c) => ({ start: sec(c, 'start'), end: sec(c, 'end'), text: textOf(c) })));
}

/** Whatever the transcript endpoint returned: JSON, WebVTT or SRT. */
export function parseTranscript(body: string): TranscriptCue[] | undefined {
  const s = body.replace(/^﻿/, '').trimStart();
  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      return parseTranscriptJson(JSON.parse(s));
    } catch {
      return undefined;
    }
  }
  if (s.startsWith('WEBVTT') || /^\d+\s*\n\s*\d{1,2}:\d{2}/.test(s)) return parseVtt(s);
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Lectures                                                            */
/* ------------------------------------------------------------------ */

/** The Echo360 lesson a lecture's transcript is stored under. */
export function transcriptKeyOf(l: Pick<Lecture, 'echoLessonId' | 'url'>): string | undefined {
  if (l.echoLessonId) return l.echoLessonId;
  const m = /\/lesson\/([^/?#]+)/.exec(l.url ?? '');
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

export type CueMarker = 'definition' | 'theorem' | 'proof' | 'lemma';

/** A word the lecturer said, not a detected section: always shown as "possible". */
export function cueMarker(text: string): CueMarker | undefined {
  return /\b(definition|theorem|proof|lemma)s?\b/i.exec(text)?.[1].toLowerCase() as CueMarker | undefined;
}

export interface TranscriptHit {
  /** Where to jump: the start of the first cue of the match. */
  sec: number;
  snippet: string;
  ranges: Range[];
  marker?: CueMarker;
  score: number;
  /** One of the closest moments: not every word that was typed was said there. */
  partial?: true;
}

export interface TranscriptGroup {
  lectureId: string;
  lessonId: string;
  /** Chronological. */
  hits: TranscriptHit[];
  score: number;
}

type Toks = ReturnType<typeof tokenize>;
const tokenCache = new WeakMap<TranscriptCue, Toks>();
function tokensOf(c: TranscriptCue): Toks {
  let t = tokenCache.get(c);
  if (!t) tokenCache.set(c, (t = tokenize(c.text)));
  return t;
}

/** Token positions matched by the query in `toks`, or undefined unless every word and phrase occurs. */
function matchTokens(toks: Toks, pq: ParsedQuery): Set<number> | undefined {
  const hit = new Set<number>();
  for (let w = 0; w < pq.words.length; w++) {
    const prefix = pq.prefix?.kind === 'word' && pq.prefix.index === w && pq.words[w].length > 1;
    let found = false;
    toks.forEach((t, i) => {
      if (prefix ? t.t.startsWith(pq.words[w]) : t.t === pq.words[w]) {
        hit.add(i);
        found = true;
      }
    });
    if (!found) return undefined;
  }
  for (let p = 0; p < pq.phrases.length; p++) {
    const ph = pq.phrases[p];
    const prefix = pq.prefix?.kind === 'phrase' && pq.prefix.index === p;
    let found = false;
    for (let i = 0; i + ph.length <= toks.length; i++) {
      if (!ph.every((term, j) => (prefix && j === ph.length - 1 ? toks[i + j].t.startsWith(term) : toks[i + j].t === term))) continue;
      ph.forEach((_, j) => hit.add(i + j));
      found = true;
    }
    if (!found) return undefined;
  }
  return hit;
}

const SNIPPET = 180;

/** Trim long text to a window around the first highlight, keeping the ranges aligned. */
function excerpt(text: string, ranges: Range[]): { snippet: string; ranges: Range[] } {
  if (text.length <= SNIPPET) return { snippet: text, ranges };
  let from = Math.max(0, (ranges[0]?.[0] ?? 0) - 50);
  if (from > 0) from = text.indexOf(' ', from) + 1 || from;
  let to = Math.min(text.length, from + SNIPPET);
  if (to < text.length) to = Math.max(text.lastIndexOf(' ', to), ranges[0]?.[1] ?? to);
  const pre = from > 0 ? '… ' : '';
  return {
    snippet: pre + text.slice(from, to) + (to < text.length ? ' …' : ''),
    ranges: ranges.filter(([s, e]) => s >= from && e <= to).map(([s, e]) => [s - from + pre.length, e - from + pre.length] as Range),
  };
}

/** Hits in one transcript. A sentence split over two caption cues still matches. */
export function searchCues(cues: TranscriptCue[], query: string | ParsedQuery): TranscriptHit[] {
  const pq = typeof query === 'string' ? parseQuery(query) : query;
  if (!pq.words.length && !pq.phrases.length) return [];
  const alone = cues.map((c) => matchTokens(tokensOf(c), pq));
  const out: TranscriptHit[] = [];
  let used = -1;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    let text = c.text;
    let toks = tokensOf(c);
    let matched = alone[i];
    let score = 2;
    if (!matched) {
      const next = cues[i + 1];
      if (!next || alone[i + 1] || i <= used || next.start - c.end > 10) continue;
      text = `${c.text} ${next.text}`;
      toks = [...toks, ...tokensOf(next).map((t) => ({ ...t, s: t.s + c.text.length + 1, e: t.e + c.text.length + 1 }))];
      matched = matchTokens(toks, pq);
      // The match must start in this cue, otherwise the next pair reports it.
      if (!matched || Math.min(...matched) >= tokensOf(c).length) continue;
      score = 1;
      used = i + 1;
    }
    const idx = [...matched].sort((a, b) => a - b);
    // All loose words said back to back read like the thing that was searched for.
    if (pq.words.length > 1 && idx.length >= pq.words.length && idx[idx.length - 1] - idx[0] === idx.length - 1) score += 0.5;
    const marker = cueMarker(text);
    if (marker) score += 0.3;
    out.push({ sec: c.start, ...excerpt(text, idx.map((k) => [toks[k].s, toks[k].e] as Range)), ...(marker ? { marker } : {}), score });
  }
  return out;
}

const WINDOW_SEC = 60;
const MOMENTS = 24;
const MOMENTS_PER_LECTURE = 3;

/**
 * Transcripts by the minute, for questions: people rarely say every word of a question in one breath.
 * Fed one transcript at a time, so the caller can spread the work out.
 */
export class TranscriptIndex {
  private ix = new SearchIndex();
  private have = new Map<string, { rec: TranscriptRecord; ids: string[] }>();

  /** Already in, unchanged. Records are read afresh from storage, so they are compared by when they were fetched. */
  has(rec: TranscriptRecord): boolean {
    const old = this.have.get(rec.lessonId)?.rec;
    return !!old && old.fetchedAt === rec.fetchedAt && old.cues.length === rec.cues.length;
  }

  put(rec: TranscriptRecord): void {
    this.drop(rec.lessonId);
    const by = new Map<number, string[]>();
    for (const c of rec.cues) {
      const w = Math.floor(c.start / WINDOW_SEC);
      const list = by.get(w);
      if (list) list.push(c.text);
      else by.set(w, [c.text]);
    }
    const ids: string[] = [];
    for (const [w, said] of by) {
      const id = `${rec.lessonId}@${w}`;
      ids.push(id);
      this.ix.add({ id, type: 'lecture', title: '', text: said.join(' '), source: rec.lessonId, target: { kind: 'notes' } });
    }
    this.have.set(rec.lessonId, { rec, ids });
  }

  /** Forget transcripts that are no longer saved. */
  keepOnly(lessonIds: ReadonlySet<string>): void {
    for (const id of [...this.have.keys()]) if (!lessonIds.has(id)) this.drop(id);
  }

  private drop(lessonId: string): void {
    for (const id of this.have.get(lessonId)?.ids ?? []) this.ix.remove(id);
    this.have.delete(lessonId);
  }

  /** The best minutes, best first, as [lesson id, minute, what was said]. Only lessons `allowed` lets through. */
  minutes(query: string, allowed: (lessonId: string) => boolean, limit = MOMENTS): { lessonId: string; minute: number; text: string; partial: boolean; score: number }[] {
    return this.ix.find(query, { limit, bare: true, only: (d) => allowed(d.source) }).map((h) => ({
      lessonId: h.doc.source,
      minute: Number(h.doc.id.slice(h.doc.id.lastIndexOf('@') + 1)),
      text: h.doc.text ?? '',
      partial: !!h.partial,
      score: h.score,
    }));
  }

  /** Moments for lectures that word-for-word search found nothing in, best lecture first. */
  moments(lectures: readonly Lecture[], query: string, moduleId: string | undefined, skip: ReadonlySet<string>): TranscriptGroup[] {
    const byLesson = new Map<string, Lecture>();
    for (const l of lectures) {
      const key = transcriptKeyOf(l);
      if (key && !skip.has(l.id) && (!moduleId || l.moduleId === moduleId)) byLesson.set(key, l);
    }
    const words = new Set(tokenize(query).map((t) => t.t));
    const out = new Map<string, TranscriptGroup>();
    for (const m of this.minutes(query, (id) => byLesson.has(id))) {
      const lectureId = byLesson.get(m.lessonId)!.id;
      let g = out.get(lectureId);
      if (!g) out.set(lectureId, (g = { lectureId, lessonId: m.lessonId, hits: [], score: m.score }));
      if (g.hits.length >= MOMENTS_PER_LECTURE) continue;
      // Jump to the line of that minute that says most of it.
      const cues = this.have.get(m.lessonId)!.rec.cues.filter((c) => Math.floor(c.start / WINDOW_SEC) === m.minute);
      let best = cues[0];
      let most = -1;
      for (const c of cues) {
        const n = new Set(tokensOf(c).filter((t) => t.t.length > 2 && words.has(t.t)).map((t) => t.t)).size;
        if (n > most) [most, best] = [n, c];
      }
      const ranges = tokensOf(best).filter((t) => t.t.length > 2 && words.has(t.t)).map((t) => [t.s, t.e] as Range);
      g.hits.push({ sec: best.start, ...excerpt(best.text, ranges), score: m.score, partial: true });
    }
    for (const g of out.values()) g.hits.sort((a, b) => a.sec - b.sec);
    return [...out.values()];
  }
}

/** Hits grouped by lecture, best lecture first. `lectures` also fixes the order between equals. */
export function searchTranscripts(
  records: ReadonlyMap<string, TranscriptRecord>,
  lectures: readonly Lecture[],
  query: string,
  moduleId?: string,
): TranscriptGroup[] {
  const pq = parseQuery(query);
  if (!pq.words.length && !pq.phrases.length) return [];
  const out: TranscriptGroup[] = [];
  for (const l of lectures) {
    if (moduleId && l.moduleId !== moduleId) continue;
    const key = transcriptKeyOf(l);
    const rec = key ? records.get(key) : undefined;
    if (!key || !rec || rec.status !== 'ok') continue;
    const hits = searchCues(rec.cues, pq);
    if (!hits.length) continue;
    const best = hits.reduce((a, h) => Math.max(a, h.score), 0);
    out.push({ lectureId: l.id, lessonId: key, hits, score: best + Math.log1p(hits.length) });
  }
  return out.sort((a, b) => b.score - a.score);
}
