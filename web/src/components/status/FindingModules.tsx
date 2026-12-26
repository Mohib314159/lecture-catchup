/**
 * Calm onboarding panel shown by Today, Backlog and Plan while there are no modules yet.
 * Modules, recordings and sheets are discovered in the background from Moodle and Echo360, so this
 * only reports progress. "Sign in to Moodle" appears only when the sync status says signed-out.
 */
import { withBackup } from '../../state/backup';
import { LoaderCircle } from 'lucide-react';
import { actions, isExtension, useExtensionData } from '../../state/store';
import { useLibraryStatus } from '../../state/library';
import { signIn } from './SyncStatusPill';
import { useSyncStatus } from './useSyncStatus';
import { navigate } from '../../router';

function Count({ n, label }: { n: number; label: string }) {
  return (
    <div className="lc-find-count min-w-0 flex-1 px-4 py-3 text-left">
      <div className="num text-2xl font-semibold leading-none text-ink">{n}</div>
      <div className="mt-1.5 text-xs text-ink-3">{label}</div>
    </div>
  );
}

export function FindingModules() {
  const status = useSyncStatus();
  const ext = useExtensionData();
  const lib = useLibraryStatus();
  const courses = ext?.moodle?.courses ?? [];
  const moodleCourses = courses.filter((c) => !c.unfetched).length;
  const otherYears = courses.filter((c) => c.unfetched === 'other-year').length;
  const echoCourses = ext ? Object.keys(ext.echoSections ?? {}).length : 0;
  const pdfs = lib.usage.count;
  const signedOut = status.moodle?.state === 'signed-out';
  const busy = !signedOut && (!isExtension || status.moodle?.state === 'syncing' || status.echo?.state === 'syncing' || lib.syncing || status.moodle === undefined);
  const note = status.moodle?.message && !signedOut ? status.moodle.message : undefined;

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
          <div className="lc-find-now mt-4 flex min-h-[28px] items-center justify-center gap-2 text-sm text-ink-3">
            {signedOut ? (
              <>
                <span>Moodle needs you to sign in.</span>
                <button type="button" className="btn-primary" onClick={() => signIn('moodle')}>
                  Sign in to Moodle
                </button>
              </>
            ) : busy ? (
              <>
                <LoaderCircle size={14} strokeWidth={1.75} className="animate-spin text-accent" aria-hidden />
                <span>{note ?? 'Looking…'}</span>
              </>
            ) : (
              <span>{note ?? 'Waiting for the next sync.'}</span>
            )}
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
