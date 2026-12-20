import type { CSSProperties } from 'react';
import { hue, tok } from './hue';

export interface ProgressSegment {
  /** Width of this segment as a fraction of the whole bar (0..1). */
  value: number;
  color: string;
}

export interface ProgressBarProps {
  /** 0..1. Ignored when `segments` is given. */
  value?: number;
  color?: string;
  height?: number;
  /** Stacked segments, left to right. Values are fractions of the full bar. */
  segments?: ProgressSegment[];
  /** Show the raised track behind the fill. Default true. */
  track?: boolean;
  className?: string;
  /** Accessible label, e.g. 'Analysis 3 progress'. */
  label?: string;
}

const clamp = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

export function ProgressBar({
  value = 0,
  color = tok('accent'),
  height = 6,
  segments,
  track = true,
  className = '',
  label,
}: ProgressBarProps) {
  const total = segments ? clamp(segments.reduce((a, s) => a + Math.max(0, s.value), 0)) : clamp(value);
  const style: CSSProperties = { height, borderRadius: height };
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(total * 100)}
      className={`relative w-full overflow-hidden ${track ? 'bg-raised' : ''} ${className}`}
      style={style}
    >
      {segments ? (
        <div className="flex h-full w-full">
          {segments.map((s, i) =>
            s.value > 0 ? (
              <div
                key={i}
                className="h-full transition-[width] duration-150 ease-snappy"
                style={{
                  width: `${clamp(s.value) * 100}%`,
                  backgroundColor: hue(s.color),
                  boxShadow: i > 0 ? `inset 1px 0 0 ${tok('canvas', 0.55)}` : undefined,
                }}
              />
            ) : null,
          )}
        </div>
      ) : (
        <div
          className="h-full transition-[width] duration-150 ease-snappy"
          style={{ width: `${total * 100}%`, backgroundColor: hue(color), borderRadius: height }}
        />
      )}
    </div>
  );
}
