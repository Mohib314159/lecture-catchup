/** Settings > Calendar: the Warwick timetable read straight from Tabula (state/tabula.ts). Not shown where it cannot be. */
import { useAppState } from '../../../state/store';
import { canReadTabula, classCount, connectTabula, disconnectTabula, signInToTabula, tabulaFeed, useTabula, type TabulaView } from '../../../state/tabula';
import type { CalendarFeed, ISODate } from '@core';
import { formatDate } from '../../../lib/format';
import { Row } from '../parts';

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function problemText(v: TabulaView): string | undefined {
  switch (v.problem) {
    case 'signed-out':
      return v.stillNo
        ? "Tabula still isn't sharing it. If your timetable does show in the Tabula tab, press Export as iCal there and choose the file below instead."
        : 'Tabula wants you signed in. Sign in there, then come back here and it tries again by itself.';
    case 'offline':
      return "You're offline. Try again when you're back online.";
    case 'down':
      return "Tabula isn't answering. Try again in a while.";
    case 'unreadable':
      return "Tabula sent something Catch-up can't read. Press Export as iCal in Tabula and choose the file below instead.";
    case 'empty':
      return 'Tabula has no classes for you between now and the end of the academic year.';
    default:
      return undefined;
  }
}

function nextClass(feed: CalendarFeed, today: ISODate): string {
  const d = new Date();
  const now = d.getHours() * 60 + d.getMinutes();
  const c = feed.classes?.find((x) => x.date > today || (x.date === today && x.start > now));
  return c ? `Next: ${c.date === today ? 'today' : formatDate(c.date, 'short')} at ${hhmm(c.start)}, ${c.code}${c.type === 'class' ? '' : ` ${c.type}`}.` : 'No more classes in it.';
}

export function TabulaRow({ today }: { today: ISODate }) {
  const feed = useAppState(tabulaFeed);
  const v = useTabula();
  if (!canReadTabula()) return null;
  const problem = problemText(v);
  return (
    <div>
      <Row
        label="Your Warwick timetable"
        help={
          feed
            ? `${classCount(feed)}, read from Tabula ${formatDate(feed.importedAt, 'short')}. ${nextClass(feed, today)} It looks for changes once a day.`
            : 'Reads your own lectures, seminars and labs from Tabula, using the sign-in this browser already has. No password is asked for, and only the module, type, time and place are kept.'
        }
      >
        {v.problem === 'signed-out' && (
          <button type="button" className="btn" onClick={signInToTabula}>
            Sign in to Tabula
          </button>
        )}
        <button type="button" className={feed || v.problem === 'signed-out' ? 'btn-ghost' : 'btn'} disabled={v.busy} onClick={() => void connectTabula()}>
          {v.busy ? 'Reading…' : v.problem ? 'Try again' : feed ? 'Read again' : 'Connect Tabula'}
        </button>
        {feed && (
          <button type="button" className="btn-ghost" onClick={() => void disconnectTabula()}>
            Disconnect
          </button>
        )}
      </Row>
      {problem && (
        <p className="mt-2 text-sm text-ink-2" role="status">
          {problem}
        </p>
      )}
    </div>
  );
}
