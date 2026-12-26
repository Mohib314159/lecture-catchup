import { useEffect, useState } from 'react';
import { useViewState } from '../../state/viewState';
import { ChevronRight } from 'lucide-react';
import { lectureProgress, type ItemSource, type Lecture, type Module, type ProblemSheet } from '@core';
import { Modal, hue } from '../../components/ui';

/** Hours-left maths shared by list and detail. */
export function lectureMin(l: Lecture, m: Module): number {
  return l.done ? 0 : ((l.durationMin * (1 - lectureProgress(l))) / m.playbackSpeed) * (1 + m.overhead);
}
export function sheetMin(s: ProblemSheet): number {
  return s.done ? 0 : s.estMin * (1 - s.progress);
}

export function SourceBadge({ source }: { source: ItemSource }) {
  const label = source === 'echo360' ? 'Echo360' : source === 'moodle' ? 'Moodle' : 'Manual';
  return (
    <span
      className={`inline-flex shrink-0 items-center h-5 px-1.5 rounded-sm border text-2xs ${
        source === 'manual' ? 'border-line text-ink-3' : 'border-line-strong text-ink-2 bg-raised'
      }`}
    >
      {label}
    </span>
  );
}

const fieldBase =
  'bg-transparent border border-transparent hover:border-line focus:border-accent focus:bg-raised rounded px-1.5 h-8 text-sm text-ink outline-none transition-colors duration-150 min-w-0';

export function InlineText({
  value,
  onCommit,
  placeholder,
  className = '',
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => {
    const t = v.trim();
    if (t && t !== value) onCommit(t);
    else setV(value);
  };
  return (
    <input
      className={`${fieldBase} w-full ${className}`}
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function InlineNum({
  value,
  onCommit,
  min = 0,
  max,
  width = 'w-14',
  suffix,
}: {
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
  width?: string;
  suffix?: string;
}) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    let n = parseFloat(v);
    if (!Number.isFinite(n)) return setV(String(value));
    n = Math.max(min, max != null ? Math.min(max, n) : n);
    if (n !== value) onCommit(n);
    setV(String(n));
  };
  return (
    <span className="inline-flex items-center gap-1">
      <input
        className={`${fieldBase} ${width} num`}
        inputMode="decimal"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      {suffix && <span className="text-xs text-ink-3">{suffix}</span>}
    </span>
  );
}

/**
 * Ticking a row moves it to the finished ones, which would leave the keyboard nowhere. Call before the change:
 * once the row has gone, its neighbour's tick box takes the focus.
 */
export function keepPlace(from: Element | null) {
  const row = from?.closest('li');
  const near = [row?.nextElementSibling, row?.previousElementSibling].map((x) => x?.querySelector<HTMLElement>('[role="checkbox"]')).find(Boolean);
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) near?.focus({ preventScroll: true });
  });
}

export function Checkbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (e: React.MouseEvent) => void;
  label: string;
}) {
  // 28px hit area around a 16px box.
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={checked ? 'Mark not done' : 'Mark done'}
      onClick={onChange}
      className="group/cb flex h-8 w-8 shrink-0 items-center justify-center rounded"
    >
      <span
        className={`flex h-5 w-5 items-center justify-center rounded-sm border transition-colors duration-150 ${
          checked ? 'bg-accent border-accent' : 'border-line-strong bg-raised group-hover/cb:border-ink-3'
        }`}
      >
        {checked && (
          <svg width="12" height="12" viewBox="0 0 10 10" fill="none" style={{ stroke: 'rgb(var(--c-accent-ink))' }} strokeWidth="1.75">
            <path d="M2 5.2 4.2 7.4 8 3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
    </button>
  );
}

/** 28px icon-only action. Always visible (no hover-only actions). */
export function IconButton({
  label,
  onClick,
  danger = false,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-3 transition-colors duration-150 hover:bg-raised disabled:opacity-40 ${
        danger ? 'hover:text-bad' : 'hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
}

export function Confirm({
  open,
  title,
  body,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} width={400}>
      <p className="text-sm text-ink-2">{body}</p>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn !bg-bad !text-accent-ink !border-bad hover:brightness-110"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function Swatches({ value, onChange, colors }: { value: string; onChange: (c: string) => void; colors: string[] }) {
  return (
    <div className="flex gap-1.5 flex-wrap">
      {colors.map((c) => (
        <button
          key={c}
          aria-label={`Colour ${c}`}
          onClick={() => onChange(c)}
          className={`h-6 w-6 rounded-full border-2 transition-colors duration-150 ${
            value.toLowerCase() === c.toLowerCase() ? 'border-ink' : 'border-transparent hover:border-ink-3'
          }`}
          style={{ background: hue(c) }}
        />
      ))}
    </div>
  );
}

/** Quiet expandable section, collapsed by default. */
export function Disclosure({
  label,
  hint,
  defaultOpen = false,
  children,
}: {
  label: string;
  hint?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useViewState(`backlog.open:${label}`, defaultOpen);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 items-center gap-1.5 rounded px-1.5 text-sm text-ink-2 transition-colors duration-150 hover:bg-raised/60 hover:text-ink"
      >
        <ChevronRight size={14} strokeWidth={1.75} className={`transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
        {label}
        {hint && <span className="text-xs text-ink-3">{hint}</span>}
      </button>
      {open && <div className="mt-3">{children}</div>}
    </div>
  );
}
