import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { questionTimer } from '../../state/questions';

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

/**
 * Feeds the timer engine: any input counts as activity (throttled), and tab visibility is forwarded
 * so the 5 min idle / 2 min hidden rules work. Also restores a persisted timer on mount.
 */
export function useTimerFeeds() {
  useEffect(() => {
    let last = 0;
    const act = () => {
      const n = Date.now();
      if (n - last < 1000) return;
      last = n;
      questionTimer.activity();
    };
    const evs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart'] as const;
    evs.forEach((ev) => window.addEventListener(ev, act, { capture: true, passive: true }));
    const vis = () => questionTimer.setHidden(document.hidden);
    document.addEventListener('visibilitychange', vis);
    if (document.hidden) questionTimer.setHidden(true);
    return () => {
      evs.forEach((ev) => window.removeEventListener(ev, act, { capture: true }));
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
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
