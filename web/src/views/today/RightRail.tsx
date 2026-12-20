import { addDays, type Module, type PlanDay } from '@core';
import { formatDate, formatMin } from '../../lib/format';
import { ModuleDot } from '../../components/ui';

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
    <section aria-label="Tomorrow">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-ink">{isTomorrow || !day ? 'Tomorrow' : formatDate(day.date, 'weekday')}</h3>
        {day && (
          <span className="num text-sm text-ink-3">
            {formatDate(day.date, 'short')} · {formatMin(total)}
          </span>
        )}
      </div>
      {day ? (
        <ul className="mt-3 space-y-2.5">
          {shown.map((t) => {
            const m = modules.get(t.moduleId);
            return (
              <li key={t.id} className="flex items-center gap-2.5 text-sm">
                <ModuleDot color={m?.color ?? ''} size={6} />
                <span className="min-w-0 flex-1 truncate text-ink-2">
                  {t.title}
                  <span className="text-ink-3"> · {m?.name ?? ''}</span>
                </span>
                <span className="num shrink-0 text-ink-3">{formatMin(t.minutes)}</span>
              </li>
            );
          })}
          {more > 0 && (
            <li className="pl-4 text-sm text-ink-3">
              +{more} more ·{' '}
              <a href="#/plan" className="underline-offset-4 hover:text-ink hover:underline">
                Plan
              </a>
            </li>
          )}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-ink-3">Nothing planned after today.</p>
      )}
    </section>
  );
}
