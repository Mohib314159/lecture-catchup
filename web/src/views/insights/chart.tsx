/** Small chart helpers shared by the Insights charts. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { hue } from '../../components/ui';

/** Measure an element's content width (charts draw at real pixel size so text stays 11px). */
export function useWidth<T extends HTMLElement>(fallback = 600) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => setW(Math.max(200, Math.floor(el.clientWidth)));
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** SVG colours come from token classes (fill-*, stroke-*) so charts follow the theme. */
export const AXIS_CLS = 'num fill-ink-3';

/** Floating readout positioned inside a relative chart container. */
export function ChartTip({
  x,
  y,
  width,
  children,
}: {
  x: number;
  y: number;
  /** Container width, to flip the tip so it never overflows. */
  width: number;
  children: ReactNode;
}) {
  const flip = x > width - 200;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 min-w-[150px] rounded bg-overlay px-3 py-2 text-xs shadow-pop"
      style={{ left: flip ? undefined : x + 14, right: flip ? width - x + 14 : undefined, top: Math.max(0, y) }}
    >
      {children}
    </div>
  );
}

/** One tooltip row: line key, value (strong), name (secondary). */
export function TipRow({
  color,
  keyClass,
  value,
  name,
  dashed,
}: {
  /** Hex colour (module colours) or use keyClass for a token class like 'stroke-accent'. */
  color?: string;
  keyClass?: string;
  value: ReactNode;
  name: ReactNode;
  dashed?: boolean;
}) {
  return (
    <div className="flex items-center gap-2 py-0.5">
      <svg width="12" height="2" aria-hidden className="shrink-0">
        <line x1="0" y1="1" x2="12" y2="1" style={color ? { stroke: hue(color) } : undefined} className={keyClass} strokeWidth="2" strokeDasharray={dashed ? '3 2' : undefined} />
      </svg>
      <span className="num font-semibold text-ink">{value}</span>
      <span className="truncate text-ink-3">{name}</span>
    </div>
  );
}

export function CardHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-base font-medium text-ink">{title}</h2>
        {sub && <p className="mt-0.5 text-sm text-ink-3">{sub}</p>}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}
