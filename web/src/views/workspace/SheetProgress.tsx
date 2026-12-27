import { Fragment } from 'react';
import type { ProblemSheet } from '@core';
import { summarize } from '@core/questions';
import { formatDate, formatMin, pct } from '../../lib/format';
import { ModuleDot } from '../../components/ui';
import { questionActions } from '../../state/questions';
import { useAppState } from '../../state/store';

/** One quiet line over the question list: how far along the sheet is, and when it is due. */
export function SheetProgress({ sheet, today, liveSec }: { sheet: ProblemSheet; today: string; liveSec: number }) {
  const qs = sheet.questions ?? [];
  const sum = summarize(qs);
  const color = useAppState((s) => s.modules.find((m) => m.id === sheet.moduleId)?.color);
  const overdue = !!sheet.dueDate && !sheet.done && sheet.dueDate < today;
  const spentMin = qs.length ? Math.floor(liveSec / 60) : (sheet.actualMin ?? 0);

  const bits = [pct(sheet.progress)];
  if (qs.length) bits.push(`${sum.finished} of ${qs.length - sum.skipped} solved`);
  bits.push(sheet.estMin > 0 ? `${formatMin(spentMin)} of ~${formatMin(sheet.estMin)}` : formatMin(spentMin));

  return (
    <div>
      <div className="sp-sum">
        <div>
          {color && <ModuleDot color={color} className="mr-2" />}
          {bits.map((b, i) => (
            <Fragment key={b}>
              <span>
                {b}
                {i < bits.length - 1 && ' ·'}
              </span>{' '}
            </Fragment>
          ))}
        </div>
        {sheet.dueDate && (
          <span className={overdue ? 'font-semibold text-bad' : ''}>
            {overdue ? 'Was due' : 'Due'} {formatDate(sheet.dueDate, 'short')}
          </span>
        )}
      </div>
      {sheet.progressOverride && qs.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
          <span>Progress is set by hand.</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(sheet.progress * 100)}
            onChange={(e) => questionActions.setManualProgress(sheet.id, Number(e.target.value) / 100)}
            className="w-28 accent-accent"
            aria-label="Manual progress"
          />
          <button type="button" className="min-h-9 text-accent hover:underline" onClick={() => questionActions.useQuestionProgress(sheet.id)}>
            Use question progress
          </button>
        </div>
      )}
    </div>
  );
}
