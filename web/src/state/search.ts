/**
 * Universal search state. Builds the index from AppState + library resources, extracts text from
 * cached PDFs once per file hash (kept in IndexedDB store 'text'), and runs the index in a Web Worker
 * (falls back to the main thread where workers are unavailable, e.g. tests).
 *
 * Exposes useSearch(query, filters), useSearchStatus() and openSearchTarget().
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { prefsOf, type AppState, type LibraryResource } from '@core';
import {
  SearchIndex,
  buildDocs,
  buildPageDocs,
  type PageText,
  type SearchDoc,
  type SearchFilters,
  type SearchHit,
  type SearchTarget,
} from '@core/search';
import { matchSolution } from '@core/library';
import { LIBRARY_DB } from '@core';
import { getState, mutate, useAppState } from './store';
import { getLibrary, getResourceBlob, onLibraryChange, useLibrary } from './library';
import { openLecture, openSheet } from './workspace';
import { pdfTextReader } from '../lib/pdf';
import { idbKeyValueStore } from '../lib/idb';
import { navigate } from '../router';

/* ------------------------------------------------------------------ */
/* Engines                                                             */
/* ------------------------------------------------------------------ */

export interface Engine {
  apply(upsert: SearchDoc[], remove: string[]): Promise<void>;
  query(q: string, filters: SearchFilters): Promise<SearchHit[]>;
  dispose(): void;
}

export class LocalEngine implements Engine {
  private ix = new SearchIndex();
  async apply(upsert: SearchDoc[], remove: string[]) {
    for (const id of remove) this.ix.remove(id);
    for (const d of upsert) this.ix.add(d);
  }
  async query(q: string, filters: SearchFilters) {
    return this.ix.find(q, filters);
  }
  dispose() {}
}

class WorkerEngine implements Engine {
  private seq = 0;
  private pending = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  constructor(private w: Worker, onFail: () => void) {
    w.onmessage = (e: MessageEvent) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.ok) p.ok(e.data.hits);
      else p.fail(new Error(e.data.error));
    };
    w.onerror = () => {
      for (const p of this.pending.values()) p.fail(new Error('search worker failed'));
      this.pending.clear();
      onFail();
    };
  }
  private call(msg: Record<string, unknown>): Promise<any> {
    const id = ++this.seq;
    return new Promise((ok, fail) => {
      this.pending.set(id, { ok, fail });
      this.w.postMessage({ ...msg, id });
    });
  }
  async apply(upsert: SearchDoc[], remove: string[]) {
    await this.call({ type: 'apply', upsert, remove });
  }
  query(q: string, filters: SearchFilters): Promise<SearchHit[]> {
    return this.call({ type: 'query', q, filters });
  }
  dispose() {
    this.w.terminate();
  }
}

function makeEngine(onFail: () => void): Engine {
  try {
    if (typeof Worker !== 'undefined') {
      const w = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
      return new WorkerEngine(w, onFail);
    }
  } catch {
    /* fall through */
  }
  return new LocalEngine();
}

/* ------------------------------------------------------------------ */
/* Persisted PDF text (IndexedDB 'text' store, key = file hash)        */
/* ------------------------------------------------------------------ */

interface TextRecord {
  hash: string;
  pages: PageText[];
  extractedAt: string;
}

export interface TextStore {
  get(hash: string): Promise<PageText[] | null>;
  put(hash: string, pages: PageText[]): Promise<void>;
  keys(): Promise<string[]>;
  delete(hash: string): Promise<void>;
}

// One shared connection and one schema for the library database (lib/idb.ts). Its key/value
// store works whether the 'text' store was created with in-line or out-of-line keys.
const textKv = () => idbKeyValueStore<TextRecord>(LIBRARY_DB.text);

export const idbTextStore: TextStore = {
  async get(hash) {
    const rec = await textKv().get(hash);
    return rec && Array.isArray(rec.pages) ? rec.pages : null;
  },
  put: (hash, pages) => textKv().put(hash, { hash, pages, extractedAt: new Date().toISOString() }),
  keys: () => textKv().keys(),
  delete: (hash) => textKv().delete(hash),
};

const noTextStore: TextStore = {
  get: async () => null,
  put: async () => {},
  keys: async () => [],
  delete: async () => {},
};

