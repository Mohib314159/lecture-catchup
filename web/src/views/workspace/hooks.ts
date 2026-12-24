import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { questionSpots, type PageLines, type ProblemSheet, type SheetQuestion } from '@core';
import { matchSolution, type SolutionMatch } from '@core/library';
import { canAutoDetect } from '@core/questions';
import type { PdfMark } from '../../components/pdf/PdfMarks';
import { readPdfLines } from '../../integrations/pdf/detect-questions';
import { getState } from '../../state/store';
import { useLibrary, useResource } from '../../state/library';
import { RATE_WINDOW_MS, detectSheetQuestions, fileReplaced, type DetectResult, type SheetRun } from '../../state/questions';
import { clock } from './labels';

/** Width of an element, kept up to date with a ResizeObserver. */
export function useElementWidth(ref: RefObject<HTMLElement>): number {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

const WIDTH_KEY = 'lc:ws:pdfFrac';

function readFrac(): number {
  try {
    const v = Number(localStorage.getItem(WIDTH_KEY));
    return v >= 0.3 && v <= 0.8 ? v : 0.58;
  } catch {
    return 0.58;
  }
}

/** Resizable split: the PDF pane's share of the container (0.3..0.8), persisted. */
export function useSplitter(containerWidth: number) {
  const [frac, setFrac] = useState(readFrac);
  const drag = useRef<{ startX: number; startFrac: number } | null>(null);

  const commit = useCallback((f: number) => {
    const c = Math.min(0.8, Math.max(0.3, f));
    setFrac(c);
    try {
      localStorage.setItem(WIDTH_KEY, String(c));
    } catch {
      /* ignore */
    }
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { startX: e.clientX, startFrac: frac };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || containerWidth <= 0) return;
    commit(drag.current.startFrac + (e.clientX - drag.current.startX) / containerWidth);
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') commit(frac - 0.03);
    else if (e.key === 'ArrowRight') commit(frac + 0.03);
    else if (e.key === 'Home') commit(0.58);
    else return;
    e.preventDefault();
  };
  return { frac, handleProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onKeyDown } };
}

/** Pixel height from the top of `ref` to the bottom of the window (accounts for banners above it). */
export function useFillHeight(ref: RefObject<HTMLElement>, bottomGap = 0): number | undefined {
  const [h, setH] = useState<number>();
  // Runs after every render: cheap, and picks up the sample banner appearing or being dismissed.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const next = Math.max(360, Math.round(window.innerHeight - top - bottomGap));
    if (next !== h) setH(next);
  });
  useEffect(() => {
    const onResize = () => setH(undefined);
    const onClick = () => window.setTimeout(onResize, 60); // e.g. the sample banner was dismissed
    window.addEventListener('resize', onResize);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('click', onClick);
    };
  }, []);
  return h;
}

/**
 * Runs automatic question detection when the sheet's PDF has not been read yet (or has been
 * replaced since) and nothing would be overwritten. `pending` stays true until detection settles, so the lap timer does not start on
 * a list that is about to be replaced. A PDF that is not saved yet is retried once it arrives.
 */
export function useAutoDetect(sheet: ProblemSheet): { pending: boolean; working: boolean; stale: boolean; last?: DetectResult['status'] } {
  const resource = useResource(sheet.resourceId);
  const cachedKey = resource?.cached?.hash ?? '';
  const changed = fileReplaced(sheet, resource?.cached?.hash);
  const want = !!sheet.resourceId && (sheet.questionsDetectedFrom?.resourceId !== sheet.resourceId || changed) && canAutoDetect(sheet.questions);
  const [state, setState] = useState<{ key: string; status: 'working' | DetectResult['status'] } | null>(null);
  const key = `${sheet.id}:${sheet.resourceId ?? ''}:${cachedKey}`;
  useEffect(() => {
    if (!want) return;
    let live = true;
    setState({ key, status: 'working' });
    void detectSheetQuestions(sheet.id).then((r) => {
      if (live) setState({ key, status: r.status });
    });
    return () => {
      live = false;
    };
  }, [want, key, sheet.id]);
  const status = state?.key === key ? state.status : want ? 'working' : undefined;
  return {
    pending: want && status !== 'unavailable',
    working: want && status === 'working',
    /** The file was replaced but there is work on the list: the student decides when to update it. */
    stale: changed && !canAutoDetect(sheet.questions),
    last: status === 'working' ? undefined : status,
  };
}

