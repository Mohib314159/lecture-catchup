/**
 * Compact Moodle / Echo360 status for the sidebar: a dot per source, short state text, and a
 * "Sign in" action that opens the site in the managed helper tab (never a new tab per click).
 * Renders nothing on the website or before any status has been recorded.
 */
import { type SourceStatus, type SyncState } from '@core';
import { isExtension } from '../../state/store';
import { signInMoodle } from '../../state/library';
import { retrySources } from './retry';
import { openExternal } from '../../state/workspace';
import { useSyncStatus } from './useSyncStatus';

type Source = 'moodle' | 'echo';

const LABEL: Record<Source, string> = { moodle: 'Moodle', echo: 'Echo360' };
const SIGN_IN_URL: Record<Source, string> = {
  moodle: 'https://moodle.warwick.ac.uk/my/',
  echo: 'https://echo360.org.uk/',
};

const DOT: Record<SyncState, string> = {
  ok: 'bg-good',
  syncing: 'bg-accent animate-pulse',
  'signed-out': 'bg-warn',
  offline: 'bg-ink-4',
  error: 'bg-warn',
  idle: 'bg-ink-3',
};

export function stateText(s: SourceStatus): string {
  switch (s.state) {
    case 'syncing':
      return s.progress && s.progress.total > 0 ? `Syncing ${s.progress.done}/${s.progress.total}` : 'Syncing';
    case 'signed-out':
      return 'Sign-in needed';
    case 'offline':
      return 'Offline';
    case 'error':
      return 'Retrying soon';
    case 'ok':
      return 'Up to date';
    default:
      return 'Ready';
  }
}

/** Hover text: plain wording for failures (the raw detail stays in Diagnostics). */
const hover = (s: SourceStatus) => (s.state === 'error' || s.state === 'offline' || !s.message ? stateText(s) : s.message);

/** Moodle: show the managed Moodle tab and sync once it reaches a signed-in page (credentials are never read). */
export function signIn(source: Source) {
  if (source === 'moodle') {
    void signInMoodle().then((state) => {
      if (state === 'unavailable') openExternal(SIGN_IN_URL.moodle, 'moodle');
    });
    return;
  }
  openExternal(SIGN_IN_URL[source], source);
}

export function SyncStatusPill({ compact = false }: { compact?: boolean }) {
  const status = useSyncStatus();
  if (!isExtension) return null;
  const rows = (['moodle', 'echo'] as Source[]).filter((k) => status[k]).map((k) => ({ key: k, s: status[k]! }));
  if (!rows.length) return null;

  if (compact) {
    const needs = rows.find((r) => r.s.state === 'signed-out');
    const worst = needs ?? rows.find((r) => r.s.state === 'error') ?? rows.find((r) => r.s.state === 'syncing') ?? rows[0];
    const title = rows.map((r) => `${LABEL[r.key]}: ${hover(r.s)}`).join('\n') + (needs ? '\nClick to sign in.' : '');
    return (
      <button
        type="button"
        onClick={() => needs && signIn(needs.key)}
        className="flex h-8 w-9 items-center justify-center rounded transition-colors duration-150 hover:bg-raised"
        title={title}
        aria-label={title}
      >
        <span className={`h-2 w-2 rounded-full ${DOT[worst.s.state] ?? DOT.idle}`} />
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-0.5" role="status" aria-label="Moodle and Echo360 status">
      {rows.map(({ key, s }) => (
        <div key={key} className="flex h-7 items-center gap-2 px-1.5 text-xs" title={hover(s)}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[s.state] ?? DOT.idle}`} />
          <span className="text-ink-2">{LABEL[key]}</span>
          <span className="num min-w-0 flex-1 truncate text-ink-3">{stateText(s)}</span>
          {s.state === 'signed-out' && (
            <button type="button" onClick={() => signIn(key)} className="shrink-0 rounded px-1.5 font-semibold text-accent hover:bg-raised">
              Sign in
            </button>
          )}
          {(s.state === 'error' || s.state === 'offline') && (
            <button type="button" onClick={() => retrySources([key])} className="shrink-0 rounded px-1.5 font-semibold text-ink-2 hover:bg-raised hover:text-ink">
              Retry
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export default SyncStatusPill;
