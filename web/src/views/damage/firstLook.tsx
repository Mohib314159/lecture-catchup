/**
 * After the first import, one line says the count is in. It is only ever offered to a new install, once: reading the
 * report, dismissing the line or moving on from Today all end it for good.
 */
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { HAIRLINE } from '../../components/shell/pane';
import { useSyncStatus } from '../../components/status/useSyncStatus';
import { useTourOpen } from '../../components/tour/tourState';
import { computeProgress } from '../../lib/progress';
import { navigate, type Route } from '../../router';
import { plural } from '../../share/words';
import { useAppState } from '../../state/store';
import { damageSeen, isDamageDue } from './seen';

export function DamageNotice({ route }: { route: Route }) {
  const [due, setDue] = useState(isDamageDue);
  const [shown, setShown] = useState(false);
  const status = useSyncStatus();
  const touring = useTourOpen();
  const lectures = useAppState((s) => (due && !s.isSample ? computeProgress(s).lecturesLeft : 0));
  // Wait for the reading to finish, so the first number seen is the whole number.
  const busy = [status.moodle, status.echo].some((s) => s?.state === 'syncing');
  const show = due && route === 'today' && lectures > 0 && !busy && !touring;

  useEffect(() => {
    if (show) setShown(true);
    else if (shown && route !== 'today') {
      damageSeen();
      setDue(false);
    }
  }, [show, shown, route]);

  if (!show) return null;
  const done = () => {
    damageSeen();
    setDue(false);
  };
  return (
    <div className={`lc-notice flex items-center gap-3 border-b px-4 py-2 text-sm md:px-6 ${HAIRLINE}`} role="status">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
      <span className="min-w-0 flex-1 text-ink-2">The count is in: {plural(lectures, 'lecture')} behind.</span>
      <button type="button" className="shrink-0 rounded-md px-3 py-1.5 font-medium text-ink transition-colors duration-150 hover:bg-raised" onClick={() => (done(), navigate('damage'))}>
        See the damage
      </button>
      <button type="button" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink" onClick={done} aria-label="Dismiss">
        <X size={15} strokeWidth={1.75} />
      </button>
    </div>
  );
}
