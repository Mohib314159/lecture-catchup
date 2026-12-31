/** What "I'm cooked" says. Short: it is read by someone who has no time. */
import { diffDays, type AppState } from '@core';
import { formatDate, formatMin } from '../../lib/format';
import { plural } from '../../share/words';
import type { Cooked, Outcome, Way } from './ways';

const speed = (x: number) => `${Number(x.toFixed(2))}×`;
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const day = (d: string) => formatDate(d, 'short');

export interface Words {
  name: string;
  note: string;
  /** The toast once it is used. */
  done: string;
}

export function wayWords(w: Way, now: Outcome, state: AppState): Words {
  const nameOf = (id: string) => state.modules.find((m) => m.id === id)?.name ?? 'That module';
  const mods = (w.modules ?? []).map(nameOf);
  const extra = formatMin(Math.abs(w.extra ?? 0));
  const { weekly } = state.availability;
  const dayOff = weekly.some((m) => m === 0) && weekly.some((m) => m > 0);
  switch (w.id) {
    case 'due':
      return { name: `${list(mods.slice(0, 2))} first`, note: 'Everything else waits behind it. No extra hours.', done: `${list(mods.slice(0, 2))} now ${mods.length > 1 ? 'come' : 'comes'} first` };
    case 'until':
      return { name: `${extra} more a day until ${day(w.until!)}`, note: `Only for ${w.forTitle}. Then back to normal.`, done: `${extra} more a day until ${day(w.until!)}` };
    case 'more':
      return { name: `${extra} more a day`, note: dayOff ? 'Your days off stay off.' : 'Every day, until it is done.', done: `${extra} more a day` };
    case 'faster':
      return { name: `Nothing slower than ${speed(w.speed!)}`, note: `${list(mods)} ${mods.length > 1 ? 'speed' : 'speeds'} up. Harder to follow.`, done: `Nothing plays slower than ${speed(w.speed!)}` };
    case 'both':
      return { name: `${extra} more a day, at ${speed(w.speed!)}`, note: 'Both at once. The hardest one to keep up.', done: `${extra} more a day, nothing slower than ${speed(w.speed!)}` };
    case 'later': {
      const days = diffDays(now.target, w.target);
      return { name: `Move the date to ${day(w.target)}`, note: `${plural(days, 'day')} later. Same hours, same speeds.`, done: `The date is now ${day(w.target)}` };
    }
    case 'less':
      return { name: `${extra} less a day`, note: `Still done by ${day(w.target)}.`, done: `${extra} less a day` };
  }
}

export function spareWords(o: Outcome): string {
  if (o.spare === null) return 'over six months away';
  if (o.spare < 0) return `${plural(-o.spare, 'day')} late`;
  return o.spare === 0 ? 'just in time' : `${plural(o.spare, 'day')} spare`;
}

export const deadlineWords = (o: Outcome) => (!o.deadlines ? 'None set' : o.missed ? `${o.missed} of ${o.deadlines} missed` : o.deadlines === 1 ? 'Made' : `All ${o.deadlines} made`);

/** One line under the rating: how bad it is, in numbers. */
export function verdict(c: Cooked): string {
  const { now } = c;
  const by = day(now.target);
  const good = c.ways.filter((w) => w.fits && !w.missed);
  const out: string[] = [];
  if (!now.fits) out.push(now.spare !== null && now.spare < 0 ? `At this rate you finish ${plural(-now.spare, 'day')} after ${by}.` : `At this rate it does not finish by ${by}.`);
  else out.push(now.spare ? `It all fits by ${by}, with ${plural(now.spare, 'day')} spare.` : `It all fits by ${by}, just.`);
  if (now.missed) out[0] = now.fits ? `It all fits by ${by}, but ${now.missed === 1 ? 'one deadline is' : `${now.missed} deadlines are`} missed on the way.` : `${out[0].slice(0, -1)}, and ${now.missed === 1 ? 'one deadline is' : `${now.missed} deadlines are`} missed.`;
  if (good.length && (!now.fits || now.missed)) out.push(good.length === 1 ? (good[0].id === 'later' ? 'Only a later date fixes it.' : 'One change fixes it.') : `${good.length === 2 ? 'Either' : 'Any'} of these ${good.length} changes fixes it.`);
  return out.join(' ');
}

/** The deadlines nothing on the page can save, said as they are. */
export function lostWords(c: Cooked): string | null {
  const r = c.risks[0];
  if (!r || c.ways.some((w) => w.missed < c.now.missed)) return null;
  const work = r.prereqLectures ? `${plural(r.prereqLectures, 'lecture')}${r.sheetId ? ' and the sheet' : ''}` : 'the work';
  return `${r.title} is due ${day(r.dueDate)}, and changing the plan does not save it. It needs ${work}, about ${formatMin(r.requiredMin)}. If it matters, do that now and let the rest wait.`;
}
