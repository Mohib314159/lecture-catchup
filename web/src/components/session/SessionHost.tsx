import { useRoute } from '../../router';
import { useSession } from '../../state/session';
import { SessionBar } from './SessionBar';
import { TransitionCard } from './TransitionCard';
import { useBarRoom, useSessionBarSpace } from './shared';
import './session.css';

/**
 * Mount ONCE in App (inside the providers, outside the routed view). Renders the session bar while a session
 * is active and the transition card when a task finishes. Renders nothing otherwise.
 * Screens get extra room at the bottom so nothing ends up hidden under the bar (the sheet workspace,
 * which fills the window, shrinks itself instead). It stops short of the open ChatGPT panel, and on
 * screens where the panel takes the whole width it waits until the panel is closed.
 */
export function SessionHost() {
  const snap = useSession();
  const route = useRoute();
  const space = useSessionBarSpace();
  const room = useBarRoom();
  if (!snap.active || room.hidden) return null;
  return (
    <div
      className="pointer-events-none fixed left-0 bottom-20 z-50 flex flex-col items-center gap-3 px-3 md:bottom-4 md:items-end md:pr-6"
      style={{ right: room.right }}
    >
      {space > 0 && route !== 'sheet' && (
        // 64px: the tab bar on phones.
        <style>{`.lc-main{padding-bottom:${space}px}@media (max-width:767px){.lc-main{padding-bottom:${space + 76}px}}`}</style>
      )}
      <TransitionCard />
      <SessionBar compact={room.compact} />
    </div>
  );
}
