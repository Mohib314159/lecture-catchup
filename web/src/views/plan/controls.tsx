/** Small inputs used by the what-if panel: a pointer + keyboard slider and a compact stepper. */
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import { TOKENS } from './simulate';
import { hue } from '../../components/ui';

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const snap = (x: number, min: number, step: number) => Math.round((x - min) / step) * step + min;

export interface SliderProps {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  label: string;
  valueText?: string;
  color?: string;
  /** Marks the stored value so the change is visible. */
  baseline?: number;
  className?: string;
}

export function Slider({ value, min, max, step, onChange, label, valueText, color = TOKENS.accent, baseline, className = '' }: SliderProps) {
  const track = useRef<HTMLDivElement>(null);
  const frac = (v: number) => (max > min ? (clamp(v, min, max) - min) / (max - min) : 0);

  const fromClientX = (x: number) => {
    const el = track.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const f = clamp((x - r.left) / r.width, 0, 1);
    const v = clamp(snap(min + f * (max - min), min, step), min, max);
    if (Math.abs(v - value) > 1e-9) onChange(Number(v.toFixed(4)));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    fromClientX(e.clientX);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let v = value;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v = value + step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v = value - step;
    else if (e.key === 'PageUp') v = value + step * 4;
    else if (e.key === 'PageDown') v = value - step * 4;
    else if (e.key === 'Home') v = min;
    else if (e.key === 'End') v = max;
    else return;
    e.preventDefault();
    e.stopPropagation();
    v = clamp(snap(v, min, step), min, max);
    if (Math.abs(v - value) > 1e-9) onChange(Number(v.toFixed(4)));
  };

  const f = frac(value);
  return (
    <div
      ref={track}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) fromClientX(e.clientX);
      }}
      onKeyDown={onKeyDown}
      className={`group relative flex h-5 cursor-pointer touch-none select-none items-center outline-none ${className}`}
    >
      <div className="relative h-1 w-full rounded-full bg-raised shadow-[inset_0_0_0_1px_rgb(var(--c-line))]">
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${f * 100}%`, backgroundColor: hue(color), opacity: 0.85 }} />
        {baseline != null && Math.abs(baseline - value) > 1e-9 && (
          <div
            aria-hidden
            className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-ink-3"
            style={{ left: `${frac(baseline) * 100}%` }}
            title="Saved value"
          />
        )}
      </div>
      <div
        aria-hidden
        className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-line-strong bg-ink transition-transform duration-150 group-hover:scale-110 group-focus-visible:ring-2 group-focus-visible:ring-accent group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-surface"
        style={{ left: `${f * 100}%` }}
      />
    </div>
  );
}

export interface StepperProps {
  value: number;
  step: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  format: (v: number) => ReactNode;
  label: string;
  changed?: boolean;
  className?: string;
  width?: number;
}

export function Stepper({ value, step, min, max, onChange, format, label, changed, className = '', width = 64 }: StepperProps) {
  const set = (v: number) => onChange(clamp(Number(v.toFixed(4)), min, max));
  return (
    <div
      role="group"
      aria-label={label}
      className={`inline-flex h-7 items-center rounded border bg-raised ${changed ? 'border-accent/50' : 'border-line'} ${className}`}
    >
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={value <= min + 1e-9}
        onClick={() => set(value - step)}
        className="flex h-full w-7 items-center justify-center rounded-l text-ink-3 transition-colors duration-150 hover:bg-overlay hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        <Minus size={14} strokeWidth={1.75} />
      </button>
      <span className={`num text-center text-sm ${changed ? 'text-ink' : 'text-ink-2'}`} style={{ width }}>
        {format(value)}
      </span>
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={value >= max - 1e-9}
        onClick={() => set(value + step)}
        className="flex h-full w-7 items-center justify-center rounded-r text-ink-3 transition-colors duration-150 hover:bg-overlay hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        <Plus size={14} strokeWidth={1.75} />
      </button>
    </div>
  );
}

/** Small status pill. Tone colours text only plus a faint fill. */
export function Pill({ tone = 'neutral', children, className = '' }: { tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'accent'; children: ReactNode; className?: string }) {
  const tones = {
    neutral: 'text-ink-2 bg-raised border-line',
    good: 'text-good bg-good/10 border-good/20',
    warn: 'text-warn bg-warn/10 border-warn/20',
    bad: 'text-bad bg-bad/10 border-bad/20',
    accent: 'text-accent bg-accent/10 border-accent/25',
  } as const;
  return (
    <span className={`inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-sm border px-1.5 text-2xs font-medium ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}
