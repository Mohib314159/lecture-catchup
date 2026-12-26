/**
 * The quick tour: the page dims, one real part of it stays lit, and a small card says what it is for.
 * Nothing is clicked for the student and nothing is saved. Arrow keys and Enter move, Escape leaves.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MiniWindow } from './MiniWindow';
import { pageReady, placeCard, STOPS, type Box, type TourStop } from './steps';
import { endTour, useTourOpen } from './tourState';
import './tour.css';

const PAD = 8;
/** Today may still be drawing its plan when the tour starts. */
const WAIT_MS = 3000;

export function TourHost() {
  return useTourOpen() ? <Tour /> : null;
}

function Tour() {
  const [stops, setStops] = useState<TourStop[] | null>(null);
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const stop = stops?.[i];

  useEffect(() => {
    const t0 = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      if (pageReady() || Date.now() - t0 > WAIT_MS) setStops(STOPS.filter((s) => !s.find || s.find()));
      else timer = setTimeout(look, 100);
    };
    look();
    return () => clearTimeout(timer);
  }, []);

  const measure = useCallback(() => {
    if (!stop) return;
    const r = stop.find?.()?.getBoundingClientRect();
    const win = { w: window.innerWidth, h: window.innerHeight };
    // Only the part on screen is lit, so a long list never pushes the card off the page.
    const x = r ? Math.max(0, r.left - PAD) : 0;
    const y = r ? Math.max(0, r.top - PAD) : 0;
    const b = r ? { x, y, w: Math.min(win.w, r.right + PAD) - x, h: Math.min(win.h, r.bottom + PAD) - y } : null;
    setBox(b);
    const c = card.current;
    if (c) setAt(placeCard(b, { w: c.offsetWidth, h: c.offsetHeight }, win));
  }, [stop]);

  useLayoutEffect(() => {
    const el = stop?.find?.();
    const r = el?.getBoundingClientRect();
    if (el && r && (r.top < 0 || r.top > window.innerHeight - 160)) el.scrollIntoView({ block: 'center' });
    measure();
    card.current?.querySelector<HTMLElement>('.tour-next')?.focus({ preventScroll: true });
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [stop, measure]);

  const count = stops?.length ?? 0;
  const last = i === count - 1;
  const go = (n: number) => (n >= count ? endTour() : setI(Math.max(0, n)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') endTour();
      else if (e.key === 'ArrowRight') go(i + 1);
      else if (e.key === 'ArrowLeft') go(i - 1);
      else if (e.key === 'Tab') {
        // Only the card's own buttons can be reached while the page is dimmed.
        const all = [...(card.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        const k = all.indexOf(document.activeElement as HTMLElement);
        all[(k + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!stop) return null;
  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body">
      <div className="tour-hole" aria-hidden data-none={!box || undefined} style={box ? { transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h } : undefined} />
      <div ref={card} className="tour-card" data-ready={!!at || undefined} data-wide={stop.picture || undefined} style={at ? { transform: `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)` } : undefined}>
        {stop.picture && <MiniWindow />}
        <h2 id="tour-title">{stop.title}</h2>
        <p id="tour-body">{stop.body}</p>
        <div className="tour-acts">
          <button type="button" className="tour-next" onClick={() => go(i + 1)}>
            {last ? 'Got it' : 'Next'}
          </button>
          {i > 0 && (
            <button type="button" onClick={() => go(i - 1)}>
              Back
            </button>
          )}
          {!last && (
            <button type="button" onClick={endTour}>
              Skip
            </button>
          )}
          <span>
            {i + 1} of {count}
          </span>
        </div>
      </div>
    </div>
  );
}
