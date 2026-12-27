import type { ReactNode } from 'react';
import { formatDate, formatHours, formatMin } from '../../lib/format';
import type { TodayStats } from './stats';

function Fig({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'warn' }) {
  return (
    <div className="min-w-0">
      <dt className="label">{label}</dt>
      <dd className="num mt-1 truncate text-lg font-semibold text-ink">{value}</dd>
      {sub != null && <dd className={`mt-0.5 truncate text-sm ${tone === 'warn' ? 'text-warn' : 'text-ink-3'}`}>{sub}</dd>}
    </div>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Overall figures (formerly four stat tiles on Today), shown under More. No icons, no boxes. */
export function Overview({ s, loggedTodayMin }: { s: TodayStats; loggedTodayMin: number }) {
  const left = [s.lecturesLeft ? plural(s.lecturesLeft, 'lecture') : '', s.sheetsLeft ? plural(s.sheetsLeft, 'sheet') : '']
    .filter(Boolean)
    .join(', ');

  let finishSub: string;
  let finishTone: 'warn' | undefined;
  if (!s.finishDate && s.leftMin <= 0) finishSub = 'Nothing left';
  else if (!s.finishDate) {
    finishSub = s.extraMinPerDay > 0 ? `Needs +${formatMin(s.extraMinPerDay)} a day for ${formatDate(s.targetDate, 'short')}` : 'Needs more time';
    finishTone = 'warn';
  } else if (!s.feasible) {
    const over = s.marginDays && s.marginDays < 0 ? `${plural(-s.marginDays, 'day')} after your target` : `Target ${formatDate(s.targetDate, 'short')}`;
    finishSub = s.extraMinPerDay > 0 ? `Target ${formatDate(s.targetDate, 'short')}: +${formatMin(s.extraMinPerDay)} a day` : over;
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
    <dl className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3" aria-label="Overview">
      <Fig label="Left overall" value={formatHours(s.leftMin)} sub={left || 'Nothing left'} />
      <Fig label="Finish" value={s.finishDate ? formatDate(s.finishDate, 'short') : s.leftMin > 0 ? 'Not in reach' : 'Done'} sub={finishSub} tone={finishTone} />
      <Fig label="Logged today" value={formatMin(loggedTodayMin)} sub="Timer and logged sessions" />
      <Fig
        label="Studied this week"
        value={formatMin(s.weekStudyMin)}
        sub={s.weekVideoMin != null ? `${formatMin(s.weekVideoMin)} of video watched` : 'Timer and logged sessions'}
      />
      <Fig label="Lectures this week" value={s.weekLectures} sub={lecturesSub} />
    </dl>
  );
}
