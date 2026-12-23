import type { Module, ProblemSheet } from '@core';
import { summarize } from '@core/questions';
import { useRelevantNotes } from '../../components/notes/RelevantNotes';
import { ModuleDot, ProgressBar } from '../../components/ui';
import { formatDate, formatMin, pct } from '../../lib/format';
import { questionActions } from '../../state/questions';

/** Module, title, and one quiet line of progress. */
export function SheetHeader({ sheet, module, today, liveSec }: { sheet: ProblemSheet; module?: Module; today: string; liveSec: number }) {
  const qs = sheet.questions ?? [];
  const sum = summarize(qs);
  const color = module?.color ?? 'rgb(var(--c-accent))';
  const overdue = !!sheet.dueDate && !sheet.done && sheet.dueDate < today;
  const spentMin = qs.length ? Math.floor(liveSec / 60) : (sheet.actualMin ?? 0);

  const notes = useRelevantNotes({ kind: 'sheet', id: sheet.id }, sheet.moduleId, sheet.notesLink?.resourceId);

  const bits: string[] = [];
  if (qs.length) bits.push(`${sum.finished} of ${qs.length - sum.skipped} solved`);
  bits.push(sheet.estMin > 0 ? `${formatMin(spentMin)} of ~${formatMin(sheet.estMin)}` : formatMin(spentMin));

  return (
    <header>
      <div className="flex items-center gap-2 text-sm text-ink-3">
        <ModuleDot color={color} size={8} />
        <span className="truncate">{module?.name ?? 'Module'}</span>
        {sheet.dueDate && (
          <span className={`ml-auto shrink-0 ${overdue ? 'text-bad' : ''}`}>
            {overdue ? 'Was due' : 'Due'} {formatDate(sheet.dueDate, 'short')}
          </span>
        )}
      </div>
      <h2 className="mt-1 truncate font-display text-xl font-bold text-ink" title={sheet.title}>
        {sheet.title}
      </h2>
      <div className="mt-3 flex items-center gap-3">
        <ProgressBar value={sheet.progress} color={color} height={4} className="flex-1" label={`${sheet.title} progress`} />
        <span className="num shrink-0 text-sm text-ink-3">
          {pct(sheet.progress)} · {bits.join(' · ')}
        </span>
      </div>
      {notes.available && (
        <div className="mt-1 flex items-center gap-4 text-sm">
          <button type="button" className="min-h-9 text-ink-2 transition-colors duration-150 hover:text-ink disabled:text-ink-3" disabled={notes.busy} onClick={() => void notes.open()}>
            {notes.busy ? 'Finding notes…' : 'Open relevant notes'}
          </button>
          {notes.hasLink && (
            <button type="button" className="min-h-9 text-xs text-ink-3 transition-colors duration-150 hover:text-ink" onClick={notes.change}>
              Change notes
            </button>
          )}
        </div>
      )}
      {notes.modal}
      {sheet.progressOverride && qs.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-3">
          <span>Progress is set by hand.</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(sheet.progress * 100)}
            onChange={(e) => questionActions.setManualProgress(sheet.id, Number(e.target.value) / 100)}
            className="w-32 accent-accent"
            aria-label="Manual progress"
          />
          <button type="button" className="text-accent hover:underline" onClick={() => questionActions.useQuestionProgress(sheet.id)}>
            Use question progress
          </button>
        </div>
      )}
    </header>
  );
}
