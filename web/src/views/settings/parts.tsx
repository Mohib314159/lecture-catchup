/** Shared Settings layout pieces. Feature sections in ./sections use these to match the page. */
import type { ReactNode } from 'react';

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-x-10 gap-y-4 py-8 border-b border-line last:border-b-0">
      <div>
        <h2 className="text-base font-medium text-ink">{title}</h2>
        {hint && <p className="text-sm text-ink-3 mt-1 max-w-[220px]">{hint}</p>}
      </div>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  );
}

export function Row({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-6">
      <div className="min-w-0">
        <div className="text-sm text-ink">{label}</div>
        {help && <div className="text-xs text-ink-3 mt-0.5 max-w-md">{help}</div>}
      </div>
      <div className="shrink-0 flex items-center gap-2">{children}</div>
    </div>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 accent-accent" />;
}
