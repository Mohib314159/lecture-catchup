/** Plan warnings and the work the planner could not place, with the reason. Hidden when there is nothing to say. */
import { useMemo } from 'react';
import type { AppState, Plan, UnscheduledItem } from '@core';
import { ModuleDot } from '../../components/ui';
import { formatHours, formatMin } from '../../lib/format';

const REASON: Record<UnscheduledItem['reason'], string> = {
  'no-capacity': 'No study time is set, so nothing can be placed.',
  horizon: 'Beyond the planning window at the current hours.',
  blocked: 'Waiting on lectures that are not in your modules.',
  'no-estimate': 'No time estimate yet. Add a duration in Modules.',
};
const ORDER: UnscheduledItem['reason'][] = ['no-capacity', 'blocked', 'no-estimate', 'horizon'];
const SHOWN = 4;

export function PlanNotes({ plan, state }: { plan: Plan; state: AppState }) {
  const groups = useMemo(() => {
    const by = new Map<UnscheduledItem['reason'], UnscheduledItem[]>();
    for (const u of plan.unscheduled ?? []) {
      if (!by.has(u.reason)) by.set(u.reason, []);
      by.get(u.reason)!.push(u);
    }
    return ORDER.filter((r) => by.has(r)).map((r) => ({ reason: r, items: by.get(r)! }));
  }, [plan.unscheduled]);
  const colors = useMemo(() => new Map(state.modules.map((m) => [m.id, m.color])), [state.modules]);
  if (plan.warnings.length === 0 && groups.length === 0) return null;

  return (
    <section className="rounded-lg bg-raised/40 px-5 py-4" aria-label="Plan notes">
      <div className="label">Plan notes</div>
      {plan.warnings.length > 0 && (
        <ul className="mt-2 space-y-1">
          {plan.warnings.map((w, i) => (
            <li key={i} className="flex gap-2 text-sm text-ink-2">
              <span aria-hidden className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-warn" />
              {w}
            </li>
          ))}
        </ul>
      )}
      {groups.map((g) => {
        // Each item is rounded to a whole minute. When that is all the difference, this is everything left: say the same.
        const each = g.items.reduce((a, u) => a + u.remainingMin, 0);
        const total = Math.abs(each - plan.totals.remainingMin) <= g.items.length ? plan.totals.remainingMin : each;
        return (
          <div key={g.reason} className="mt-3">
            <div className="text-sm text-ink">
              Not in the plan: {g.items.length} {g.items.length === 1 ? 'item' : 'items'}
              {total > 0 && <span className="num text-ink-3"> · {formatHours(total)}</span>}
            </div>
            <div className="text-xs text-ink-3">{REASON[g.reason]}</div>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {g.items.slice(0, SHOWN).map((u) => (
                <li key={`${u.kind}:${u.refId}`} className="inline-flex max-w-[220px] items-center gap-1.5 rounded-sm bg-raised/70 px-2 py-1 text-xs text-ink-2">
                  <ModuleDot color={colors.get(u.moduleId) ?? ''} size={6} />
                  <span className="truncate">{u.title}</span>
                  {u.remainingMin > 0 && <span className="num shrink-0 text-ink-3">{formatMin(u.remainingMin)}</span>}
                </li>
              ))}
              {g.items.length > SHOWN && <li className="px-1 py-1 text-xs text-ink-3">+{g.items.length - SHOWN} more</li>}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
