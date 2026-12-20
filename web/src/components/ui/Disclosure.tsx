import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

/** Quiet show/hide section. `storageKey` remembers the choice on this device. */
export function Disclosure({
  label,
  hint,
  children,
  storageKey,
  defaultOpen = false,
  className = '',
}: {
  label: ReactNode;
  /** Muted text after the label, e.g. "2 to review". */
  hint?: ReactNode;
  children: ReactNode;
  storageKey?: string;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(() => {
    if (!storageKey) return defaultOpen;
    try {
      const v = localStorage.getItem(storageKey);
      return v == null ? defaultOpen : v === '1';
    } catch {
      return defaultOpen;
    }
  });
  const toggle = () => {
    setOpen((o) => {
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, o ? '0' : '1');
        } catch {
          /* ignore */
        }
      }
      return !o;
    });
  };
  return (
    <section className={className}>
      <button type="button" className="disclosure" aria-expanded={open} onClick={toggle}>
        <ChevronRight size={16} strokeWidth={1.75} className={`transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
        <span className="font-medium">{label}</span>
        {hint != null && <span className="text-ink-3">{hint}</span>}
      </button>
      {open && <div className="mt-3">{children}</div>}
    </section>
  );
}
