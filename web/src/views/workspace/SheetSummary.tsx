import type { ProblemSheet, SheetQuestion } from '@core';
import { runSummary } from '@core/questions';
import { formatMin } from '../../lib/format';
import { NextSteps } from './NextSteps';
import { STATUS_SHORT, STATUS_TINT, clock } from './labels';

/** Shown once every question has been pressed: counts, time per question, what to revisit, what next. */
export function SheetSummary({ sheet, onRevisit, solutions }: { sheet: ProblemSheet; onRevisit: (id: string) => void; solutions?: React.ReactNode }) {
  const qs = sheet.questions ?? [];
  const s = runSummary(qs);
  const max = Math.max(1, ...qs.map((q) => q.activeSec || 0));
  const parts = [`${s.solved} solved`, s.attempted ? `${s.attempted} attempted` : '', s.skipped ? `${s.skipped} skipped` : ''].filter(Boolean);

  return (
    <section aria-label="Sheet summary" className="rounded-xl border border-line bg-raised/40 p-5">
      <div className="text-sm font-medium text-ink-3">{sheet.done ? 'Sheet finished' : 'First pass finished'}</div>
      <div className="mt-1 font-display text-[28px] font-bold leading-tight text-ink">{parts.join(' · ')}</div>
      <div className="num mt-1 text-[15px] text-ink-2">
        {formatMin(Math.round(s.totalSec / 60))} in total
        {qs.length > 0 && ` · ${clock(Math.round(s.totalSec / qs.length))} per question on average`}
      </div>

      <ul className="mt-5 space-y-1.5" aria-label="Time per question">
        {qs.map((q) => (
          <Row key={q.id} q={q} max={max} onRevisit={onRevisit} />
        ))}
      </ul>

      {s.revisit.length > 0 && (
        <p className="mt-4 text-sm text-ink-3">
          {s.revisit.length} to revisit. They stay on this sheet until you solve them; click one to work on it now.
        </p>
      )}

      {solutions && <div className="mt-4">{solutions}</div>}

      <div className="mt-5 border-t border-line/70 pt-4">
        <NextSteps sheet={sheet} />
      </div>
    </section>
  );
}

function Row({ q, max, onRevisit }: { q: SheetQuestion; max: number; onRevisit: (id: string) => void }) {
  const sec = q.activeSec || 0;
  return (
    <li>
      <button type="button" onClick={() => onRevisit(q.id)} className="group flex h-7 w-full items-center gap-3 text-left" title={`Work on ${q.label} again`}>
        <span className="num w-12 shrink-0 truncate text-sm font-semibold text-ink-2 group-hover:text-ink">{q.label}</span>
        <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-canvas/60">
          <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(2, (sec / max) * 100)}%`, backgroundColor: STATUS_TINT[q.status], opacity: 0.8 }} />
        </span>
        <span className="w-20 shrink-0 truncate text-xs text-ink-3">{STATUS_SHORT[q.status]}</span>
        <span className="num w-14 shrink-0 text-right text-xs text-ink-2">{clock(sec)}</span>
      </button>
    </li>
  );
}
