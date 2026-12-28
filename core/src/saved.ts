/**
 * Time saved by playing recordings faster than normal speed. An estimate, and one that errs low: the player measures it
 * as a part plays for the first time (savedByDate), so rewatching, seeking and skipping are never savings, and pauses
 * are never held against it. Records from before that was measured can still say something: the seconds of recording
 * watched minus all the time spent with it, pauses included, is less than was really saved.
 */
import type { EchoWatchRecord, ISODate } from './types';

type Saved = Pick<EchoWatchRecord, 'savedByDate' | 'activeByDate' | 'coveredSec' | 'lastSpeed'>;

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
const within = (d: ISODate, from?: ISODate, to?: ISODate) => (!from || d >= from) && (!to || d <= to);

/** Seconds saved in one recording, on the days from `from` to `to` (both optional and inclusive). */
export function savedSec(rec: Saved | undefined, from?: ISODate, to?: ISODate): number {
  if (!rec) return 0;
  const days = Object.entries(rec.savedByDate ?? {});
  const measured = days.reduce((n, [, v]) => n + num(v), 0);
  const inRange = days.reduce((n, [d, v]) => n + (within(d, from, to) ? num(v) : 0), 0);

  // What was watched before it was measured, spread over the days it was watched on.
  const active = Object.entries(rec.activeByDate ?? {});
  const spent = active.reduce((n, [, v]) => n + num(v), 0);
  const speed = num(rec.lastSpeed);
  const most = speed > 1 ? num(rec.coveredSec) * (1 - 1 / speed) : 0;
  const rest = spent > 0 ? Math.max(0, Math.min(num(rec.coveredSec) - spent, most) - measured) : 0;
  if (rest <= 0) return inRange;
  const share = active.reduce((n, [d, v]) => n + (within(d, from, to) ? num(v) : 0), 0) / spent;
  return inRange + rest * share;
}

/** The same over every recording, in minutes. Null without the extension's records. */
export function savedMinutes(watch: Record<string, EchoWatchRecord> | undefined, from?: ISODate, to?: ISODate): number | null {
  if (!watch) return null;
  return Object.values(watch).reduce((n, r) => n + savedSec(r, from, to), 0) / 60;
}
