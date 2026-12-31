import { STORE_EDITION } from '@core';
import { useExtensionData } from '../../state/store';
import { useSyncTimes } from '../../state/inbox';
import type { SourceStatus } from '@core';
import { retrySources } from '../../components/status/retry';
import { finishSignIn, signIn, useSigningIn, type Source } from '../../components/status/signin';
import { useSiteAccess } from '../../state/siteAccess';
import { sourceText } from './present';

const DOT: Record<string, string> = { ok: 'bg-good', syncing: 'bg-accent', idle: 'bg-ink-4', 'signed-out': 'bg-warn', offline: 'bg-warn', error: 'bg-bad' };

function Row({ name, source, s, readAt, now, off }: { name: string; source: Source; s?: SourceStatus; readAt?: string; now: number; off: boolean }) {
  const stuck = s?.state === 'offline' || s?.state === 'error';
  return (
    <li className="flex items-start gap-2.5 py-2">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[s?.state ?? 'idle']}`} />
      <div className="min-w-0 flex-1">
        <div className="text-sm text-ink">{name}</div>
        <div className="num text-xs text-ink-3">{off ? 'Not connected' : sourceText(s, readAt, now)}</div>
      </div>
      {s?.state === 'signed-out' && (
        <button type="button" className="btn-ghost shrink-0 text-accent" aria-label={`Sign in for ${name}`} onClick={() => signIn(source)}>
          Sign in
        </button>
      )}
      {stuck && (
        <button type="button" className="btn-ghost shrink-0" aria-label={`Try ${name} again`} onClick={() => retrySources([source])}>
          Try again
        </button>
      )}
    </li>
  );
}

export function SourcesPanel({ now }: { now: number }) {
  const t = useSyncTimes();
  const ext = useExtensionData();
  const signingIn = useSigningIn();
  const site = useSiteAccess();
  const echoAt = Object.values(ext?.echoSections ?? {})
    .map((s) => s.scrapedAt)
    .sort()
    .pop();
  return (
    <aside className="card p-4">
      <div className="label mb-1">Last synced</div>
      <ul className="divide-y divide-line/60">
        <Row name="Moodle" source="moodle" s={t.moodle} readAt={ext?.moodle?.scrapedAt} now={now} off={!site.moodle} />
        <Row name="Echo360" source="echo" s={t.echo} readAt={echoAt} now={now} off={!site.echo} />
        <Row name="Moodle files" source="moodle" s={t.library} now={now} off={!site.moodle} />
      </ul>
      <p className="mt-3 border-t border-line/60 pt-3 text-xs leading-5 text-ink-3">
        {signingIn.length > 0
          ? finishSignIn(signingIn)
          : ext
            ? !site.moodle && !site.echo
              ? 'You can connect a site in Settings, under Your uni.'
              : STORE_EDITION
                ? `${site.moodle ? 'New things from Moodle appear on their own while you are signed in. ' : ''}For new recordings, open the class on Echo360.`
                : 'New things appear on their own while you are signed in to Moodle and Echo360.'
            : 'This page is not connected to the extension, so it only shows what is already in your plan.'}
      </p>
    </aside>
  );
}
