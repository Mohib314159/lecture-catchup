import { useSession } from '../../state/session';
import { SessionBar } from './SessionBar';
import { TransitionCard } from './TransitionCard';

/**
 * Mount ONCE in App (inside the providers, outside the routed view). Renders the session bar while a session
 * is active and the transition card when a task finishes. Renders nothing otherwise.
 */
export function SessionHost() {
  const snap = useSession();
  if (!snap.active) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-3 px-3 md:bottom-4 md:items-end md:pr-6">
      <TransitionCard />
      <SessionBar />
    </div>
  );
}
