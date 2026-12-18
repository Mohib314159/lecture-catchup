import { addDays, type Module, type PlanDay } from '@core';
import { formatDate, formatMin } from '../../lib/format';
import { ModuleDot, Tooltip } from '../../components/ui';
import type { WeekBar } from './model';

const MAX_ROWS = 6;

export function TomorrowCard({
  day,
  today,
  modules,
}: {
  day?: PlanDay;
  today: string;
  modules: Map<string, Module>;
}) {
  const isTomorrow = day?.date === addDays(today, 1);
  const total = day ? day.lectureMin + day.sheetMin : 0;
  const shown = day?.tasks.slice(0, MAX_ROWS) ?? [];
  const more = (day?.tasks.length ?? 0) - shown.length;

  return (
    <section className="card p-4" aria-label="Tomorrow">
      <div className="flex items-baseline justify-between gap-2">
        <span className="label">{isTomorrow || !day ? 'Tomorrow' : formatDate(day.date, 'weekday')}</span>
        {day && (
          <span className="num text-xs text-ink-3">
            {formatDate(day.date, 'short')} · {formatMin(total)}
          </span>
        )}
      </div>
      {day ? (
        <ul className="mt-3 space-y-2">
          {shown.map((t) => {
            const m = modules.get(t.moduleId);
            return (
              <li key={t.id} className="flex items-center gap-2.5 text-sm">
                <ModuleDot color={m?.color ?? '#6C7280'} size={6} />
                <span className="min-w-0 flex-1 truncate text-ink-2">
                  {t.title}
                  <span className="text-ink-4"> · {m?.name ?? ''}</span>
                </span>
                <span className="num shrink-0 text-xs text-ink-3">{formatMin(t.minutes)}</span>
              </li>
            );
          })}
          {more > 0 && <li className="pl-4 text-xs text-ink-3">+{more} more</li>}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-ink-3">Nothing planned after today.</p>
      )}
    </section>
  );
}

const BAR_H = 88;

export function WeekCard({ week }: { week: WeekBar[] }) {
  const max = Math.max(60, ...week.map((w) => Math.max(w.minutes, w.capacityMin)));
  const total = week.reduce((a, w) => a + w.minutes, 0);
  return (
    <section className="card p-4" aria-label="This week">
      <div className="flex items-baseline justify-between gap-2">
        <span className="label">Next 7 days</span>
        <span className="num text-xs text-ink-3">{formatMin(total)} planned</span>
      </div>
      <div className="mt-4 grid grid-cols-7 gap-1.5">
        {week.map((w) => {
          const cap = (w.capacityMin / max) * BAR_H;
          const fill = (w.minutes / max) * BAR_H;
          return (
            <Tooltip
              key={w.date}
              className="flex-col items-center"
              content={
                <span className="num">
                  {formatDate(w.date, 'short')} · {formatMin(w.minutes)}
                  {w.capacityMin > 0 ? ` of ${formatMin(w.capacityMin)}` : ' · day off'}
                </span>
              }
            >
              <div className="relative flex w-full items-end justify-center" style={{ height: BAR_H }}>
                {/* capacity track behind the planned bar */}
                <div
                  className="absolute bottom-0 w-full max-w-[20px] rounded-sm bg-raised"
                  style={{ height: Math.max(cap, 3) }}
                />
                <div
                  className={`relative w-full max-w-[20px] rounded-sm transition-[height] duration-150 ${
                    w.isToday ? 'bg-accent' : 'bg-ink-4'
                  }`}
                  style={{ height: w.minutes > 0 ? Math.max(fill, 3) : 0 }}
                />
              </div>
              <span className={`mt-1.5 text-2xs ${w.isToday ? 'font-medium text-ink' : 'text-ink-3'}`}>
                {formatDate(w.date, 'weekday').slice(0, 2)}
              </span>
            </Tooltip>
          );
        })}
      </div>
    </section>
  );
}
