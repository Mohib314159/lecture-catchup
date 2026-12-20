import { useState } from 'react';
import { formatMin } from '../../lib/format';
import { EmptyState, hue } from '../../components/ui';
import { AXIS_CLS, CardHeader, ChartTip, useWidth } from './chart';
import { niceTicks, type VelocityRow } from './data';

const ROW = 40;
const TOP = 6;
const AXIS_H = 22;

const fmtX = (x: number) => `${(Math.round(x * 10) / 10).toFixed(1)}×`;

export function VelocityChart({ rows }: { rows: VelocityRow[] }) {
  const [ref, w] = useWidth<HTMLDivElement>(420);
  const [hover, setHover] = useState<number | null>(null);
  const withData = rows.filter((r) => r.lectureSamples > 0);
  const without = rows.filter((r) => r.lectureSamples === 0);

  if (!withData.length) {
    return (
      <div className="card p-5">
        <CardHeader title="Learning velocity" sub="Real minutes per lecture against the estimate" />
        <EmptyState
          title="No timed lectures yet"
          body="Finish a few lectures with the timer or the extension running and your real pace shows up here."
        />
      </div>
    );
  }

  const headline = [...withData].sort((a, b) => Math.abs(b.multiplier - 1) - Math.abs(a.multiplier - 1))[0];
  const labelW = Math.min(124, Math.max(92, w * 0.3));
  const multW = 52;
  const x0 = labelW + 8;
  const x1 = w - multW - 10;
  const maxV = Math.max(...withData.flatMap((r) => [r.estPerLecture, r.actualPerLecture]), 10);
  const ticks = niceTicks(maxV, 3);
  const top = ticks[ticks.length - 1];
  const sx = (v: number) => x0 + (v / top) * (x1 - x0);
  const H = TOP + withData.length * ROW + AXIS_H;

  return (
    <div className="card p-5">
      <CardHeader title="Learning velocity" sub="Real minutes per lecture against the estimate" />
      <p className="mt-4 text-base text-ink">
        You take <span className="num font-semibold">{fmtX(headline.multiplier)}</span> the estimate for {headline.module.name} lectures.
      </p>
      <div className="mt-3 flex items-center gap-4 text-xs text-ink-3">
        <span className="inline-flex items-center gap-1.5">
          <svg width="10" height="10" aria-hidden>
            <circle cx="5" cy="5" r="3.5" className="fill-surface stroke-ink-3" strokeWidth="1.5" />
          </svg>
          Estimate
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="10" height="10" aria-hidden>
            <circle cx="5" cy="5" r="4" className="fill-ink-2" />
          </svg>
          Actual
        </span>
      </div>
      <div ref={ref} className="relative mt-2" onPointerLeave={() => setHover(null)}>
        <svg width={w} height={H} className="block" role="img" aria-label="Estimated and actual minutes per lecture by module">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={sx(t)} x2={sx(t)} y1={TOP} y2={H - AXIS_H} className="stroke-ink-4" strokeOpacity={0.35} />
              <text x={sx(t)} y={H - 6} textAnchor="middle" fontSize={11} className={AXIS_CLS}>
                {t}m
              </text>
            </g>
          ))}
          {withData.map((r, i) => {
            const cy = TOP + i * ROW + ROW / 2;
            const a = sx(r.estPerLecture);
            const b = sx(r.actualPerLecture);
            const dim = hover != null && hover !== i;
            return (
              <g key={r.module.id} opacity={dim ? 0.45 : 1} style={{ transition: 'opacity 120ms' }}>
                <circle cx={6} cy={cy} r={4} style={{ fill: hue(r.module.color) }} />
                <text x={16} y={cy} dy="0.32em" fontSize={13} className="fill-ink-2">
                  {r.module.name.length > 14 && labelW < 110 ? `${r.module.name.slice(0, 12)}…` : r.module.name}
                </text>
                <line x1={Math.min(a, b)} x2={Math.max(a, b)} y1={cy} y2={cy} style={{ stroke: hue(r.module.color) }} strokeOpacity={0.45} strokeWidth={2} />
                <circle cx={a} cy={cy} r={4.5} className="fill-surface stroke-ink-3" strokeWidth={1.5} />
                <circle cx={b} cy={cy} r={5} style={{ fill: hue(r.module.color) }} className="stroke-surface" strokeWidth={2} />
                <text x={w} y={cy} dy="0.32em" textAnchor="end" fontSize={13} fontWeight={600} className="num fill-ink">
                  {fmtX(r.multiplier)}
                </text>
                <rect
                  x={0}
                  y={cy - ROW / 2}
                  width={w}
                  height={ROW}
                  fill="transparent"
                  tabIndex={0}
                  className="outline-none"
                  aria-label={`${r.module.name}: estimate ${formatMin(r.estPerLecture)}, actual ${formatMin(r.actualPerLecture)} per lecture`}
                  onPointerEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                />
              </g>
            );
          })}
        </svg>
        {hover != null && withData[hover] && (
          <ChartTip x={sx(Math.max(withData[hover].estPerLecture, withData[hover].actualPerLecture))} y={TOP + hover * ROW + ROW} width={w}>
            <div className="mb-1 text-ink-2">{withData[hover].module.name}</div>
            <Line label="Estimate" value={formatMin(withData[hover].estPerLecture)} />
            <Line label="Actual" value={formatMin(withData[hover].actualPerLecture)} />
            <div className="mt-1 text-ink-3">
              {withData[hover].lectureSamples} timed {withData[hover].lectureSamples === 1 ? 'lecture' : 'lectures'}
              {withData[hover].sheetMultiplier != null && <> · sheets {fmtX(withData[hover].sheetMultiplier!)}</>}
            </div>
          </ChartTip>
        )}
      </div>
      <p className="mt-3 text-sm text-ink-3">
        The planner scales each module&apos;s future estimates by its multiplier.
        {without.length > 0 && <> No timed lectures yet for {without.map((r) => r.module.name).join(', ')}.</>}
      </p>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-0.5">
      <span className="text-ink-3">{label}</span>
      <span className="num font-semibold text-ink">{value}</span>
    </div>
  );
}
