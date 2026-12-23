/**
 * Local PDF viewer (PDF.js, bundled, no remote code). OWNER: pdf agent.
 * CONTRACT (other features rely on these props; extend, do not break):
 *
 * Design notes
 * - pdfjs-dist is imported lazily (see lib/pdf.ts), so it costs nothing until a PDF is opened.
 * - Pages are laid out as fixed-size boxes; only pages near the viewport (visible +/- 1) hold a canvas and a text layer.
 *   Everything else is released, so memory stays bounded for long documents.
 * - No annotation layer: PDF links are not clickable (so no javascript:/file: URL can ever be followed) and PDF scripts
 *   are never run (no scripting, no sandbox, isEvalSupported:false).
 * - Size it from the outside: the viewer fills its parent (default `h-full`) or whatever height `className` gives it.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Maximize, Minimize, MoveHorizontal, Search, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  CSS_UNITS,
  buildSearchIndex,
  clampPage,
  findMatches,
  fitWidthZoom,
  loadPdfjs,
  matchSegments,
  openPdf,
  pageIndexAt,
  pageOffsets,
  zoomIn,
  zoomOut,
  type SearchIndex,
  type TextItemLike,
} from '../../lib/pdf';
import './pdf.css';

export interface PdfViewerProps {
  /** The PDF bytes (from the library cache or a user-imported file). */
  data: Blob | ArrayBuffer;
  /** 1-based page to show initially (e.g. the remembered page). */
  initialPage?: number;
  /** Called when the visible page changes (debounced), so callers can remember it. */
  onPageChange?: (page: number, pageCount: number) => void;
  /** Called with the text the user selected in the PDF (for "quote this question"). */
  onSelectText?: (text: string, page: number) => void;
  /** Search term to highlight/jump to, e.g. from universal search. */
  searchQuery?: string;
  /** Scroll to `page` each time `seq` changes (e.g. the question being worked on starts there). */
  goTo?: { page: number; seq: number };
  className?: string;
}

const GAP = 12; // px between pages
const PAD = 16; // px above the first / below the last page
const SIDE_PAD = 32; // px each side in fit-width
const MAX_CANVAS_PIXELS = 24_000_000;

type PageSearch = { items: TextItemLike[]; index: SearchIndex };
type DocState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; doc: PDFDocumentProxy; sizes: { w: number; h: number }[] };

function toBlob(data: Blob | ArrayBuffer): Blob {
  return new Blob([data], { type: 'application/pdf' });
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ---------------------------------------------------------------------------------------------
// One page: canvas + text layer, rendered only while `active`.
// ---------------------------------------------------------------------------------------------
interface PageViewProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  width: number;
  height: number;
  scale: number;
  active: boolean;
  dpr: number;
  getSearch: (page: number) => Promise<PageSearch>;
  query: string;
  /** Ordinal (within this page) of the current match, or -1. */
  current: number;
  /** Increments whenever the user navigates to a match; the page holding it scrolls it into view once. */
  token: number;
}

interface TextInfo {
  divs: HTMLElement[];
  modified: Set<number>;
}

