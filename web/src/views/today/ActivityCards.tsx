import { useMemo } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { AppState, ISODate } from '@core';
import { formatDate, formatMin } from '../../lib/format';
import { ModuleDot } from '../../components/ui';
import { recentActivity, timeAgo } from './stats';

// The month calendar that used to sit here lives in Insights (MonthHeatmap), with day details.

/** The last few things studied or finished, newest first. */
export function RecentActivity({ state, today }: { state: AppState; today: ISODate }) {
  const items = useMemo(() => recentActivity(state, 5), [state]);
  const modules = useMemo(() => new Map(state.modules.map((x) => [x.id, x])), [state.modules]);
  const now = new Date();
  return (
    <section aria-label="Recent activity">
      <h3 className="text-sm font-medium text-ink">Recent activity</h3>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-ink-3">Study sessions and finished work show up here.</p>
      ) : (
        <ul className="mt-2">
          {items.map((a) => {
            const mod = modules.get(a.moduleId);
            return (
              <li key={a.key} className="flex items-center gap-3 py-2">
                <ModuleDot color={mod?.color ?? ''} size={6} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5 text-sm text-ink">
                    <span className="truncate">{a.title}</span>
                    {a.completed && <CheckCircle2 size={13} strokeWidth={2} className="shrink-0 text-good" aria-label="finished" />}
                  </div>
                  <div className="truncate text-sm text-ink-3">
                    {mod?.name ?? 'A module you removed'} · {timeAgo(a, now, today, (d) => formatDate(d, 'short'))}
                  </div>
                </div>
                <span className="num shrink-0 text-sm text-ink-3">{a.minutes != null ? formatMin(a.minutes) : 'Done'}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
