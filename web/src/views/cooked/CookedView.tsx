/**
 * "I'm cooked" (#/cooked): how bad it is, the one thing to start on, and the ways to make the plan fit again, each
 * already worked out by the planner. One button uses a way, Undo takes it back.
 */
import { useEffect, useMemo } from 'react';
import { useLook } from '../../components/shell/appearance';
import { useTodayQueue } from '../../components/session/shared';
import { formatDate, formatMin } from '../../lib/format';
import { dialogOpen, isTypingTarget } from '../../lib/keys';
import { RATINGS } from '../../lib/ratings';
import { toast } from '../../lib/toast';
import { navigate } from '../../router';
import { plural } from '../../share/words';
import { session } from '../../state/session';
import { getState, mutate, useAppState, useExtensionData, usePlan, useToday } from '../../state/store';
import { closeToPrevious } from '../../state/viewState';
import { ReportHead } from '../damage/ReportHead';
import type { Hero } from '../today/looks/hero';
import { cookedOf, undoOf, withChange, type Outcome, type Way } from './ways';
import { deadlineWords, lostWords, spareWords, verdict, wayWords } from './words';
import './cooked.css';

const close = () => closeToPrevious(() => navigate('today'));

function use(w: Way, said: string) {
  const back = undoOf(getState(), w.change);
  mutate((s) => withChange(s, w.change));
  toast(said, { label: 'Undo', run: () => mutate((s) => withChange(s, back)) }, 8000);
}

function Numbers({ o, days }: { o: Outcome; days: string }) {
  return (
    <>
      <td>{days}</td>
      <td>
        {o.finish ? formatDate(o.finish, 'short') : 'No date'} <span data-late={!o.fits || undefined}>{spareWords(o)}</span>
      </td>
      <td data-late={o.missed > 0 || undefined}>{deadlineWords(o)}</td>
    </>
  );
}

export default function CookedView() {
  const state = useAppState((s) => s);
  const plan = usePlan();
  const today = useToday();
  const events = useExtensionData()?.moodle?.events;
  const look = useLook();
  const { queue } = useTodayQueue();
  const c = useMemo(() => cookedOf(state, today, plan, events), [state, today, plan, events]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTypingTarget(e.target) || dialogOpen()) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const nothing = plan.totals.remainingMin <= 0;
  const first = queue.items[0];
  const hero: Hero = {
    state: nothing ? 'caught-up' : 'next',
    place: 'How cooked you are',
    title: nothing ? 'Not cooked' : RATINGS[c.level].name,
    detail: nothing ? (state.lectures.length || state.sheets.length ? 'Nothing is left to do.' : 'Nothing has been read or added yet, so there is nothing to work out.') : verdict(c),
    primary: nothing || !first ? undefined : { label: `Start ${first.title.length > 34 ? 'the next one' : first.title}`, icon: 'play', title: 'Opens it and runs the timer', run: () => session.start() },
    links: [
      { label: 'Damage report', run: () => navigate('damage') },
      { label: 'Close', run: close },
    ],
  };
  const { now, after } = c;
  const lands = [after.lectures && plural(after.lectures, 'lecture'), after.sheets && plural(after.sheets, 'sheet')].filter(Boolean).join(' and ');
  const lost = lostWords(c);

  return (
    <div className="dm ck" data-look={look}>
      <ReportHead look={look} hero={hero} label="How cooked you are" date={formatDate(today, 'long')} />
      {!nothing && (
        <div className="dm-in ck-body">
          <table className="ck-ways">
            <thead>
              <tr>
                <th scope="col">{c.ways.length === 1 && c.ways[0].id === 'less' ? 'If you want an easier time' : 'Ways out'}</th>
                <th scope="col">Study day</th>
                <th scope="col">Done</th>
                <th scope="col">Deadlines</th>
                <td />
              </tr>
            </thead>
            <tbody>
              <tr className="ck-now">
                <th scope="row">
                  As it is now
                  {lands && <span>{`${lands} land after ${formatDate(now.target, 'short')}.`}</span>}
                </th>
                <Numbers o={now} days={formatMin(now.dayMin)} />
                <td />
              </tr>
              {c.ways.map((w) => {
                const words = wayWords(w, now, state);
                return (
                  <tr key={w.id}>
                    <th scope="row">
                      {words.name}
                      <span>{words.note}</span>
                    </th>
                    <Numbers o={w} days={w.id === 'until' ? `${formatMin(w.dayMin)} + ${formatMin(w.extra!)}` : formatMin(w.dayMin)} />
                    <td>
                      <button type="button" className="ck-use" aria-label={`Use this: ${words.name}`} onClick={() => use(w, words.done)}>
                        Use this
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {lost && <p className="dm-small ck-lost">{lost}</p>}
          <p className="dm-small">
            Nothing you have done changes, and you can undo it. To try your own numbers, open{' '}
            <a href="#/plan?whatif">What if</a>.
          </p>
        </div>
      )}
    </div>
  );
}
