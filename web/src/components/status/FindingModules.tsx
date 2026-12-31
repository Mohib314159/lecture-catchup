/**
 * Calm onboarding panel shown by Today, Backlog and Plan while there are no modules yet.
 * Modules, recordings and sheets are discovered in the background from Moodle and Echo360, so this
 * reports progress, and says what to press when something is in the way.
 */
import { withBackup } from '../../state/backup';
import { LoaderCircle } from 'lucide-react';
import { actions, isExtension, useExtensionData } from '../../state/store';
import { useLibraryStatus } from '../../state/library';
import { findingState, type Finding } from './connection';
import { retrySources } from './retry';
import { finishSignIn, LABEL, signIn, useSigningIn, type Source } from './signin';
import { useOnline } from './useOnline';
import { useSyncStatus } from './useSyncStatus';
import { navigate } from '../../router';
import { STORE_EDITION } from '@core';
import { AddByHand, StoreStart } from './StoreStart';

function Count({ n, label }: { n: number; label: string }) {
  return (
    <div className="lc-find-count min-w-0 flex-1 px-4 py-3 text-left">
      <div className="num text-2xl font-semibold leading-none text-ink">{n}</div>
      <div className="mt-1.5 text-xs text-ink-3">{label}</div>
    </div>
  );
}

/** The line under the counts: what is happening, or what to press. */
function Now({ now, signingIn }: { now: Finding; signingIn: Source[] }) {
  // A site that still needs its button pressed comes before one that is half-way through.
  if (signingIn.length > 0 && !(now.kind === 'signed-out' && !signingIn.includes(now.source))) {
    return (
      <>
        <span className="max-w-xl">{finishSignIn(signingIn)}</span>
        <button type="button" className="btn shrink-0" onClick={() => retrySources(signingIn)}>
          Check again
        </button>
      </>
    );
  }
  return (
    <>
      {now.kind === 'busy' && <LoaderCircle size={14} strokeWidth={1.75} className="shrink-0 animate-spin text-accent" aria-hidden />}
      <span>{now.text}</span>
      {now.kind === 'signed-out' && (
        <button type="button" className="btn-primary shrink-0" onClick={() => signIn(now.source)}>
          Sign in to {LABEL[now.source]}
        </button>
      )}
      {now.kind === 'stopped' && (
        <button type="button" className="btn shrink-0" onClick={() => retrySources(['moodle', 'echo'])}>
          Try again
        </button>
      )}
      {now.kind === 'choose' && (
        <button type="button" className="btn shrink-0" onClick={() => navigate('settings')}>
          Choose in Settings
        </button>
      )}
    </>
  );
}

export const FindingModules = (): JSX.Element => (STORE_EDITION && isExtension ? <StoreStart /> : <Discovering />);

function Discovering() {
  const online = useOnline();
  const status = useSyncStatus();
  const signingIn = useSigningIn();
  const ext = useExtensionData();
  const lib = useLibraryStatus();
  const courses = ext?.moodle?.courses ?? [];
  const moodleCourses = courses.filter((c) => !c.unfetched).length;
  const otherYears = courses.filter((c) => c.unfetched === 'other-year').length;
  const echoCourses = ext ? Object.keys(ext.echoSections ?? {}).length : 0;
  const pdfs = lib.usage.count;

  return (
    <div className="lc-find card mx-auto max-w-xl px-6 py-10 text-center">
      <h2 className="text-base font-medium text-ink">Finding your modules</h2>
      <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-3">
        {isExtension
          ? 'Catch-up reads your Moodle courses and Echo360 recordings in the background. Nothing to type in.'
          : 'Catch-up reads your Moodle courses and Echo360 recordings through the browser extension. Install it and your modules appear here on their own.'}
      </p>

      {isExtension && (
        <>
          <div className="lc-find-counts mt-6 flex divide-x divide-line rounded-lg border border-line bg-raised/40" role="status" aria-label="Discovery progress">
            <Count n={moodleCourses} label="Moodle courses this year" />
            <Count n={echoCourses} label="Echo360 courses checked" />
            <Count n={pdfs} label="PDFs downloaded" />
          </div>
          <div className="lc-find-now mt-4 flex min-h-[40px] flex-wrap items-center justify-center gap-2 text-sm text-ink-3">
            <Now now={findingState(online, status, lib.syncing, courses.length)} signingIn={signingIn} />
          </div>
          {otherYears > 0 && (
            <p className="mt-3 text-xs text-ink-3">
              {otherYears} {otherYears === 1 ? 'course' : 'courses'} from other academic years left out.{' '}
              <button type="button" className="text-ink-2 underline-offset-2 hover:text-ink hover:underline" onClick={() => navigate('settings')}>
                Choose in Settings
              </button>
            </p>
          )}
        </>
      )}

      <p className="lc-find-ways mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-sm text-ink-3">
        Not at Warwick, or a module missing? Type it in.
        <AddByHand className="btn shrink-0" />
      </p>

      <button
        type="button"
        className="mt-6 text-xs text-ink-3 underline-offset-2 transition-colors duration-150 hover:text-ink-2 hover:underline"
        onClick={() => void withBackup('before-reset', () => actions.resetToSample())}
      >
        Try with sample data
      </button>
    </div>
  );
}
