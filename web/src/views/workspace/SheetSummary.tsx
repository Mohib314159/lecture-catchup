import type { CSSProperties, ReactNode } from 'react';
import type { Module, ProblemSheet, SheetQuestion } from '@core';
import { runSummary } from '@core/questions';
import { formatMin } from '../../lib/format';
import type { SheetRun } from '../../state/questions';
import { PanelTop, Quiet } from './LapCard';
import { NextSteps } from './NextSteps';
import { STATUS_SHORT, STATUS_TINT, clock } from './labels';

/** "7 solved · 1 skipped", broken only between two of them. */
const line = (...parts: (string | false)[]) =>
  parts
    .filter((p) => p !== false)
    .map((p) => p.replace(/ /g, '\u00a0'))
    .join('\u00a0· ');

/** The block on top once every question has been pressed: how it went, in counts and time. */
export function DoneTop({ sheet, module, run }: { sheet: ProblemSheet; module?: Module; run?: SheetRun }) {
  const qs = sheet.questions ?? [];
  const s = runSummary(qs);
  return (
    <PanelTop aria-label="Sheet summary" sheet={sheet} module={module} title={sheet.done ? 'Sheet finished' : 'First pass finished'}>
      <p className="sp-count">{line(`${s.solved} solved`, s.attempted > 0 && `${s.attempted} attempted`, s.skipped > 0 && `${s.skipped} skipped`)}</p>
      <Quiet sheetId={sheet.id} run={run}>
        {line(`${formatMin(Math.round(s.totalSec / 60))} in total`, qs.length > 0 && `${clock(Math.round(s.totalSec / qs.length))} a question`)}
      </Quiet>
    </PanelTop>
  );
}

/** Under it: what next, what to come back to, and the time per question. */
export function SheetSummary({ sheet, onRevisit, solutions }: { sheet: ProblemSheet; onRevisit: (id: string) => void; solutions?: ReactNode }) {
  const qs = sheet.questions ?? [];
  const s = runSummary(qs);
  const max = Math.max(1, ...qs.map((q) => q.activeSec || 0));

  return (
    <section aria-label="What next" className="space-y-5">
      <NextSteps sheet={sheet} />
      {solutions}
      {s.revisit.length > 0 && <p className="text-sm text-ink-3">{s.revisit.length} to revisit. They stay on this sheet until you solve them; click one to work on it now.</p>}
      <ul aria-label="Time per question" style={{ '--n': Math.max(3, ...qs.map((q) => q.label.length)) } as CSSProperties}>
        {qs.map((q) => (
          <Row key={q.id} q={q} max={max} onRevisit={onRevisit} />
        ))}
      </ul>
    </section>
  );
}

function Row({ q, max, onRevisit }: { q: SheetQuestion; max: number; onRevisit: (id: string) => void }) {
  const sec = q.activeSec || 0;
  return (
    <li>
      <button type="button" onClick={() => onRevisit(q.id)} className="sp-spent group" title={`Work on ${q.label} again`}>
        <span className="sp-label text-ink-2 group-hover:text-ink">{q.label}</span>
        <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
          <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(2, (sec / max) * 100)}%`, backgroundColor: STATUS_TINT[q.status], opacity: 0.8 }} />
        </span>
        <span className="sp-how">{STATUS_SHORT[q.status]}</span>
        <span className="sp-long">{clock(sec)}</span>
      </button>
    </li>
  );
}
