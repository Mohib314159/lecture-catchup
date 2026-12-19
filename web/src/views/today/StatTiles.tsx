import type { ReactNode } from 'react';
import { CalendarCheck, Hourglass, Timer, Video } from 'lucide-react';
import { formatDate, formatHours, formatMin } from '../../lib/format';
import type { TodayStats } from './stats';

function Tile({ icon, tint, label, value, sub, subTone }: { icon: ReactNode; tint: string; label: string; value: ReactNode; sub?: ReactNode; subTone?: 'warn' }) {
  return (
    <div className="card flex min-w-0 items-start gap-3 p-4">
      <span className="tile-icon shrink-0" style={{ ['--tint' as string]: tint }}>
        {icon}
      </span>
      <div className="min-w-0">
        <div className="label truncate">{label}</div>
        <div className="num mt-1 truncate font-display text-xl font-bold text-ink">{value}</div>
        {sub != null && <div className={`mt-0.5 truncate text-xs ${subTone === 'warn' ? 'text-warn' : 'text-ink-3'}`}>{sub}</div>}
      </div>
    </div>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const ICON = { size: 17, strokeWidth: 1.75 } as const;

export function StatTiles({ s }: { s: TodayStats }) {
  const left = [s.lecturesLeft ? plural(s.lecturesLeft, 'lecture') : '', s.sheetsLeft ? plural(s.sheetsLeft, 'sheet') : '']
    .filter(Boolean)
    .join(', ');

  let finishSub: string;
  let finishTone: 'warn' | undefined;
  if (!s.finishDate) {
    finishSub = `Needs +${formatMin(s.extraMinPerDay)} a day for ${formatDate(s.targetDate, 'short')}`;
    finishTone = 'warn';
  } else if (!s.feasible) {
    finishSub = `Target ${formatDate(s.targetDate, 'short')}: +${formatMin(s.extraMinPerDay)} a day`;
    finishTone = 'warn';
  } else if (s.marginDays && s.marginDays > 0) {
    finishSub = `${plural(s.marginDays, 'day')} before your target`;
  } else {
    finishSub = 'On your target day';
  }

  const lecturesSub =
    s.weekLectures === 0
      ? 'None finished yet'
      : [s.weekWatched ? `${s.weekWatched} watched` : '', s.weekMarked ? `${s.weekMarked} marked done` : ''].filter(Boolean).join(' · ');

  return (
    <section className="grid grid-cols-2 gap-3 2xl:grid-cols-4" aria-label="Overview">
      <Tile icon={<Hourglass {...ICON} />} tint="#8B7CF6" label="Left overall" value={formatHours(s.leftMin)} sub={left || 'Nothing left'} />
      <Tile
        icon={<CalendarCheck {...ICON} />}
        tint={finishTone ? '#F2B24C' : '#3DD68C'}
        label="Finish"
        value={s.finishDate ? formatDate(s.finishDate, 'short') : 'Not in reach'}
        sub={finishSub}
        subTone={finishTone}
      />
      <Tile
        icon={<Timer {...ICON} />}
        tint="#5FC4B4"
        label="Studied this week"
        value={formatMin(s.weekStudyMin)}
        sub={s.weekVideoMin != null ? `${formatMin(s.weekVideoMin)} of video watched` : 'Timer and logged sessions'}
      />
      <Tile icon={<Video {...ICON} />} tint="#E98A9B" label="Lectures this week" value={s.weekLectures} sub={lecturesSub} />
    </section>
  );
}