/* ------------------------------------------------------------------ */
/* Indexer                                                             */
/* ------------------------------------------------------------------ */

export interface SearchStatus {
  /** Documents in the index. */
  docs: number;
  /** Cached PDFs whose text is indexed. */
  pdfsIndexed: number;
  /** Cached PDFs waiting for extraction. */
  pdfsPending: number;
  /** Cached PDFs that could not be read. */
  pdfsFailed: number;
  /** PDFs in the library that are not cached (their content cannot be searched). */
  pdfsUncached: number;
  pagesTotal: number;
  /** Pages with no extractable text (scanned or handwritten). */
  pagesNoText: number;
  working: boolean;
  /** Bumps whenever the index changes. */
  version: number;
}

const EMPTY: SearchStatus = {
  docs: 0,
  pdfsIndexed: 0,
  pdfsPending: 0,
  pdfsFailed: 0,
  pdfsUncached: 0,
  pagesTotal: 0,
  pagesNoText: 0,
  working: false,
  version: 0,
};

export interface IndexerDeps {
  engine: () => Engine;
  texts: TextStore;
  blob: (resourceId: string) => Promise<Blob | null>;
  extract: (b: Blob) => Promise<PageText[]>;
  /** Pause between files read ahead. Default 100 ms. */
  restMs?: number;
}

const isPdfLike = (r: LibraryResource) =>
  /pdf/i.test(r.cached?.mimeType ?? r.mimeType ?? '') || /\.pdf($|\?)/i.test(r.fileUrl ?? '') || /\.pdf$/i.test(r.title);

/**
 * Resources whose page text must stay out of search: solutions files while "Hide solutions" is on, until a
 * sheet showing that file has had its solutions revealed. A solutions file is one of kind 'solutions' (after
 * the user's edits) or one a sheet uses as its solutions. Identical copies of a hidden file are hidden too.
 */
export function hiddenSolutionIds(state: AppState, resources: LibraryResource[]): Set<string> {
  const out = new Set<string>();
  if (!prefsOf(state).library.hideSolutions) return out;
  const chosen = new Set(state.sheets.map((s) => s.solutionResourceId));
  const revealed = new Set<string>();
  for (const s of state.sheets) {
    if (!s.solutionRevealedAt) continue;
    const item = matchSolution(state, resources, s.id).item;
    if (item) revealed.add(item.id);
  }
  const hashes = new Set<string>();
  for (const r of resources) {
    const kind = state.resourceEdits?.[r.id]?.kind ?? r.kind;
    if (revealed.has(r.id) || (kind !== 'solutions' && !chosen.has(r.id))) continue;
    out.add(r.id);
    if (r.cached?.hash) hashes.add(r.cached.hash);
  }
  for (const r of resources) if (r.cached?.hash && hashes.has(r.cached.hash) && !revealed.has(r.id)) out.add(r.id);
  return out;
}

/** Drop page hits from hidden solutions files (the index may still be catching up with a change). */
export function withoutHiddenPages(hits: SearchHit[], hidden: Set<string>): SearchHit[] {
  if (!hidden.size) return hits;
  return hits.filter((h) => h.doc.type !== 'page' || !hidden.has(h.doc.id.slice('page:'.length, h.doc.id.lastIndexOf(':'))));
}

/** Stored text loaded per step, so a big library doesn't hold it all in flight. */
const LOAD_BATCH = 24;
/** While PDFs are being read, the index takes in what is new at most this often. */
const REFRESH_MS = 400;

const sig = (d: SearchDoc) => JSON.stringify([d.type, d.moduleId, d.title, d.body, d.label, d.source, d.target]);

export class Indexer {
  private engine: Engine;
  private stateSigs = new Map<string, string>();
  private pageEntries = new Map<string, { sig: string; ids: string[]; hash: string }>();
  private textByHash = new Map<string, PageText[]>();
  private failed = new Set<string>();
  private pumping = false;
  private readingAhead = false;
  /** Hashes whose text is known to be stored, so reading ahead has nothing to do for them. */
  private stored = new Set<string>();
  /** Tail of the one-at-a-time queue of PDFs being read. */
  private reading: Promise<unknown> = Promise.resolve();
  private chain: Promise<unknown> = Promise.resolve();
  private latest: { state: AppState; resources: LibraryResource[] } | null = null;
  private listeners = new Set<() => void>();
  status: SearchStatus = EMPTY;

