import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface MenuItem {
  label: string;
  hint?: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** Shown as a tooltip, e.g. why it is disabled. */
  title?: string;
  /** Deletes something: shown in the warning colour. */
  danger?: boolean;
}

/** Small dropdown menu. Closes on outside click, Escape, or after a choice. */
export function Menu({
  label,
  trigger,
  items,
  align = 'right',
  className = '',
  triggerClassName = 'btn',
}: {
  label: string;
  trigger: ReactNode;
  /** A function is asked each time the menu opens. */
  items: MenuItem[] | (() => MenuItem[]);
  align?: 'left' | 'right';
  className?: string;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Opens upwards when there is no room for it below. */
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    if (!open || !list.current || !button.current) return;
    const b = button.current.getBoundingClientRect();
    const h = list.current.offsetHeight + 12;
    setUp(b.bottom + h > window.innerHeight && b.top - h > 72);
  }, [open]);
  // Closing the menu gives the keyboard its place back, so a dialog opened from here returns to it too.
  const close = () => {
    if (ref.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus());
    return () => {
      document.removeEventListener('mousedown', off);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={ref} className={`relative ${className}`}>
      <button ref={button} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={triggerClassName}>
        {trigger}
      </button>
      {open && (
        <div
          ref={list}
          role="menu"
          aria-label={label}
          className={`absolute z-30 ${up ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} w-max min-w-[220px] max-w-[320px] rounded-lg border border-line bg-overlay p-1 shadow-pop ${align === 'right' ? 'right-0' : 'left-0'}`}
          onKeyDown={(e) => {
            if (e.key === 'Tab') return close();
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            const els = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
            const i = els.indexOf(document.activeElement as HTMLElement);
            els[(i + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length]?.focus();
          }}
        >
          {(typeof items === 'function' ? items() : items).map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              title={it.title}
              onClick={() => {
                close();
                it.onSelect();
              }}
              className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm outline-none transition-colors hover:bg-raised focus-visible:bg-raised ${it.danger ? 'text-bad' : 'text-ink-2 hover:text-ink focus-visible:text-ink'} disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent`}
            >
              {it.icon && <span className="flex w-4 shrink-0 justify-center text-ink-3">{it.icon}</span>}
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.hint && <span className="kbd">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