const PageView = memo(function PageView({ doc, pageNumber, width, height, scale, active, dpr, getSearch, query, current, token }: PageViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const info = useRef<TextInfo | null>(null);
  const handledToken = useRef(0);
  const hasContent = useRef(false);
  const [textVersion, setTextVersion] = useState(0);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    const textHost = textRef.current;
    if (!host || !textHost) return;
    if (!active) {
      host.querySelectorAll('canvas').forEach((c) => {
        c.width = 0;
        c.height = 0;
      });
      host.replaceChildren();
      textHost.replaceChildren();
      info.current = null;
      hasContent.current = false;
      setRendered(false);
      void doc.getPage(pageNumber).then((p) => p.cleanup()).catch(() => {});
      return;
    }
    let cancelled = false;
    let task: RenderTask | null = null;
    let layer: { cancel(): void; render(): Promise<unknown>; textDivs: HTMLElement[] } | null = null;
    // Debounce re-renders (zoom, resize) but show a first render straight away.
    const timer = setTimeout(
      async () => {
        try {
          const pdfjs = await loadPdfjs();
          const page = await doc.getPage(pageNumber);
          if (cancelled) return;
          const viewport = page.getViewport({ scale });
          let os = Math.min(Math.max(dpr, 1), 4);
          const px = viewport.width * viewport.height;
          if (px * os * os > MAX_CANVAS_PIXELS) os = Math.max(Math.sqrt(MAX_CANVAS_PIXELS / px), 0.5);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width * os));
          canvas.height = Math.max(1, Math.floor(viewport.height * os));
          const ctx = canvas.getContext('2d', { alpha: false });
          if (!ctx) throw new Error('Canvas is unavailable');
          task = page.render({ canvas, canvasContext: ctx, viewport, transform: os === 1 ? undefined : [os, 0, 0, os, 0, 0] });
          const div = document.createElement('div');
          div.className = 'lc-pdf-text';
          div.style.setProperty('--total-scale-factor', String(scale));
          const tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: div, viewport });
          layer = tl;
          await Promise.all([task.promise, tl.render()]);
          if (cancelled) return;
          host.querySelectorAll('canvas').forEach((c) => {
            c.width = 0;
            c.height = 0;
          });
          host.replaceChildren(canvas);
          textHost.replaceChildren(div);
          info.current = { divs: tl.textDivs, modified: new Set() };
          hasContent.current = true;
          setRendered(true);
          setTextVersion((v) => v + 1);
        } catch (e) {
          if (cancelled || (e as { name?: string })?.name === 'RenderingCancelledException') return;
          console.warn(`[pdf] page ${pageNumber} failed to render`, e);
        }
      },
      hasContent.current ? 120 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
      layer?.cancel();
    };
  }, [active, doc, pageNumber, scale, dpr]);

  // Search highlights on this page's text layer.
  useEffect(() => {
    const ti = info.current;
    if (!ti) return;
    if (!query && ti.modified.size === 0) return;
    let cancelled = false;
    void (async () => {
      const { items, index } = await getSearch(pageNumber);
      if (cancelled || ti.divs.length !== items.length) return;
      const byItem = new Map<number, { from: number; to: number; cur: boolean }[]>();
      if (query) {
        findMatches(index, query).forEach((m, k) => {
          for (const s of matchSegments(index, m)) {
            const list = byItem.get(s.item) ?? [];
            list.push({ from: s.from, to: s.to, cur: k === current });
            byItem.set(s.item, list);
          }
        });
      }
      for (const idx of ti.modified) if (!byItem.has(idx)) ti.divs[idx].textContent = items[idx].str;
      ti.modified = new Set(byItem.keys());
      for (const [idx, segs] of byItem) {
        const str = items[idx].str;
        const nodes: (Node | string)[] = [];
        let at = 0;
        for (const s of segs.sort((a, b) => a.from - b.from)) {
          if (s.from > at) nodes.push(str.slice(at, s.from));
          const mark = document.createElement('mark');
          mark.className = s.cur ? 'lc-hl lc-hl-cur' : 'lc-hl';
          mark.textContent = str.slice(s.from, s.to);
          nodes.push(mark);
          at = s.to;
        }
        if (at < str.length) nodes.push(str.slice(at));
        ti.divs[idx].replaceChildren(...nodes);
      }
      if (current >= 0 && token !== handledToken.current) {
        handledToken.current = token;
        textRef.current?.querySelector('mark.lc-hl-cur')?.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [textVersion, query, current, token, pageNumber, getSearch]);

  return (
    <div className="lc-pdf-page" style={{ width, height }} data-page={pageNumber}>
      {!rendered && <div className="lc-pdf-skeleton">{active ? 'Rendering…' : `Page ${pageNumber}`}</div>}
      <div className="lc-pdf-canvas-host" ref={hostRef} />
      <div ref={textRef} style={{ position: 'absolute', inset: 0 }} />
    </div>
  );
});

// ---------------------------------------------------------------------------------------------
// Viewer
// ---------------------------------------------------------------------------------------------
export default function PdfViewer({ data, initialPage = 1, onPageChange, onSelectText, searchQuery, goTo, className }: PdfViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [docState, setDocState] = useState<DocState>({ status: 'loading' });
  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [dpr, setDpr] = useState(() => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1));
  const [page, setPage] = useState(() => Math.max(1, Math.floor(initialPage) || 1));
  const [pageInput, setPageInput] = useState(String(page));
  const [visible, setVisible] = useState<[number, number]>([0, 0]);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [query, setQuery] = useState(searchQuery ?? '');
  const dq = useDebounced(query.trim(), 200);
  const [matches, setMatches] = useState<{ page: number }[]>([]);
  const [matchIdx, setMatchIdx] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [token, setToken] = useState(0);

  const cb = useRef({ onPageChange, onSelectText });
  cb.current = { onPageChange, onSelectText };
  const pageRef = useRef(page);
  pageRef.current = page;

  // ---- load the document -------------------------------------------------------------------
  const searchCache = useRef(new Map<number, Promise<PageSearch>>());
  useEffect(() => {
    let cancelled = false;
    let loaded: { task: PDFDocumentLoadingTask; doc: PDFDocumentProxy } | null = null;
    setDocState({ status: 'loading' });
    searchCache.current = new Map();
    setMatches([]);
    setMatchIdx(-1);
    (async () => {
      try {
        const res = await openPdf(data);
        if (cancelled) {
          void res.task.destroy();
          return;
        }
        loaded = res;
        const sizes = await Promise.all(
          Array.from({ length: res.doc.numPages }, async (_, i) => {
            const p = await res.doc.getPage(i + 1);
            const v = p.getViewport({ scale: 1 });
            return { w: v.width, h: v.height };
          }),
        );
        if (cancelled) return;
        setDocState({ status: 'ready', doc: res.doc, sizes });
      } catch (e) {
        if (!cancelled) setDocState({ status: 'error', message: e instanceof Error ? e.message : 'This PDF could not be opened.' });
      }
    })();
    return () => {
      cancelled = true;
      if (loaded) void loaded.task.destroy();
    };
  }, [data]);

  const doc = docState.status === 'ready' ? docState.doc : null;
  const sizes = docState.status === 'ready' ? docState.sizes : null;
  const pageCount = sizes?.length ?? 0;

  const getSearch = useCallback(
    (n: number): Promise<PageSearch> => {
      const cache = searchCache.current;
      let p = cache.get(n);
      if (!p && doc) {
        p = (async () => {
          const pg = await doc.getPage(n);
          const tc = await pg.getTextContent();
          const items = (tc.items as { str?: string; hasEOL?: boolean }[]).filter((i): i is TextItemLike => typeof i.str === 'string');
          return { items, index: buildSearchIndex(items) };
        })();
        cache.set(n, p);
      }
      return p ?? Promise.reject(new Error('no document'));
    },
    [doc],
  );

  // ---- layout ---------------------------------------------------------------------------------
  const widest = useMemo(() => (sizes ? Math.max(...sizes.map((s) => s.w)) : 0), [sizes]);
  const zoomValue = zoom === 'fit' ? fitWidthZoom(size.w, widest, SIDE_PAD) : zoom;
  const scale = zoomValue * CSS_UNITS;
  const layout = useMemo(() => {
    if (!sizes) return null;
    const dims = sizes.map((s) => ({ w: Math.round(s.w * scale), h: Math.round(s.h * scale) }));
    const { tops, total } = pageOffsets(
      dims.map((d) => d.h),
      GAP,
      PAD,
    );
    return { dims, tops, total, maxW: Math.max(...dims.map((d) => d.w)) };
  }, [sizes, scale]);

  const anchor = useRef<{ index: number; frac: number } | null>(null);
  const initialised = useRef(false);

  const updateFromScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || !layout) return;
    const y = el.scrollTop;
    const a = pageIndexAt(layout.tops, y);
    const b = pageIndexAt(layout.tops, y + el.clientHeight);
    setVisible((v) => (v[0] === a && v[1] === b ? v : [a, b]));
    // current page = the one with the most visible area
    let cur = a;
    let best = -1;
    for (let i = a; i <= b; i++) {
      const vis = Math.min(layout.tops[i] + layout.dims[i].h, y + el.clientHeight) - Math.max(layout.tops[i], y);
      if (vis > best) {
        best = vis;
        cur = i;
      }
    }
    const last = layout.tops.length - 1;
    if (y + el.clientHeight >= el.scrollHeight - 2 && layout.tops[last] <= y + el.clientHeight * 0.5) cur = last;
    setPage((p) => (p === cur + 1 ? p : cur + 1));
    anchor.current = { index: a, frac: (y - layout.tops[a]) / Math.max(1, layout.dims[a].h) };
  }, [layout]);

  // Keep the reading position when the scale or layout changes (and place the initial page).
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || !layout || size.w === 0) return;
    if (!initialised.current) {
      initialised.current = true;
      const idx = clampPage(initialPage, layout.tops.length) - 1;
      el.scrollTop = idx === 0 ? 0 : layout.tops[idx] - 8;
    } else if (anchor.current) {
      const a = Math.min(anchor.current.index, layout.tops.length - 1);
      el.scrollTop = layout.tops[a] + anchor.current.frac * layout.dims[a].h;
    }
    updateFromScroll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, size.w === 0]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        updateFromScroll();
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [updateFromScroll, docState.status]);

  // Container size (fit-width follows it) and device pixel ratio.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(() => {
      measure();
      updateFromScroll();
    });
    ro.observe(el);
    const onWin = () => setDpr(window.devicePixelRatio || 1);
    window.addEventListener('resize', onWin);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onWin);
    };
  }, [updateFromScroll, docState.status]);

  // ---- navigation -----------------------------------------------------------------------------
  const goToPage = useCallback(
    (n: number) => {
      const el = scrollerRef.current;
      if (!el || !layout) return;
      const target = clampPage(n, layout.tops.length);
      el.scrollTop = target === 1 ? 0 : layout.tops[target - 1] - 8;
      setPage(target);
      updateFromScroll();
    },
    [layout, updateFromScroll],
  );

  // External jumps (once per seq, as soon as the layout exists).
  const jumped = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!goTo || !layout || jumped.current === goTo.seq) return;
    jumped.current = goTo.seq;
    goToPage(goTo.page);
  }, [goTo, layout, goToPage]);

  useEffect(() => setPageInput(String(page)), [page]);

  // Debounced onPageChange (flushed on unmount so the last page is remembered).
  const lastReported = useRef(0);
  const pageCountRef = useRef(0);
  pageCountRef.current = pageCount;
  useEffect(() => {
    if (!pageCount) return;
    const t = setTimeout(() => {
      lastReported.current = page;
      cb.current.onPageChange?.(page, pageCount);
    }, 300);
    return () => clearTimeout(t);
  }, [page, pageCount]);
  useEffect(
    () => () => {
      if (pageCountRef.current && lastReported.current !== pageRef.current) cb.current.onPageChange?.(pageRef.current, pageCountRef.current);
    },
    [],
  );

  // ---- zoom -----------------------------------------------------------------------------------
  const zoomBy = useCallback(
    (dir: 1 | -1) => setZoom(() => (dir > 0 ? zoomIn(zoomValue) : zoomOut(zoomValue))),
    [zoomValue],
  );

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy, docState.status]);

  // ---- search ---------------------------------------------------------------------------------
  useEffect(() => {
    if (searchQuery !== undefined) setQuery(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    if (!doc || !dq) {
      setMatches([]);
      setMatchIdx(-1);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    void (async () => {
      const all: { page: number }[] = [];
      for (let p = 1; p <= doc.numPages; p++) {
        if (cancelled) return;
        try {
          const { index } = await getSearch(p);
          for (const _m of findMatches(index, dq)) all.push({ page: p });
        } catch {
          /* unreadable page: no matches */
        }
      }
      if (cancelled) return;
      setMatches(all);
      setSearching(false);
      if (all.length) {
        const start = Math.max(0, all.findIndex((m) => m.page >= pageRef.current));
        setMatchIdx(start);
        setToken((t) => t + 1);
        goToPage(all[start].page);
      } else setMatchIdx(-1);
    })();
    return () => {
      cancelled = true;
    };
    // goToPage deliberately omitted: a layout change must not restart the search
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, dq, getSearch]);

  const gotoMatch = (i: number) => {
    if (!matches.length) return;
    const n = (i + matches.length) % matches.length;
    setMatchIdx(n);
    setToken((t) => t + 1);
    goToPage(matches[n].page);
  };

  const perPage = useMemo(() => {
    const m = new Map<number, number>(); // page -> index of its first match
    matches.forEach((x, i) => {
      if (!m.has(x.page)) m.set(x.page, i);
    });
    return m;
  }, [matches]);
  const currentMatch = matchIdx >= 0 ? matches[matchIdx] : undefined;

  // ---- selection, fullscreen, keyboard --------------------------------------------------------
  const onMouseUp = () => {
    if (!cb.current.onSelectText) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const node = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    const pageEl = node?.closest('[data-page]');
    if (!pageEl || !scrollerRef.current?.contains(pageEl)) return;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (text) cb.current.onSelectText(text, Number(pageEl.getAttribute('data-page')) || pageRef.current);
  };

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  const openInBrowser = () => {
    const url = URL.createObjectURL(toBlob(data));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
      return;
    }
    if (typing || !doc) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
      e.preventDefault();
      zoomBy(1);
    } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
      e.preventDefault();
      zoomBy(-1);
    } else if ((e.ctrlKey || e.metaKey) && e.key === '0') {
      e.preventDefault();
      setZoom(1);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      goToPage(page + 1);
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      goToPage(page - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      goToPage(1);
    } else if (e.key === 'End') {
      e.preventDefault();
      goToPage(pageCount);
    }
  };

  // ---- render ---------------------------------------------------------------------------------
  const first = Math.max(0, visible[0] - 1);
  const lastRender = Math.min(pageCount - 1, visible[1] + 1);
  const pct = Math.round(zoomValue * 100);
  const matchLabel = searching ? 'Searching…' : !dq ? '' : matches.length ? `${matchIdx + 1} / ${matches.length}` : 'No matches';

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={`relative flex flex-col min-h-0 bg-canvas border border-line rounded-md overflow-hidden outline-none focus-visible:border-accent ${className ?? 'h-full'}`}
      data-testid="pdf-viewer"
    >
      <div className="flex items-center gap-1 h-10 px-2 shrink-0 border-b border-line bg-surface text-ink-2" role="toolbar" aria-label="PDF controls">
        <button className="btn-ghost !px-1.5" onClick={() => goToPage(page - 1)} disabled={!doc || page <= 1} title="Previous page (PgUp)" aria-label="Previous page">
          <ChevronUp size={16} />
        </button>
        <input
          className="input !h-7 w-11 text-center tabular-nums"
          value={pageInput}
          disabled={!doc}
          aria-label="Page number"
          inputMode="numeric"
          onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') goToPage(parseInt(pageInput, 10) || page);
            else if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
            e.stopPropagation();
          }}
          onBlur={() => setPageInput(String(page))}
        />
        <span className="text-xs text-ink-3 tabular-nums min-w-10 shrink-0 whitespace-nowrap" aria-label="Page count">
          / {pageCount || '–'}
        </span>
        <button className="btn-ghost !px-1.5" onClick={() => goToPage(page + 1)} disabled={!doc || page >= pageCount} title="Next page (PgDn)" aria-label="Next page">
          <ChevronDown size={16} />
        </button>

        <span className="w-px h-5 bg-line mx-1" />

        <button className="btn-ghost !px-1.5" onClick={() => zoomBy(-1)} disabled={!doc} title="Zoom out (Ctrl -)" aria-label="Zoom out">
          <ZoomOut size={16} />
        </button>
        <button className="btn-ghost !px-1.5 w-12 justify-center tabular-nums" onClick={() => setZoom(1)} disabled={!doc} title="Reset to 100% (Ctrl 0)" aria-label="Reset zoom">
          {pct}%
        </button>
        <button className="btn-ghost !px-1.5" onClick={() => zoomBy(1)} disabled={!doc} title="Zoom in (Ctrl +)" aria-label="Zoom in">
          <ZoomIn size={16} />
        </button>
        <button
          className={`btn-ghost !px-1.5 ${zoom === 'fit' ? '!text-accent' : ''}`}
          onClick={() => setZoom('fit')}
          disabled={!doc}
          title="Fit width"
          aria-label="Fit width"
          aria-pressed={zoom === 'fit'}
        >
          <MoveHorizontal size={16} />
        </button>

        <div className="flex-1" />

        <div className="relative flex items-center">
          <Search size={13} className="absolute left-2 text-ink-3 pointer-events-none" />
          <input
            ref={searchInputRef}
            className="input !h-7 w-44 !pl-7 !pr-2"
            placeholder="Search in PDF"
            aria-label="Search in PDF"
            value={query}
            disabled={!doc}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') gotoMatch(matchIdx + (e.shiftKey ? -1 : 1));
              else if (e.key === 'Escape') {
                setQuery('');
                (e.target as HTMLInputElement).blur();
                rootRef.current?.focus();
              }
              e.stopPropagation();
            }}
          />
        </div>
        <span className="text-xs text-ink-3 tabular-nums min-w-[64px] text-center" aria-live="polite" data-testid="pdf-match-count">
          {matchLabel}
        </span>
        <button className="btn-ghost !px-1.5" onClick={() => gotoMatch(matchIdx - 1)} disabled={!matches.length} title="Previous match (Shift Enter)" aria-label="Previous match">
          <ChevronUp size={16} />
        </button>
        <button className="btn-ghost !px-1.5" onClick={() => gotoMatch(matchIdx + 1)} disabled={!matches.length} title="Next match (Enter)" aria-label="Next match">
          <ChevronDown size={16} />
        </button>
        {query && (
          <button className="btn-ghost !px-1.5" onClick={() => setQuery('')} title="Clear search" aria-label="Clear search">
            <X size={15} />
          </button>
        )}

        <span className="w-px h-5 bg-line mx-1" />

        <button className="btn-ghost !px-1.5" onClick={openInBrowser} title="Open in the browser's PDF viewer" aria-label="Open in browser viewer">
          <ExternalLink size={15} />
        </button>
        <button className="btn-ghost !px-1.5" onClick={toggleFullscreen} title={isFullscreen ? 'Exit full screen' : 'Full screen'} aria-label="Toggle full screen">
          {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
        </button>
      </div>

      <div ref={scrollerRef} className="lc-pdf-scroll relative flex-1 min-h-0 overflow-auto bg-canvas" onMouseUp={onMouseUp} data-testid="pdf-scroller">
        {docState.status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-ink-3" role="status">
            Loading PDF…
          </div>
        )}
        {docState.status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
            <div className="text-sm text-ink">This PDF could not be displayed here.</div>
            <div className="text-xs text-ink-3 max-w-md break-words">{docState.message}</div>
            <button className="btn" onClick={openInBrowser}>
              <ExternalLink size={14} /> Open in browser viewer
            </button>
          </div>
        )}
        {doc && layout && sizes && (
          <div className="flex flex-col items-center" style={{ width: Math.max(size.w, layout.maxW + SIDE_PAD * 2), minHeight: layout.total, paddingTop: PAD, paddingBottom: PAD, gap: GAP }}>
            {layout.dims.map((d, i) => {
              const n = i + 1;
              const isCurPage = currentMatch?.page === n;
              return (
                <PageView
                  key={n}
                  doc={doc}
                  pageNumber={n}
                  width={d.w}
                  height={d.h}
                  scale={scale}
                  active={i >= first && i <= lastRender}
                  dpr={dpr}
                  getSearch={getSearch}
                  query={dq}
                  current={isCurPage && perPage.has(n) ? matchIdx - perPage.get(n)! : -1}
                  token={token}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
