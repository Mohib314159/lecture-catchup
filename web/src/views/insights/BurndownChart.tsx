import { useMemo, useState, type PointerEvent, type ReactNode } from 'react';
import { addDays, diffDays } from '@core';
import { formatDate, formatHours, relativeDay } from '../../lib/format';
import { EmptyState } from '../../components/ui';
import { AXIS, CardHeader, ChartTip, GRID, SURFACE, TipRow, useWidth } from './chart';
import { hourTicks, valueAt, type Burndown, type Pt } from './data';

const ACCENT = '#8B9CF7';
const INK2 = '#A4AAB6';
const INK3 = '#6C7280';
const H = 280;
const M = { top: 26, right: 20, bottom: 26, left: 44 };

const dayMonth = (iso: string) => formatDate(iso, 'short').slice(4);

function path(pts: Pt[], sx: (x: number) => number, sy: (y: number) => number) {
  return pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
}

export function BurndownChart({ data, today }: { data: Burndown; today: string }) {
  const [ref, w] = useWidth<HTMLDivElement>(900);
  const [hover, setHover] = useState<number | null>(null);
  const { actual, planned, ideal, xMax, nowX, targetX, start, yMax } = data;

  const iw = w - M.left - M.right;
  const ih = H - M.top - M.bottom;
  const ticks = hourTicks(yMax, 4);
  const top = ticks[ticks.length - 1] || 60;
  const sx = (x: number) => M.left + (x / xMax) * iw;
  const sy = (y: number) => M.top + ih - (y / top) * ih;

  const xTicks = useMemo(() => {
    const every = iw / xMax < 9 ? 14 : 7;
    const out: number[] = [];
    // anchor on Mondays so the axis reads as weeks
    let first = 0;
    while (first < 7 && new Date(addDays(start, first) + 'T00:00').getDay() !== 1) first++;
    for (let x = first; x < xMax; x += every) out.push(x);
    return out;
  }, [start, xMax, iw]);

  if (yMax <= 1 && data.remaining <= 0) {
    return (
      <div className="card p-5">
        <CardHeader title="Burn-down" />
        <EmptyState title="Nothing to burn down yet" body="Add lectures and problem sheets and the remaining work is charted here." />
      </div>
    );
  }

  const last = (pts: Pt[]) => pts[pts.length - 1];
  const actEnd = last(actual);
  const planEnd = planned.length ? last(planned) : null;
  const late = data.finishDate && data.finishDate > data.targetDate ? diffDays(data.targetDate, data.finishDate) : 0;

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * xMax;
    setHover(Math.max(0, Math.min(Math.floor(xMax) - 1, Math.round(x))));
  };

  const hx = hover;
  const hv =
    hx == null
      ? null
      : {
          date: addDays(start, hx),
          actual: hx <= data.todayX ? valueAt(actual, hx) : null,
          planned: valueAt(planned, hx),
          ideal: valueAt(ideal, hx),
        };

  // label the ideal line a third of the way along, above it
  const idealLabel =
    ideal.length === 2
      ? (() => {
          const t = 0.62;
          const x = ideal[0].x + (ideal[1].x - ideal[0].x) * t;
          return { x: sx(x), y: sy(ideal[0].y * (1 - t)) };
        })()
      : null;

  return (
    <div className="card p-5">
      <CardHeader
        title="Burn-down"
        sub="Hours of work left, day by day"
        right={
          <div className="hidden items-center gap-4 text-xs text-ink-3 sm:flex">
            <Key color={ACCENT}>Actual</Key>
            <Key color={ACCENT} dotted>
              Plan
            </Key>
            <Key color={INK3} dashed>
              Ideal pace
            </Key>
          </div>
        }
      />
      <div ref={ref} className="relative mt-4" onPointerLeave={() => setHover(null)}>
        <svg width={w} height={H} className="block overflow-visible" role="img" aria-label={`Burn-down: ${formatHours(data.remaining)} left`}>
          {/* past target */}
          {targetX < xMax && (
            <rect x={sx(targetX)} y={M.top} width={Math.max(0, sx(xMax) - sx(targetX))} height={ih} fill={GRID} opacity={0.08} />
          )}
          {/* grid */}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={w - M.right} y1={sy(t)} y2={sy(t)} stroke={GRID} strokeOpacity={t === 0 ? 0.7 : 0.3} />
              <text x={M.left - 8} y={sy(t)} dy="0.32em" textAnchor="end" {...AXIS} className="num">
                {formatHours(t)}
              </text>
            </g>
          ))}
          {xTicks.map((x) => (
            <text key={x} x={sx(x)} y={H - 6} textAnchor="middle" {...AXIS} className="num">
              {dayMonth(addDays(start, x))}
            </text>
          ))}

          {/* markers */}
          <Marker x={sx(nowX)} top={M.top} bottom={M.top + ih} label="Today" strong />
          {targetX <= xMax && (
            <Marker
              x={sx(targetX)}
              top={M.top}
              bottom={M.top + ih}
              label={`Target ${dayMonth(data.targetDate)}`}
              anchor={sx(targetX) > w - 90 ? 'end' : 'middle'}
            />
          )}

          {/* ideal (reference) */}
          {ideal.length > 0 && (
            <path d={path(ideal, sx, sy)} fill="none" stroke={INK3} strokeWidth={1.5} strokeDasharray="6 4" />
          )}
          {idealLabel && (
            <text x={idealLabel.x + 6} y={idealLabel.y - 8} {...AXIS}>
              Ideal pace
            </text>
          )}

          {/* actual */}
          <path
            d={`${path(actual, sx, sy)}L${sx(actEnd.x)},${sy(0)}L${sx(actual[0].x)},${sy(0)}Z`}
            fill={ACCENT}
            opacity={0.08}
          />
          <path d={path(actual, sx, sy)} fill="none" stroke={ACCENT} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

          {/* planned */}
          {planned.length > 1 && (
            <path
              d={path(planned, sx, sy)}
              fill="none"
              stroke={ACCENT}
              strokeWidth={2}
              strokeDasharray="0.1 5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* end points + direct labels */}
          <circle cx={sx(actEnd.x)} cy={sy(actEnd.y)} r={4.5} fill={ACCENT} stroke={SURFACE} strokeWidth={2} />
          <text
            x={sx(actEnd.x) + 9}
            y={sy(actEnd.y) - 10}
            fontSize={12}
            fill="#E8EAEE"
            fontWeight={600}
            className="num"
          >
            {formatHours(actEnd.y)} left
          </text>
          {planEnd && (
            <>
              <circle cx={sx(planEnd.x)} cy={sy(0)} r={4} fill={SURFACE} stroke={ACCENT} strokeWidth={2} />
              <text
                x={sx(planEnd.x)}
                y={sy(0) - 12}
                textAnchor={sx(planEnd.x) > w - 120 ? 'end' : 'middle'}
                fontSize={11}
                fill={INK2}
              >
                {late ? `Plan ends ${dayMonth(data.finishDate!)}` : `Done ${dayMonth(data.finishDate ?? addDays(start, planEnd.x - 1))}`}
              </text>
            </>
          )}

          {/* hover */}
          {hv && hx != null && (
            <g pointerEvents="none">
              <line x1={sx(hx)} x2={sx(hx)} y1={M.top} y2={M.top + ih} stroke={INK2} strokeOpacity={0.35} />
              {hv.ideal != null && <circle cx={sx(hx)} cy={sy(hv.ideal)} r={3} fill={INK3} stroke={SURFACE} strokeWidth={2} />}
              {hv.planned != null && <circle cx={sx(hx)} cy={sy(hv.planned)} r={4} fill={SURFACE} stroke={ACCENT} strokeWidth={2} />}
              {hv.actual != null && <circle cx={sx(hx)} cy={sy(hv.actual)} r={4.5} fill={ACCENT} stroke={SURFACE} strokeWidth={2} />}
            </g>
          )}
          <rect
            x={M.left}
            y={M.top}
            width={iw}
            height={ih}
            fill="transparent"
            onPointerMove={onMove}
            onPointerDown={onMove}
          />
        </svg>
        {hv && hx != null && (
          <ChartTip x={sx(hx)} y={M.top} width={w}>
            <div className="mb-1 text-ink-2">
              {relativeDay(hv.date, today) === formatDate(hv.date, 'short') ? formatDate(hv.date, 'short') : `${relativeDay(hv.date, today)}, ${dayMonth(hv.date)}`}
              <span className="text-ink-4"> · start of day</span>
            </div>
            {hv.actual != null && <TipRow color={ACCENT} value={formatHours(hv.actual)} name="Actual" />}
            {hv.planned != null && <TipRow color={ACCENT} dashed value={formatHours(hv.planned)} name="Plan" />}
            {hv.ideal != null && <TipRow color={INK3} dashed value={formatHours(hv.ideal)} name="Ideal pace" />}
          </ChartTip>
        )}
      </div>
      {late > 0 && (
        <p className="mt-2 text-sm text-ink-3">
          <span className="text-warn">Behind target.</span> At the current plan you finish {late} {late === 1 ? 'day' : 'days'} after{' '}
          {formatDate(data.targetDate, 'short')}.
        </p>
      )}
    </div>
  );
}

function Marker({
  x,
  top,
  bottom,
  label,
  strong,
  anchor = 'middle',
}: {
  x: number;
  top: number;
  bottom: number;
  label: string;
  strong?: boolean;
  anchor?: 'middle' | 'end';
}) {
  return (
    <g>
      <line x1={x} x2={x} y1={top} y2={bottom} stroke={strong ? INK2 : INK3} strokeOpacity={strong ? 0.45 : 0.5} />
      <text x={anchor === 'end' ? x + 4 : x} y={top - 10} textAnchor={anchor} fontSize={11} fill={strong ? INK2 : INK3}>
        {label}
      </text>
    </g>
  );
}

function Key({ color, dashed, dotted, children }: { color: string; dashed?: boolean; dotted?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="4" aria-hidden>
        <line
          x1="2"
          y1="2"
          x2="14"
          y2="2"
          stroke={color}
          strokeWidth={dashed ? 1.5 : 2}
          strokeLinecap="round"
          strokeDasharray={dotted ? '0.1 4' : dashed ? '4 3' : undefined}
        />
      </svg>
      {children}
    </span>
  );
}
