import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { parseISODate, toISODate, type AppState, type ISODate, type PlanDay, type StudySession } from '@core';
import { formatDate, formatMin, relativeDay } from '../../lib/format';
import { ModuleDot } from '../../components/ui';
import { CardHeader } from './chart';
import { sessionsByDate } from './data';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** 0, <2h, 2–4h, 4–6h, 6h+ (shared with the Today month card) */
export const STEPS = [
  { label: '0', cell: 'bg-raised text-ink-3' },
  { label: '<2h', cell: 'bg-accent/15 text-ink-2' },
  { label: '2–4h', cell: 'bg-accent/35 text-ink' },
  { label: '4–6h', cell: 'bg-accent/60 text-ink' },
  { label: '6h+', cell: 'bg-accent/90 text-accent-ink' },
];

export function step(min: number) {
  if (min <= 0) return 0;
  if (min < 120) return 1;
  if (min < 240) return 2;
  if (min < 360) return 3;
  return 4;
}

const SOURCE: Record<StudySession['source'], string> = { timer: 'Timer', extension: 'Echo360', manual: 'Logged', workspace: 'Sheet workspace' };

export function MonthHeatmap({ state, today, planDays }: { state: AppState; today: ISODate; planDays: PlanDay[] }) {
  const t = parseISODate(today);
  const [ym, setYm] = useState({ y: t.getFullYear(), m: t.getMonth() });
    const byDate = useMemo(() => sessionsByDate(state.sessions), [state.sessions]);
  // open on today, or the latest day with study logged
  const [selected, setSelected] = useState<ISODate>(() => {
    if (byDate.has(today)) return today;
    const past = [...byDate.keys()].filter((d) => d < today).sort();
    return past[past.length - 1] ?? today;
  });
  const planByDate = useMemo(() => new Map(planDays.map((d) => [d.date, d])), [planDays]);
  const mins = (d: ISODate) => (byDate.get(d) ?? []).reduce((a, s) => a + s.minutes, 0);

  const cells = useMemo(() => {
    const first = new Date(ym.y, ym.m, 1);
    const lead = (first.getDay() + 6) % 7; // Monday-first
    const count = new Date(ym.y, ym.m + 1, 0).getDate();
    const out: (ISODate | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= count; d++) out.push(toISODate(new Date(ym.y, ym.m, d)));
    while (out.length % 7) out.push(null);
    return out;
  }, [ym]);

  const monthDates = cells.filter((c): c is ISODate => !!c);
  const monthTotal = monthDates.reduce((a, d) => a + mins(d), 0);
  const activeDays = monthDates.filter((d) => mins(d) > 0).length;

  const shift = (n: number) => setYm(({ y, m }) => {
    const d = new Date(y, m + n, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
  });

  return (
    <div className="card p-5">
      <CardHeader
        title={`${MONTHS[ym.m]} ${ym.y}`}
        sub={
          monthTotal > 0 ? (
            <>
              {formatMin(monthTotal)} studied · {activeDays} active {activeDays === 1 ? 'day' : 'days'}
            </>
          ) : (
            'Nothing logged this month'
          )
        }
        right={
          <div className="flex items-center gap-0.5">
            <button type="button" className="btn-ghost h-7 w-7 justify-center px-0" onClick={() => shift(-1)} aria-label="Previous month">
              <ChevronLeft size={15} strokeWidth={1.75} />
            </button>
            <button type="button" className="btn-ghost h-7 w-7 justify-center px-0" onClick={() => shift(1)} aria-label="Next month">
              <ChevronRight size={15} strokeWidth={1.75} />
            </button>
          </div>
        }
      />

      <div className="mt-4 flex flex-col gap-5 sm:flex-row">
        <div className="w-full sm:w-[300px] sm:shrink-0">
          <div className="grid grid-cols-7 gap-1">
            {WEEKDAYS.map((d, i) => (
              <div key={i} className="pb-1 text-center text-2xs text-ink-3">
                {d}
              </div>
            ))}
            {cells.map((d, i) => {
              if (!d) return <div key={`e${i}`} className="aspect-square" />;
              const m = mins(d);
              const s = STEPS[step(m)];
              const future = d > today;
              const isToday = d === today;
              const isSel = d === selected;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setSelected(d)}
                  aria-pressed={isSel}
                  aria-label={`${formatDate(d, 'long')}: ${m ? formatMin(m) : 'nothing logged'}`}
                  className={`relative aspect-square rounded-sm text-left transition-[box-shadow,filter] duration-150 hover:brightness-125 ${
                    future ? 'bg-raised/40 text-ink-4' : s.cell
                  } ${isSel ? 'ring-1 ring-inset ring-ink' : ''} ${isToday ? 'outline outline-1 outline-offset-2 outline-ink-3' : ''}`}
                >
                  <span className="num absolute left-1.5 top-1 text-2xs">{parseISODate(d).getDate()}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-ink-3">
            {STEPS.map((s) => (
              <span key={s.label} className="inline-flex items-center gap-1.5">
                <span className={`inline-block h-2.5 w-2.5 rounded-[3px] ${s.cell}`} aria-hidden />
                {s.label}
              </span>
            ))}
          </div>
        </div>

        <DayPanel date={selected} today={today} state={state} sessions={byDate.get(selected) ?? []} plan={planByDate.get(selected)} />
      </div>
    </div>
  );
}

function DayPanel({
  date,
  today,
  state,
  sessions,
  plan,
}: {
  date: ISODate;
  today: ISODate;
  state: AppState;
  sessions: StudySession[];
  plan?: PlanDay;
}) {
  const mod = new Map(state.modules.map((m) => [m.id, m]));
  const lec = new Map(state.lectures.map((l) => [l.id, l]));
  const sh = new Map(state.sheets.map((s) => [s.id, s]));
  const total = sessions.reduce((a, s) => a + s.minutes, 0);
  const future = date > today;
  const sorted = [...sessions].sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
  const rel = relativeDay(date, today);
  const heading = rel === formatDate(date, 'short') ? formatDate(date, 'long') : `${rel}, ${formatDate(date, 'short').slice(4)}`;

  const title = (s: StudySession) => {
    if (s.kind === 'lecture') {
      const l = lec.get(s.refId);
      return l ? l.title : 'Lecture';
    }
    return sh.get(s.refId)?.title ?? 'Problem sheet';
  };

  return (
    <div className="min-w-0 flex-1 border-t border-line pt-4 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
      <div className="text-sm text-ink-2">{heading}</div>
      {future ? (
        <>
          <div className="num mt-1 text-xl font-semibold text-ink">
            {plan ? formatMin(plan.lectureMin + plan.sheetMin) : '0m'}
            <span className="ml-1.5 text-sm font-normal text-ink-3">planned</span>
          </div>
          {plan && plan.tasks.length > 0 ? (
            <ul className="mt-3 space-y-2">
              {plan.tasks.map((t) => (
                <li key={t.id} className="flex items-center gap-2.5 text-sm">
                  <ModuleDot color={mod.get(t.moduleId)?.color ?? 'currentColor'} className="text-ink-3" />
                  <span className="min-w-0 flex-1 truncate text-ink-2">{t.title}</span>
                  <span className="num text-ink-3">{formatMin(t.minutes)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-ink-3">Nothing planned.</p>
          )}
        </>
      ) : (
        <>
          <div className="num mt-1 text-xl font-semibold text-ink">{formatMin(total)}</div>
          {sorted.length ? (
            <ul className="mt-3 space-y-2.5">
              {sorted.map((s) => {
                const m = mod.get(s.moduleId);
                return (
                  <li key={s.id} className="flex items-start gap-2.5 text-sm">
                    <ModuleDot color={m?.color ?? 'currentColor'} className="mt-[5px] text-ink-3" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-ink">{title(s)}</div>
                      <div className="truncate text-xs text-ink-3">
                        {m?.name ?? 'A module you removed'} · {SOURCE[s.source]}
                      </div>
                    </div>
                    <span className="num text-ink-2">{formatMin(s.minutes)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-ink-3">{date === today ? 'Nothing logged yet today.' : 'No study logged this day.'}</p>
          )}
        </>
      )}
    </div>
  );
}