  constructor(private deps: IndexerDeps) {
    this.engine = deps.engine();
  }

  /** Called by the engine factory when the worker dies: fall back to the main thread and re-feed it. */
  fallback = () => {
    this.engine.dispose();
    this.engine = new LocalEngine();
    this.stateSigs.clear();
    this.pageEntries.clear();
    if (this.latest) void this.sync(this.latest.state, this.latest.resources);
  };

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getStatus = () => this.status;

  private emit(patch: Partial<SearchStatus> = {}, force = true) {
    let docs = this.stateSigs.size;
    let pagesTotal = 0;
    let pagesNoText = 0;
    let pdfsIndexed = 0;
    const seen = new Set<string>();
    for (const [, e] of this.pageEntries) docs += e.ids.length;
    const res = this.latest?.resources ?? [];
    let pending = 0;
    let failed = 0;
    let uncached = 0;
    for (const r of res) {
      if (r.removed || !isPdfLike(r)) continue;
      const h = r.cached?.hash;
      if (!h) {
        uncached++;
        continue;
      }
      const t = this.textByHash.get(h);
      if (t) {
        pdfsIndexed++;
        if (!seen.has(h)) {
          seen.add(h);
          pagesTotal += t.length;
          pagesNoText += t.filter((p) => !p.text.trim()).length;
        }
      } else if (this.failed.has(h)) failed++;
      else pending++;
    }
    const prev = this.status;
    const nextStatus: SearchStatus = {
      ...prev,
      docs,
      pdfsIndexed,
      pdfsPending: pending,
      pdfsFailed: failed,
      pdfsUncached: uncached,
      pagesTotal,
      pagesNoText,
      working: this.pumping || pending > 0,
      version: prev.version + 1,
      ...patch,
    };
    if (!force && JSON.stringify({ ...nextStatus, version: 0 }) === JSON.stringify({ ...prev, version: 0 })) return;
    this.status = nextStatus;
    this.listeners.forEach((l) => l());
  }

  /** Bring the index in line with the data. Safe to call often; only changed documents are sent. */
  sync(state: AppState, resources: LibraryResource[]): Promise<void> {
    this.latest = { state, resources };
    const run = this.chain.then(() => this.doSync(state, resources)).catch(() => {});
    this.chain = run;
    return run as Promise<void>;
  }

  private async doSync(state: AppState, resources: LibraryResource[]) {
    const upsert: SearchDoc[] = [];
    const remove: string[] = [];
    const next = new Map<string, string>();
    for (const d of buildDocs(state, resources)) {
      const s = sig(d);
      next.set(d.id, s);
      if (this.stateSigs.get(d.id) !== s) upsert.push(d);
    }
    for (const id of this.stateSigs.keys()) if (!next.has(id)) remove.push(id);

    // Page documents of cached PDFs whose text we already have.
    const live = new Set<string>();
    const hidden = hiddenSolutionIds(state, resources);
    for (const r of resources) {
      const h = r.cached?.hash;
      // Hidden solutions count as not live, so pages already in the index are removed below.
      if (!h || r.removed || state.resourceEdits?.[r.id]?.hidden || hidden.has(r.id)) continue;
      live.add(r.id);
      const pages = this.textByHash.get(h);
      if (!pages) continue;
      const linked = state.sheets.find((s) => s.resourceId === r.id)?.id ?? '';
      const psig = `${h}|${r.moduleId ?? ''}|${r.title}|${linked}`;
      const cur = this.pageEntries.get(r.id);
      if (cur?.sig === psig) continue;
      const docs = buildPageDocs(state, r, pages);
      if (cur) for (const id of cur.ids) if (!docs.some((d) => d.id === id)) remove.push(id);
      upsert.push(...docs);
      this.pageEntries.set(r.id, { sig: psig, ids: docs.map((d) => d.id), hash: h });
    }
    for (const [rid, e] of [...this.pageEntries]) {
      if (live.has(rid)) continue;
      remove.push(...e.ids);
      this.pageEntries.delete(rid);
    }

    if (upsert.length || remove.length) {
      await this.engine.apply(upsert, remove);
      this.stateSigs = next;
      this.emit();
    } else {
      this.emit({}, false);
    }
    void this.pump();
  }

