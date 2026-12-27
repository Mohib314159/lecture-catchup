/**
 * One quiet line under the header when something is stopping data from updating: offline, signed out,
 * unreachable or a failed sync, each with a way out. Also says so if saved data could not be opened.
 */
import { useAppState } from '../../state/store';
import { useSaveBlocked, useSaveFailed } from '../../state/upgradeSafety';
import { navigate, type Route } from '../../router';
import { HAIRLINE } from '../shell/pane';
import { connectionProblem } from './connection';
import { retrySources } from './retry';
import { finishSignIn, signIn, useSigningIn } from './signin';
import { useOnline } from './useOnline';
import { useSyncStatus } from './useSyncStatus';

const BUTTON = 'shrink-0 rounded-md px-3 py-1.5 font-medium text-ink transition-colors duration-150 hover:bg-raised';

export function ConnectionNotice({ route }: { route: Route }) {
  const online = useOnline();
  const status = useSyncStatus();
  const signingIn = useSigningIn();
  const blocked = useSaveBlocked();
  const full = useSaveFailed() && !blocked;
  const empty = useAppState((s) => s.modules.length === 0);
  // The welcome steps and the Library show their own sign-in and sync state.
  const quiet = route === 'welcome' || route === 'library';
  // With nothing imported yet, the "Finding your modules" panel already covers signing in.
  const problem = quiet || (empty && online) ? null : connectionProblem(online, status);
  if (!blocked && !full && !problem) return null;
  // Part-way through signing in: say where to finish instead of asking again.
  const finishing = problem?.kind === 'signed-out' ? signingIn.filter((k) => problem.sources.includes(k)) : [];

  return (
    <div className={`lc-notice flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm md:px-6 ${HAIRLINE}`} role="status">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
      <span className="min-w-0 flex-1 text-ink-2">
        {blocked ? "This version couldn't open your saved data, so it has been left untouched. Changes made now are not saved."
          : full ? 'Your last changes could not be saved. The browser may be out of space: free some up, or download a backup before closing this page.'
          : finishing.length > 0 ? finishSignIn(finishing)
          : problem!.text}
      </span>
      {blocked || full ? (
        <button type="button" className={BUTTON} onClick={() => navigate('settings')}>
          Open Settings
        </button>
      ) : (
        <>
          {problem!.kind === 'signed-out' && (
            <button type="button" className={BUTTON} onClick={() => signIn(problem!.sources[0] === 'echo' ? 'echo' : 'moodle')}>
              Sign in
            </button>
          )}
          {/* A retry cannot help while the computer itself is offline. */}
          {problem!.kind !== 'offline' && (
            <button type="button" className={BUTTON} onClick={() => retrySources(problem!.sources)}>
              Retry
            </button>
          )}
        </>
      )}
    </div>
  );
}