/** The released solutions for a sheet (the user's choice first), recomputed when the library changes. */
export function useSolutionMatch(sheet: ProblemSheet): SolutionMatch {
  const resources = useLibrary();
  return useMemo(
    () => matchSolution(getState(), resources, sheet.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resources, sheet.id, sheet.title, sheet.moduleId, sheet.solutionResourceId, sheet.solutionLink, sheet.resourceId],
  );
}

const PEN: Partial<Record<SheetQuestion['status'], PdfMark['kind']>> = {
  solved: 'solved',
  'solved-with-help': 'solved',
  stuck: 'attempted',
  'needs-revision': 'attempted',
  skipped: 'skipped',
};

/**
 * Where the questions are on the sheet, read from the PDF each time it is opened (nothing is saved), and what to draw
 * there. Empty for a scan or a list typed by hand: the sheet then looks as it always did.
 */
export function useSheetMarks(blob: Blob | undefined, questions: readonly SheetQuestion[], currentId: string | undefined) {
  const [pages, setPages] = useState<PageLines[] | null>(null);
  useEffect(() => {
    let live = true;
    setPages(null);
    if (!blob) return;
    void (async () => {
      const read = await readPdfLines(blob);
      if (live) setPages(read);
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [blob]);

  const labels = questions.map((q) => q.label).join('\n');
  const spots = useMemo(() => (pages ? questionSpots(pages, labels.split('\n')) : new Map()), [pages, labels]) as ReturnType<typeof questionSpots>;

  // The seconds of the question being timed change all the time; only what is drawn may redraw the page.
  const drawn = questions.map((q) => `${q.id === currentId ? 'now' : (PEN[q.status] ?? '')}\t${q.id !== currentId && PEN[q.status] && q.activeSec >= 1 ? clock(q.activeSec) : ''}`).join('\n');
  const marks = useMemo(() => {
    const out: PdfMark[] = [];
    const column = new Map((pages ?? []).map((p) => [p.page, { left: Math.min(...p.lines.map((l) => l.x)) - (p.corner?.x ?? 0), right: Math.max(...p.lines.map((l) => l.right ?? l.x)) - (p.corner?.x ?? 0) }]));
    const names = labels.split('\n');
    drawn.split('\n').forEach((d, i) => {
      const [kind, note] = d.split('\t');
      const spot = spots.get(names[i]);
      if (!kind || !spot) return;
      const at = (s: { page: number; top: number; bottom: number }) => ({ page: s.page, top: s.top, bottom: s.bottom, ...column.get(s.page)! });
      if (kind === 'now') out.push(...spot.stem.map((s) => ({ ...at(s), kind: 'stem' as const })), ...spot.spans.map((s) => ({ ...at(s), kind: 'now' as const })));
      else out.push({ ...at(spot.spans[0]), kind: kind as PdfMark['kind'], ...(note ? { note } : {}) });
    });
    return out;
  }, [pages, spots, labels, drawn]);
  return { spots, marks };
}

/** The last press, and whether it is recent enough to ask how hard it was. */
export function useRating(sheet: ProblemSheet, run: SheetRun | undefined) {
  const last = run?.lastPress;
  const question = last ? sheet.questions?.find((q) => q.id === last.questionId) : undefined;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!last) return;
    const left = RATE_WINDOW_MS - (Date.now() - last.at);
    if (left <= 0) return;
    const id = setTimeout(() => setNow(Date.now()), left + 50);
    setNow(Date.now());
    return () => clearTimeout(id);
  }, [last]);
  return { open: !!last && !!question && now - last.at < RATE_WINDOW_MS, last, question };
}
