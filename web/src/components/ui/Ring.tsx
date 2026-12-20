import type { ReactNode } from 'react';
import { hue, tok } from './hue';

export interface RingProps {
  /** 0..1 */
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  /** Track colour. Defaults to the raised surface. */
  trackColor?: string;
  children?: ReactNode;
  className?: string;
}

export function Ring({ value, size = 64, stroke = 6, color = tok('accent'), trackColor = tok('raised'), children, className = '' }: RingProps) {
  const v = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className={`relative inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: trackColor }} strokeWidth={stroke} />
        {v > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - v)}
            style={{ stroke: hue(color), transition: 'stroke-dashoffset 150ms cubic-bezier(0.2, 0.8, 0.2, 1)' }}
          />
        )}
      </svg>
      {children != null && <div className="absolute inset-0 flex items-center justify-center text-center">{children}</div>}
    </div>
  );
}