  /** One saved copy of each PDF not read in this session, smallest first so most of the library is ready soonest. */
  private unread(resources: LibraryResource[]): LibraryResource[] {
    const byHash = new Map<string, LibraryResource>();
    for (const r of resources) {
      const h = r.cached?.hash;
      if (h && !r.removed && isPdfLike(r) && !this.textByHash.has(h) && !this.failed.has(h) && !byHash.has(h)) byHash.set(h, r);
    }
    return [...byHash.values()].sort((a, b) => (a.cached!.size ?? 0) - (b.cached!.size ?? 0));
  }

  /** Read one PDF and keep its text. One at a time, whoever asks, so the computer stays usable. */
  private read(r: LibraryResource): Promise<PageText[]> {
    const hash = r.cached!.hash;
    const run = this.reading.then(async () => {
      const stored = await this.deps.texts.get(hash).catch(() => null);
      if (stored) return stored;
      const blob = await this.deps.blob(r.id);
      if (!blob) throw new Error('not cached');
      const pages = await this.deps.extract(blob);
      await this.deps.texts.put(hash, pages).catch(() => {});
      return pages;
    });
    this.reading = run.catch(() => undefined);
    return run;
  }

  private wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** Take in the text of every saved PDF: first what was read before, all at once, then the rest one by one. */
  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    const refresh = () => this.sync(this.latest!.state, this.latest!.resources);
    try {
      const tried = new Set<string>();
      let refreshed = 0;
      for (;;) {
        const todo = this.latest ? this.unread(this.latest.resources) : [];
        if (!todo.length) break;
        const fresh = todo.filter((r) => !tried.has(r.cached!.hash));
        if (fresh.length) {
          this.emit({ working: true }, false);
          for (let i = 0; i < fresh.length; i += LOAD_BATCH) {
            await Promise.all(
              fresh.slice(i, i + LOAD_BATCH).map(async (r) => {
                const hash = r.cached!.hash;
                tried.add(hash);
                const pages = await this.deps.texts.get(hash).catch(() => null);
                if (pages) this.textByHash.set(hash, pages);
              }),
            );
          }
          await refresh();
          continue;
        }
        const next = todo[0];
        try {
          this.textByHash.set(next.cached!.hash, await this.read(next));
        } catch {
          this.failed.add(next.cached!.hash);
        }
        if (todo.length === 1 || Date.now() - refreshed >= REFRESH_MS) {
          await refresh();
          refreshed = Date.now();
        }
        await this.wait(0);
      }
      await this.purge();
    } finally {
      this.pumping = false;
      this.emit({}, false);
    }
  }

  /**
   * Read PDFs that were never read, and keep their text, before Search is opened. Builds no index.
   * Stops as soon as Search is opened, which then carries on with the rest. After that, new files go straight in.
   */
  async readAhead(resources: LibraryResource[]): Promise<void> {
    const todo = this.unread(resources).filter((r) => !this.stored.has(r.cached!.hash));
    if (!todo.length) return;
    if (this.latest) return this.sync(this.latest.state, resources);
    if (this.readingAhead) return;
    this.readingAhead = true;
    try {
      for (const h of await this.deps.texts.keys().catch(() => [] as string[])) this.stored.add(h);
      for (const r of todo) {
        const hash = r.cached!.hash;
        if (this.latest) return;
        if (this.stored.has(hash)) continue;
        await this.read(r).then(
          () => this.stored.add(hash),
          () => this.failed.add(hash),
        );
        await this.wait(this.deps.restMs ?? 100);
      }
    } finally {
      this.readingAhead = false;
    }
  }

  /** Drop stored text for files no resource refers to any more (only once the library is known). */
  private async purge() {
    const res = this.latest?.resources ?? [];
    if (!res.length) return;
    const keep = new Set(res.filter((r) => !r.removed && r.cached?.hash).map((r) => r.cached!.hash));
    for (const h of [...this.textByHash.keys()]) if (!keep.has(h)) this.textByHash.delete(h);
    for (const h of [...this.failed]) if (!keep.has(h)) this.failed.delete(h);
    try {
      for (const k of await this.deps.texts.keys()) if (!keep.has(k)) await this.deps.texts.delete(k);
    } catch {
      /* storage unavailable */
    }
  }

  async query(q: string, filters: SearchFilters): Promise<SearchHit[]> {
    try {
      return await this.engine.query(q, filters);
    } catch {
      return [];
    }
  }

  dispose() {
    this.engine.dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Singleton + hooks                                                   */
/* ------------------------------------------------------------------ */

let singleton: Indexer | null = null;

function indexer(): Indexer {
  if (!singleton) {
    const ref: { ix: Indexer | null } = { ix: null };
    singleton = new Indexer({
      engine: () => makeEngine(() => ref.ix?.fallback()),
      texts: typeof indexedDB === 'undefined' ? noTextStore : idbTextStore,
      blob: getResourceBlob,
      extract: pdfTextReader(),
    });
    ref.ix = singleton;
  }
  return singleton;
}

/** After the app has settled, and again when new files arrive, read saved PDFs so Search is ready when opened. */
const READ_AHEAD_AFTER_MS = 5_000;

export function startSearchEffects(): () => void {
  if (typeof indexedDB === 'undefined') return () => undefined;
  let t: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    t ??= setTimeout(() => {
      t = undefined;
      void indexer().readAhead(getLibrary());
    }, READ_AHEAD_AFTER_MS);
  };
  const off = onLibraryChange(soon);
  soon();
  return () => {
    clearTimeout(t);
    off();
  };
}

