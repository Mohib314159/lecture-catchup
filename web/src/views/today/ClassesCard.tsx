import { useMemo } from 'react';
import type { AppState, ISODate, TimetableClass } from '@core';
import { classesOn, recordingOf } from '@core/ics';
import { ModuleDot } from '../../components/ui';
import { setWorkFromHome } from '../../state/calendars';
import { openTask } from '../../state/workspace';
import { Switch } from '../settings/parts';

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const TYPE: Record<TimetableClass['type'], string> = { lecture: 'Lecture', seminar: 'Seminar', practical: 'Practical', class: 'Class' };

/** Today's timetable from the imported calendar, each lecture with its recording once it is posted. Nothing on days without classes. */
export function ClassesCard({ state, today, className = '' }: { state: AppState; today: ISODate; className?: string }) {
  const classes = useMemo(() => classesOn(state.calendars, today), [state.calendars, today]);
  if (!classes.length) return null;
  const home = state.prefs?.workFromHome === true;
  return (
    <section className={`card px-4 py-3 ${className}`} aria-label="Today's classes">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-sm text-ink">
          Classes <span className="num text-ink-3">· {classes.length} today</span>
        </h2>
        <div className="flex items-center gap-2.5 text-sm text-ink-3">
          Working from home
          <Switch label="Working from home" checked={home} onChange={setWorkFromHome} />
        </div>
      </div>
      <ul className="mt-2 divide-y divide-line">
        {classes.map((c) => {
          const mod = state.modules.find((m) => !m.archived && m.code?.toUpperCase().startsWith(c.code));
          const rec = recordingOf(state, c);
          return (
            <li key={`${c.start}-${c.end}-${c.code}-${c.type}`} className="flex items-center gap-4 py-2.5 text-sm">
              <span className="num w-[92px] shrink-0 text-ink-3">
                {hhmm(c.start)}–{hhmm(c.end)}
              </span>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                {mod && <ModuleDot color={mod.color} />}
                <span className="truncate text-ink">{mod?.name ?? c.code}</span>
                <span className="truncate text-ink-3">
                  {TYPE[c.type]}
                  {c.place && !(home && c.type === 'lecture') ? ` · ${c.place}` : ''}
                </span>
              </span>
              {c.type === 'lecture' &&
                (rec?.url ? (
                  <button type="button" className="btn-ghost h-8 shrink-0 text-sm" onClick={() => openTask({ kind: 'lecture', refId: rec.id })}>
                    {rec.done ? 'Watched' : 'Watch recording'}
                  </button>
                ) : (
                  home && <span className="shrink-0 text-xs text-ink-3">Recording not posted yet</span>
                ))}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
