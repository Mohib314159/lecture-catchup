import { ArrowRight } from 'lucide-react';
import { diffDays, type Plan } from '@core';
import { formatDate, formatMin } from '../../lib/format';

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function StatusStrip({ plan }: { plan: Plan }) {
  const target = formatDate(plan.targetDate, 'short');
  let tone: 'good' | 'bad' = 'good';
  let text: string;
  if (plan.feasible && plan.finishDate) {
    const early = diffDays(plan.finishDate, plan.targetDate);
    const finish = formatDate(plan.finishDate, 'short');
    text =
      early > 0
        ? `On track to finish ${finish} — ${plural(early, 'day')} before your target`
        : `On track to finish ${finish} — on your target day`;
  } else if (plan.feasible) {
    text = `Nothing left before your target of ${target}`;
  } else {
    tone = 'bad';
    text = `Behind: needs +${formatMin(plan.extraMinPerDayNeeded)} a day to hit ${target}`;
  }
  const warnings = plan.warnings.slice(0, 2);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="inline-flex min-w-0 items-center gap-2 text-ink-2">
          <span
            aria-hidden
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone === 'good' ? 'bg-good' : 'bg-bad'}`}
          />
          <span className={tone === 'bad' ? 'text-ink' : undefined}>{text}</span>
        </span>
        {tone === 'bad' && (
          <a
            href="#/plan"
            onClick={(e) => {
              e.preventDefault();
              window.location.hash = '#/plan';
            }}
            className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:text-ink transition-colors duration-150"
          >
            Rebalance in Plan
            <ArrowRight size={14} strokeWidth={1.75} />
          </a>
        )}
      </div>
      {warnings.map((w, i) => (
        <div key={i} className="pl-3.5 text-xs text-ink-3">
          {w}
        </div>
      ))}
    </div>
  );
}
