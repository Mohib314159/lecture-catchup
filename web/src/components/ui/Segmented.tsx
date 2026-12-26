import { onArrows } from './arrows';

export interface SegmentedOption {
  value: string;
  label: string;
}

export interface SegmentedProps {
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  size?: 'sm' | 'md';
}

export function Segmented({ options, value, onChange, className = '', size = 'md' }: SegmentedProps) {
  const h = size === 'sm' ? 'h-8' : 'h-9';
  /** Tab reaches the chosen one (or the first, when none is); the arrows go between them. */
  const stop = options.some((o) => o.value === value) ? value : options[0]?.value;
  return (
    <div role="tablist" onKeyDown={onArrows} className={`inline-flex ${h} items-center rounded border border-line bg-raised p-0.5 ${className}`}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={o.value === stop ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={`h-full rounded-sm px-2.5 text-sm font-medium transition-colors duration-150 ${
              active ? 'bg-overlay text-ink shadow-[0_0_0_1px_rgb(var(--c-line-strong))]' : 'text-ink-3 hover:text-ink-2'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
