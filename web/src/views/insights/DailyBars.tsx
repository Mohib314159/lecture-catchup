import { useState } from 'react';
import { hue } from '../../components/ui';
import type { Module } from '@core';
import { formatDate, formatMin, relativeDay } from '../../lib/format';
import { AXIS_CLS, CardHeader, ChartTip, TipRow, useWidth } from './chart';
import { hourTicks, type DayTotals } from './data';

const H = 220;
const M = { top: 14, right: 52, bottom: 24, left: 40 };
const GAP = 2;

/** Bar with only its top corners rounded (square at the baseline). */
function topRounded(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** Time logged for modules that are gone or archived still counts, so it has a bar of its own. */
const OTHER = { id: ' other', name: 'Other modules', color: 'rgb(var(--c-ink-4))' };
function withOther(days: DayTotals[], modules: Module[]): DayTotals[] {
  return days.map((d) => {
    const rest = d.total - modules.reduce((a, m) => a + (d.byModule[m.id] ?? 0), 0);
    return rest > 0.5 ? { ...d, byModule: { ...d.byModule, [OTHER.id]: rest } } : d;
  });
}

export function DailyBars({
  days: logged,
  modules,
  goalMin,
  today,
}: {
  days: DayTotals[];
  modules: Module[];
  goalMin: number;
  today: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>(640);
  const [hover, setHover] = useState<number | null>(null);
  const days = withOther(logged, modules);
  const n = days.length;
  const maxV = Math.max(goalMin, ...days.map((d) => d.total), 60);
  const ticks = hourTicks(maxV, 4);
  const top = ticks[ticks.length - 1];
  const iw = w - M.left - M.right;
  const ih = H - M.top - M.bottom;
  const slot = iw / n;
  const bw = Math.max(3, Math.min(24, slot * 0.64));
  const sy = (v: number) => M.top + ih - (v / top) * ih;
  const cx = (i: number) => M.left + slot * i + slot / 2;

  const used = [...modules, OTHER].filter((m) => days.some((d) => (d.byModule[m.id] ?? 0) > 0));
  const total = days.reduce((a, d) => a + d.total, 0);
  const active = days.filter((d) => d.total > 0).length;
  const hd = hover != null ? days[hover] : null;

  return (
    <div className="card p-5">
      <CardHeader
        title="Daily minutes"
        sub={
          <>
            Last {n} days · {formatMin(total)} logged · {active} active {active === 1 ? 'day' : 'days'}
          </>
        }
      />
      {used.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2">
          {used.map((m) => (
            <span key={m.id} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-[2px]" style={{ backgroundColor: hue(m.color) }} aria-hidden />
              {m.name}
            </span>
          ))}
        </div>
      )}
      <div ref={ref} className="relative mt-3" onPointerLeave={() => setHover(null)}>
        <svg width={w} height={H} className="block" role="img" aria-label={`Daily study minutes, last ${n} days`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={w - M.right} y1={sy(t)} y2={sy(t)} className="stroke-ink-4" strokeOpacity={t === 0 ? 0.8 : 0.35} />
              <text x={M.left - 8} y={sy(t)} dy="0.32em" textAnchor="end" fontSize={11} className={AXIS_CLS}>
                {t / 60}h
              </text>
            </g>
          ))}

          {days.map((d, i) => {
            let cum = 0;
            const segs = used
              .map((m) => ({ m, v: d.byModule[m.id] ?? 0 }))
              .filter((s) => s.v > 0);
            const dim = hover != null && hover !== i;
            return (
              <g key={d.date} opacity={dim ? 0.45 : 1} style={{ transition: 'opacity 120ms' }}>
                {segs.map((s, k) => {
                  const y0 = sy(cum);
                  cum += s.v;
                  const y1 = sy(cum);
                  const gap = k > 0 && y0 - y1 > GAP + 1 ? GAP : 0;
                  const h = Math.max(0.5, y0 - y1 - gap);
                  const x = cx(i) - bw / 2;
                  const isTop = k === segs.length - 1;
                  return isTop ? (
                    <path key={s.m.id} d={topRounded(x, y1, bw, h, 4)} style={{ fill: hue(s.m.color) }} />
                  ) : (
                    <rect key={s.m.id} x={x} y={y1} width={bw} height={h} style={{ fill: hue(s.m.color) }} />
                  );
                })}
              </g>
            );
          })}

          {/* daily goal (reference line, over bars) */}
          {goalMin > 0 && (
            <g pointerEvents="none">
              <line
                x1={M.left}
                x2={w - M.right}
                y1={sy(goalMin)}
                y2={sy(goalMin)}
                className="stroke-ink-2"
                strokeOpacity={0.8}
                strokeWidth={1.5}
                strokeDasharray="6 4"
              />
              <text x={w - M.right + 6} y={sy(goalMin)} dy="0.32em" fontSize={11} className="fill-ink-2">
                Goal {formatMin(goalMin)}
              </text>
            </g>
          )}

          {days.map((d, i) =>
            (n - 1 - i) % 7 === 0 ? (
              <text key={d.date} x={cx(i)} y={H - 6} textAnchor="middle" fontSize={11} className={AXIS_CLS}>
                {i === n - 1 ? 'Today' : formatDate(d.date, 'short').slice(4)}
              </text>
            ) : null,
          )}

          {days.map((d, i) => (
            <rect
              key={d.date}
              x={M.left + slot * i}
              y={M.top}
              width={slot}
              height={ih}
              fill="transparent"
              // One Tab stop for the chart; the arrow keys go from day to day.
              tabIndex={i === (hover ?? n - 1) ? 0 : -1}
              aria-label={`${formatDate(d.date, 'short')}: ${formatMin(d.total)}`}
              onKeyDown={(e) => {
                const to = e.key === 'ArrowLeft' ? e.currentTarget.previousElementSibling : e.key === 'ArrowRight' ? e.currentTarget.nextElementSibling : null;
                if (!(to instanceof SVGRectElement)) return;
                e.preventDefault();
                to.focus();
              }}
              onPointerEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              className="outline-none"
            />
          ))}
        </svg>
        {hd && hover != null && (
          <ChartTip x={cx(hover)} y={Math.min(sy(hd.total), H - 140)} width={w}>
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span className="text-ink-2">{relativeDay(hd.date, today)}</span>
              <span className="num font-semibold text-ink">{formatMin(hd.total)}</span>
            </div>
            {hd.total === 0 ? (
              <div className="text-ink-3">Nothing logged</div>
            ) : (
              used
                .filter((m) => (hd.byModule[m.id] ?? 0) > 0)
                .reverse()
                .map((m) => <TipRow key={m.id} color={m.color} value={formatMin(hd.byModule[m.id])} name={m.name} />)
            )}
          </ChartTip>
        )}
      </div>
    </div>
  );
}