export function useSearchStatus(): SearchStatus {
  const ix = indexer();
  return useSyncExternalStore(ix.subscribe, ix.getStatus, ix.getStatus);
}

export interface UseSearch {
  results: SearchHit[];
  status: SearchStatus;
  /** True while a query is in flight. */
  searching: boolean;
}

/** Keeps the index in sync with the app (debounced) and runs the query against it. */
export function useSearch(query: string, filters: SearchFilters = {}): UseSearch {
  const ix = indexer();
  const state = useAppState((s) => s);
  const resources = useLibrary();
  const status = useSearchStatus();
  const [results, setResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => void ix.sync(state, resources), 120);
    return () => clearTimeout(t);
  }, [ix, state, resources]);

  const fkey = JSON.stringify([filters.moduleId ?? null, filters.types ?? null, filters.limit ?? null]);
  const f = useMemo(() => filters, [fkey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const q = query.trim();
    const my = ++seq.current;
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      void ix.query(q, f).then((hits) => {
        if (seq.current !== my) return;
        setResults(hits);
        setSearching(false);
      });
    }, 40);
    return () => clearTimeout(t);
  }, [ix, query, f, status.version]);

  // Checked at read time too: the index is updated a moment after the preference or a file's kind changes.
  const hidden = useMemo(() => hiddenSolutionIds(state, resources), [state, resources]);
  const visible = useMemo(() => withoutHiddenPages(results, hidden), [results, hidden]);

  return { results: visible, status, searching };
}

/** The index Search uses, for work outside a component. It is up to date while Search is open. */
export function searchIndexer(): Indexer {
  return indexer();
}

/** Test hook: wait for the indexer to apply the given data. */
export function _indexerForTests(): Indexer {
  return indexer();
}

/* ------------------------------------------------------------------ */
/* Jumping to a hit                                                    */
/* ------------------------------------------------------------------ */

/** Open the thing a hit points at. Writes the resume position/page first so the destination opens there. */
export function openSearchTarget(t: SearchTarget): void {
  switch (t.kind) {
    case 'lecture':
      if (t.sec != null && getState().lectures.some((l) => l.id === t.lectureId)) {
        mutate((s) => ({ ...s, lectures: s.lectures.map((l) => (l.id === t.lectureId ? { ...l, positionSec: t.sec } : l)) }));
      }
      if (t.sec != null) openLecture(t.lectureId, t.sec);
      else openLecture(t.lectureId);
      return;
    case 'sheet':
      if (t.page != null || t.questionId) {
        mutate((s) => ({
          ...s,
          sheets: s.sheets.map((x) =>
            x.id === t.sheetId
              ? { ...x, lastPage: t.page ?? x.lastPage, selectedQuestionId: t.questionId ?? x.selectedQuestionId }
              : x,
          ),
        }));
      }
      openSheet(t.sheetId);
      return;
    case 'resource':
      navigate('library', t.resourceId, t.page != null ? { page: String(t.page) } : undefined);
      return;
    case 'notes':
      navigate('notes');
      return;
  }
}
