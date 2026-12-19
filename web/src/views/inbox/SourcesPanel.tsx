import { useExtensionData } from '../../state/store';
import { useSyncTimes } from '../../state/inbox';
import type { SourceStatus } from '@core';
import { syncedText } from './present';

const DOT: Record<string, string> = { ok: 'bg-good', syncing: 'bg-accent', idle: 'bg-ink-4', 'signed-out': 'bg-warn', offline: 'bg-warn', error: 'bg-bad' };

function Row({ name, s, now }: { name: string; s?: SourceStatus; now: number }) {
  const bad = s && (s.state === 'signed-out' || s.state === 'offline' || s.state === 'error');
  return (
    <li className="flex items-start gap-2.5 py-2">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[s?.state ?? 'idle']}`} />
      <div className="min-w-0">
        <div className="text-sm text-ink">{name}</div>
        <div className="num text-xs text-ink-3">{s?.state === 'syncing' ? 'Syncing now' : syncedText(s?.at, now)}</div>
        {bad && s?.message && <div className="mt-0.5 text-xs text-warn">{s.message}</div>}
      </div>
    </li>
  );
}

export function SourcesPanel({ now }: { now: number }) {
  const t = useSyncTimes();
  const ext = useExtensionData();
  return (
    <aside className="card p-4">
      <div className="label mb-1">Last synced</div>
      <ul className="divide-y divide-line/60">
        <Row name="Moodle" s={t.moodle} now={now} />
        <Row name="Echo360" s={t.echo} now={now} />
        <Row name="Moodle library" s={t.library} now={now} />
      </ul>
      <p className="mt-3 border-t border-line/60 pt-3 text-xs leading-5 text-ink-3">
        {ext
          ? 'Items arrive when the extension syncs Moodle and Echo360 in your signed-in browser. Nothing is invented: a deadline with no published date says so.'
          : 'This page is not connected to the extension, so it only shows what the planner already knows.'}
      </p>
    </aside>
  );
}
