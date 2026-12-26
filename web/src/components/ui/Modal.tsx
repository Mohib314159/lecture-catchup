import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
  /** Align the panel near the top (palette style) instead of centred. */
  top?: boolean;
  /** Hide the default header (title + close button). */
  bare?: boolean;
  className?: string;
}

const CAN_FOCUS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Tab goes round inside the dialog instead of wandering off onto the page behind it. */
function keepInside(e: KeyboardEvent, el: HTMLElement | null) {
  const top = [...document.querySelectorAll('[aria-modal="true"]')].pop();
  if (!el || top !== el) return;
  const all = [...el.querySelectorAll<HTMLElement>(CAN_FOCUS)].filter((x) => x.getClientRects().length > 0);
  if (all.length === 0) return e.preventDefault();
  const here = document.activeElement;
  const end = e.shiftKey ? all[0] : all[all.length - 1];
  if (here === end || !el.contains(here)) {
    e.preventDefault();
    (e.shiftKey ? all[all.length - 1] : all[0]).focus();
  }
}

export function Modal({ open, onClose, title, children, width = 520, top = false, bare = false, className = '' }: ModalProps) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === 'Tab') keepInside(e, panel.current);
    };
    window.addEventListener('keydown', onKey);
    // focus the first focusable element, or the panel itself
    requestAnimationFrame(() => {
      const el = panel.current;
      if (!el || el.contains(document.activeElement)) return;
      const f = el.querySelector<HTMLElement>('[autofocus], input, textarea, select, button:not([data-modal-close]), [tabindex]:not([tabindex="-1"])');
      (f ?? el).focus();
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-[58] flex justify-center lc-scrim px-3 ${top ? 'items-start pt-[12vh]' : 'items-center py-6'}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{ animation: 'lc-fade 150ms ease-out' }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        tabIndex={-1}
        className={`flex max-h-full w-full flex-col overflow-hidden rounded-lg bg-overlay shadow-pop outline-none ${className}`}
        style={{ maxWidth: width, animation: 'lc-pop 150ms cubic-bezier(0.2, 0.8, 0.2, 1)' }}
      >
        {!bare && (
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line pl-5 pr-3">
            <div className="truncate text-base font-medium text-ink">{title}</div>
            <button type="button" data-modal-close className="btn-ghost h-9 w-9 justify-center px-0" onClick={onClose} aria-label="Close">
              <X size={15} strokeWidth={1.75} />
            </button>
          </div>
        )}
        <div className={bare ? 'min-h-0 flex-1' : 'min-h-0 flex-1 overflow-y-auto p-5'}>{children}</div>
      </div>
      <style>{`@keyframes lc-fade{from{opacity:0}to{opacity:1}}@keyframes lc-pop{from{opacity:0;transform:translateY(4px) scale(.99)}to{opacity:1;transform:none}}`}</style>
    </div>,
    document.body,
  );
}
