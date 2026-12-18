import type { ReactNode } from 'react';

export interface StatProps {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  className?: string;
}

export function Stat({ label, value, sub, className = '' }: StatProps) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="label truncate">{label}</div>
      <div className="num mt-1.5 truncate text-2xl font-semibold text-ink">{value}</div>
      {sub != null && <div className="mt-0.5 truncate text-sm text-ink-3">{sub}</div>}
    </div>
  );
}
