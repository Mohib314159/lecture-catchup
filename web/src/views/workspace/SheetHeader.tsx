import { useState } from 'react';
import type { Module, ProblemSheet } from '@core';
import { STATUS_LABEL, isUnresolved, summarize } from '@core/questions';
import { ModuleDot, ProgressBar } from '../../components/ui';
import { formatDate, formatMin, pct } from '../../lib/format';
import { questionActions } from '../../state/questions';
import { STATUS_TINT } from './labels';

export function SheetHeader({ sheet, module, today, onSelect }: { sheet: ProblemSheet; module?: Module; today: string; onSelect: (id: string) => void }) {
  const qs = sheet.questions ?? [];
  const sum = summarize(qs);
  const color = module?.color ?? 'rgb(var(--c-accent))';
  const manual = !!sheet.progressOverride || qs.length === 0;
  const [editing, setEditing] = useState(false);
  const open = qs.filter((q) => isUnresolved(q.status) && q.status !== 'not-started');
  const todo = sum.counts['not-started'];
  const overdue = !!sheet.dueDate && !sheet.done && sheet.dueDate < today;

  const bits: string[] = [];
  if (qs.length) {
    bits.push(`${sum.finished} of ${qs.length} done`);
    if (sum.skipped) bits.push(`${sum.skipped} skipped`);
    if (sum.counts['needs-revision']) bits.push(`${sum.counts['needs-revision']} to revise`);
  }

  return (
    <header>
      <div className="flex items-center gap-2 text-sm text-ink-2">
        <ModuleDot color={color} size={8} />
        <span className="truncate">{module?.name ?? 'Module'}</span>
        {sheet.dueDate && (
          <span className={`ml-auto shrink-0 text-xs ${overdue ? 'text-bad' : 'text-ink-3'}`}>
            {overdue ? 'Overdue, was due' : 'Due'} {formatDate(sheet.dueDate, 'short')}
          </span>
        )}
      </div>
      <h2 className="mt-1 truncate font-display text-xl font-bold text-ink" title={sheet.title}>
        {sheet.title}
      </h2>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="num font-display text-3xl font-bold leading-none text-ink">
          {pct(sheet.progress)}
          {sheet.done && <span className="ml-2 align-middle text-xs font-semibold text-good">Done</span>}
        </div>
        <div className="num text-right text-xs text-ink-3">
          <div>{sheet.estMin > 0 ? `${formatMin(sheet.actualMin ?? 0)} of ~${formatMin(sheet.estMin)}` : formatMin(sheet.actualMin ?? 0)}</div>
          {bits.length > 0 && <div>{bits.join(' · ')}</div>}
        </div>
      </div>
      <ProgressBar value={sheet.progress} color={color} height={5} className="mt-2" label={`${sheet.title} progress`} />

      {open.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="label mr-1">Still open</span>
          {open.slice(0, 8).map((q) => (
            <button
              key={q.id}
              type="button"
              className="pill h-5 px-1.5 text-2xs"
              style={{ ['--tint' as string]: STATUS_TINT[q.status] }}
              title={`${q.label}: ${STATUS_LABEL[q.status]}`}
              onClick={() => onSelect(q.id)}
            >
              {q.label}
            </button>
          ))}
          {open.length > 8 && <span className="text-2xs text-ink-3">+{open.length - 8}</span>}
          {todo > 0 && <span className="text-2xs text-ink-3">and {todo} not started</span>}
        </div>
      )}

      <div className="mt-3 text-xs text-ink-3">
        {manual && qs.length > 0 && (
          <span>
            Progress is set by hand.{' '}
            <button type="button" className="text-accent hover:underline" onClick={() => questionActions.useQuestionProgress(sheet.id)}>
              Use question progress
            </button>
          </span>
        )}
        {manual && qs.length === 0 && !editing && (
          <button type="button" className="hover:text-ink hover:underline" onClick={() => setEditing(true)}>
            Set progress by hand
          </button>
        )}
        {sheet.progressOverride && qs.length > 0 && (
          <label className="mt-2 flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(sheet.progress * 100)}
              onChange={(e) => questionActions.setManualProgress(sheet.id, Number(e.target.value) / 100)}
              className="w-40 accent-accent"
              aria-label="Manual progress"
            />
            <span className="num">{pct(sheet.progress)}</span>
          </label>
        )}
        {manual && qs.length === 0 && editing && (
          <label className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(sheet.progress * 100)}
              onChange={(e) => questionActions.setManualProgress(sheet.id, Number(e.target.value) / 100)}
              className="w-40 accent-accent"
              aria-label="Manual progress"
            />
            <span className="num">{pct(sheet.progress)}</span>
          </label>
        )}
      </div>
    </header>
  );
}
