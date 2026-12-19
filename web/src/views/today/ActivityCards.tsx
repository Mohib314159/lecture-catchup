import { useMemo } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { parseISODate, toISODate, type AppState, type ISODate } from '@core';
import { formatDate, formatMin } from '../../lib/format';
import { ModuleDot } from '../../components/ui';
import { STEPS, step } from '../insights/MonthHeatmap';
import { recentActivity, timeAgo } from './stats';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** This month's study minutes per day. Read-only; the full calendar is in Insights. */
export function MonthCard({ state, today }: { state: AppState; today: ISODate }) {
  const t = parseISODate(today);
  const y = t.getFullYear();
  const m = t.getMonth();
  const mins = useMemo(() => {
    const out = new Map<ISODate, number>();
    for (const s of state.sessions) if (s.minutes > 0) out.set(s.date, (out.get(s.date) ?? 0) + s.minutes);
    return out;
  }, [state.sessions]);

  const cells = useMemo(() => {
    const lead = (new Date(y, m, 1).getDay() + 6) % 7; // Monday first
    const count = new Date(y, m + 1, 0).getDate();
    const out: (ISODate | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= count; d++) out.push(toISODate(new Date(y, m, d)));
    while (out.length % 7) out.push(null);
    return out;
  }, [y, m]);

  const dates = cells.filter((c): c is ISODate => !!c);
  const total = dates.reduce((a, d) => a + (mins.get(d) ?? 0), 0);
  const activeDays = dates.filter((d) => (mins.get(d) ?? 0) > 0).length;

  return (
    <section className="card p-4" aria-label="This month">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="heading text-lg">{MONTHS[m]}</h3>
        <a href="#/insights" className="text-xs text-ink-3 transition-colors hover:text-ink">
          Insights
        </a>
      </div>
      <p className="num mt-0.5 text-xs text-ink-3">
        {total > 0 ? `${formatMin(total)} studied · ${activeDays} active ${activeDays === 1 ? 'day' : 'days'}` : 'Nothing logged this month yet'}
      </p>
      <div className="mt-3 grid grid-cols-7 gap-1" role="img" aria-label={`${MONTHS[m]}: ${formatMin(total)} studied over ${activeDays} days`}>
        {WEEKDAYS.map((d, i) => (
          <div key={i} className="pb-0.5 text-center text-2xs text-ink-4">
            {d}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} className="aspect-square" />;
          const v = mins.get(d) ?? 0;
          const future = d > today;
          return (
            <div
              key={d}
              title={`${formatDate(d, 'short')}: ${v ? formatMin(v) : future ? 'ahead' : 'nothing logged'}`}
              className={`flex aspect-square items-center justify-center rounded-[5px] text-2xs ${future ? 'bg-raised/40 text-ink-4' : STEPS[step(v)].cell} ${
                d === today ? 'ring-1 ring-inset ring-ink-2' : ''
              }`}
            >
              <span className="num">{parseISODate(d).getDate()}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The last few things studied or finished, newest first. */
export function RecentActivity({ state, today }: { state: AppState; today: ISODate }) {
  const items = useMemo(() => recentActivity(state, 5), [state]);
  const modules = useMemo(() => new Map(state.modules.map((x) => [x.id, x])), [state.modules]);
  const now = new Date();
  return (
    <section className="card p-5" aria-label="Recent activity">
      <h3 className="heading text-lg">Recent activity</h3>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-ink-3">Study sessions and finished work show up here.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line/70">
          {items.map((a) => {
            const mod = modules.get(a.moduleId);
            return (
              <li key={a.key} className="flex items-center gap-3 py-2.5">
                <ModuleDot color={mod?.color ?? '#8189A0'} size={8} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5 text-sm text-ink">
                    <span className="truncate">{a.title}</span>
                    {a.completed && <CheckCircle2 size={13} strokeWidth={2} className="shrink-0 text-good" aria-label="finished" />}
                  </div>
                  <div className="truncate text-xs text-ink-3">
                    {mod?.name ?? 'Unknown module'} · {timeAgo(a, now, today, (d) => formatDate(d, 'short'))}
                  </div>
                </div>
                <span className="num shrink-0 text-sm text-ink-2">{a.minutes != null ? formatMin(a.minutes) : 'Done'}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
