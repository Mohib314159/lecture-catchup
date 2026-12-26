import { useMemo } from 'react';
import { TriangleAlert } from 'lucide-react';
import { addDays, capacityFor, diffDays, type DeadlineRisk, type ISODate } from '@core';
import { formatDate, formatMin } from '../../lib/format';
import { toast } from '../../lib/toast';
import { actions, getState, mutate } from '../../state/store';

const SHOWN = 2;

/** Prioritise a module, with Undo. */
function prioritise(moduleId: string) {
  const m = getState().modules.find((x) => x.id === moduleId);
  if (!m) return;
  const prev = m.priority;
  actions.updateModule(moduleId, { priority: 3 });
  toast(`${m.name} set to high priority`, { label: 'Undo', run: () => actions.updateModule(moduleId, { priority: prev }) });
}

/** Add `extra` minutes to every day from today until `until` (as day overrides), with Undo. */
function addTime(today: ISODate, until: ISODate, extra: number) {
  const before = getState().availability.overrides ?? {};
  const prev: Record<string, number | undefined> = {};
  mutate((s) => {
    const { weekly } = s.availability;
    const overrides = { ...s.availability.overrides };
    for (let d = today; diffDays(d, until) >= 0; d = addDays(d, 1)) {
      prev[d] = before[d];
      overrides[d] = capacityFor(d, weekly, s.availability.overrides ?? {}) + extra;
    }
    return { ...s, availability: { ...s.availability, overrides } };
  });
  toast(`Added ${formatMin(extra)} a day until ${formatDate(until, 'short')}`, {
    label: 'Undo',
    run: () =>
      mutate((s) => {
        const overrides = { ...s.availability.overrides };
        for (const [d, v] of Object.entries(prev)) {
          if (v === undefined) delete overrides[d];
          else overrides[d] = v;
        }
        return { ...s, availability: { ...s.availability, overrides } };
      }),
  });
}

/**
 * Deadlines that need attention now: at risk as planned, or not fitting at all. Overdue items stay in
 * the Inbox (their submission state is unknown), so this never turns into a wall of red.
 */
export const needAttention = (risks: DeadlineRisk[]) => risks.filter((r) => r.level === 'at-risk' || r.level === 'impossible');

export function RiskBanner({ risks, today, moduleName }: { risks: DeadlineRisk[]; today: ISODate; moduleName: (id?: string) => string | undefined }) {
  const shown = useMemo(() => needAttention(risks), [risks]);
  if (shown.length === 0) return null;
  const rest = shown.length - SHOWN;

  return (
    <section className="rounded-lg bg-warn/[0.07] px-4 py-3" aria-label="Deadlines at risk">
      <ul className="space-y-3">
        {shown.slice(0, SHOWN).map((r) => {
          const mod = moduleName(r.moduleId);
          const head =
            r.level === 'impossible'
              ? `${r.title} doesn't fit before ${formatDate(r.dueDate, 'short')}`
              : `${r.title} is at risk for ${formatDate(r.dueDate, 'short')}`;
          return (
            <li key={r.id} className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <TriangleAlert size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-warn" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ink">
                    {head}
                    {mod && <span className="font-normal text-ink-3"> · {mod}</span>}
                  </div>
                  <div className="mt-0.5 text-sm text-ink-3">
                    {r.detail}
                    {r.level === 'impossible' && r.shortfallMin > 0 ? ` About ${formatMin(r.shortfallMin)} won't fit as things stand.` : ''}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2 pl-6 sm:pl-0">
                {r.fix?.prioritiseModuleId && (
                  <button type="button" className="btn h-8" onClick={() => prioritise(r.fix!.prioritiseModuleId!)}>
                    Prioritise {moduleName(r.fix.prioritiseModuleId) ?? 'module'}
                  </button>
                )}
                {r.fix?.extraMinPerDay ? (
                  <button type="button" className="btn h-8" onClick={() => addTime(today, r.dueDate, r.fix!.extraMinPerDay!)}>
                    +{formatMin(r.fix.extraMinPerDay)} a day
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {rest > 0 && (
        <a href="#/inbox" className="mt-2 inline-block pl-6 text-sm text-ink-3 transition-colors hover:text-ink">
          {rest} more in Inbox
        </a>
      )}
    </section>
  );
}
