/** Shown when the stored plan does not fit before the target: two concrete fixes found by simulation. */
import { AlertTriangle } from 'lucide-react';
import type { Plan } from '@core';
import { formatDate, formatHours, formatMin } from '../../lib/format';
import { formatWeeks, type Fixes } from './simulate';

interface Props {
  plan: Plan;
  fixes: Fixes;
  onApplyMoreTime: () => void;
  onApplyTarget: () => void;
  onOpenWhatIf: () => void;
}

export function FixCallout({ plan, fixes, onApplyMoreTime, onApplyTarget, onOpenWhatIf }: Props) {
  const { moreTime, moveTarget } = fixes;
  return (
    <section className="card border-bad/30" role="alert" aria-label="Plan does not fit">
      <div className="flex items-start gap-3 px-5 pt-4">
        <AlertTriangle size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-bad" />
        <div className="min-w-0">
          <div className="text-base font-medium text-ink">Doesn't fit before {formatDate(plan.targetDate, 'short')}</div>
          <div className="mt-0.5 text-sm text-ink-3">
            {formatHours(plan.shortfallMin)} of work lands after the target
            {plan.finishDate ? `, finishing ${formatDate(plan.finishDate, 'short')}` : ''}.
            {moreTime && moveTarget ? ' Either of these fixes it:' : moreTime || moveTarget ? ' This fixes it:' : ''}
          </div>
        </div>
      </div>
      <div className="mt-3 grid gap-px overflow-hidden rounded-b-lg border-t border-line bg-line sm:grid-cols-2">
        {moreTime && (
          <FixOption
            alone={!moveTarget}
            title={`Add ${formatMin(moreTime.extraMin)} a day`}
            body={`${moreTime.weekly.every((m) => m === moreTime.extraMin) ? 'Every day' : 'On the days you already study'}${moreTime.lectureBand ? ', with wider daily bands' : ''}. Finish ${moreTime.finishDate ? formatDate(moreTime.finishDate, 'short') : 'on time'}.`}
            onApply={onApplyMoreTime}
          />
        )}
        {moveTarget && (
          <FixOption
            alone={!moreTime}
            title={`Move target to ${formatDate(moveTarget.targetDate, 'short')}`}
            body={`${formatWeeks(moveTarget.targetWeeks)} from the start, same hours as now.`}
            onApply={onApplyTarget}
          />
        )}
        {!moreTime && !moveTarget && (
          <div className="bg-surface px-5 py-3 text-sm text-ink-3 sm:col-span-2">
            No single change fixes this. Try a mix in the what-if panel.
          </div>
        )}
        <div className={`flex items-center bg-surface px-5 py-2.5 sm:col-span-2 ${moreTime && moveTarget ? '' : ''}`}>
          <button type="button" className="btn-ghost -ml-2 h-7 text-xs" onClick={onOpenWhatIf}>
            Try other combinations <span className="kbd ml-1">W</span>
          </button>
        </div>
      </div>
    </section>
  );
}

function FixOption({ title, body, alone, onApply }: { title: string; body: string; alone: boolean; onApply: () => void }) {
  return (
    <div className={`flex items-center justify-between gap-4 bg-surface px-5 py-3 ${alone ? 'sm:col-span-2' : ''}`}>
      <div className="min-w-0">
        <div className="num text-sm font-medium text-ink">{title}</div>
        <div className="mt-0.5 text-xs text-ink-3">{body}</div>
      </div>
      <button type="button" className="btn shrink-0" onClick={onApply}>
        Apply
      </button>
    </div>
  );
}
