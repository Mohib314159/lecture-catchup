/** Store copy: the two sites it can use, for anyone who skipped them at the start. Neither is needed. */
import { useExtensionData } from '../../../state/store';
import { useSiteAccess } from '../../../state/siteAccess';
import { BEFORE_ASKING, ECHO_NEXT } from '../../../components/status/StoreStart';
import { finishSignIn, signIn, useSigningIn } from '../../../components/status/signin';
import { retrySources } from '../../../components/status/retry';
import { stateText } from '../../../components/status/SyncStatusPill';
import { useSyncStatus } from '../../../components/status/useSyncStatus';
import { Row, Section } from '../parts';

export default function SitesSection() {
  const site = useSiteAccess();
  const status = useSyncStatus();
  const signingIn = useSigningIn();
  const ext = useExtensionData();
  const classes = Object.keys(ext?.echoSections ?? {}).length;
  const moodleOut = site.moodle && status.moodle?.state === 'signed-out';
  return (
    <Section title="Your uni" hint="Connect a site and it fills in your lectures, sheets and deadlines. Or leave both out and type them in under Modules.">
      <Row label="Echo360" help={site.echo ? `${classes ? `${classes} ${classes === 1 ? 'class' : 'classes'} added.` : 'No classes added yet.'} ${ECHO_NEXT}` : 'Lecture recordings, at any uni that has it.'}>
        <button type="button" className="btn" onClick={() => signIn('echo')}>
          {site.echo ? 'Open Echo360' : 'Connect Echo360'}
        </button>
      </Row>
      <Row
        label="Moodle"
        help={
          !site.moodle
            ? 'Sheets, deadlines and PDFs, at Warwick only.'
            : signingIn.includes('moodle')
              ? finishSignIn(['moodle'])
              : `${status.moodle ? stateText(status.moodle) : 'Connected'}. Read by itself while Catch-up is open.`
        }
      >
        {site.moodle && !moodleOut ? (
          <button type="button" className="btn" disabled={status.moodle?.state === 'syncing'} onClick={() => retrySources(['moodle'])}>
            Sync Moodle now
          </button>
        ) : (
          <button type="button" className="btn" onClick={() => signIn('moodle')}>
            {moodleOut ? 'Sign in to Moodle' : 'Connect Moodle'}
          </button>
        )}
      </Row>
      {!(site.echo && site.moodle) && <p className="max-w-xl text-sm text-ink-3">{BEFORE_ASKING}</p>}
    </Section>
  );
}
