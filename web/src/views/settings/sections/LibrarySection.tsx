/** Settings, Library: background Moodle sync, automatic PDF downloads (opt-out per module), storage, diagnostics. */
import { useEffect, useMemo, useState } from 'react';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import { prefsOf } from '@core';
import { describeSource } from '@core/syncstate';
import { autoCacheModuleIds } from '@core/library';
import { ModuleDot, Segmented } from '../../../components/ui';
import { toast } from '../../../lib/toast';
import {
  clearCached,
  downloadLibraryDiagnostics,
  getLibrary,
  setAutoCacheForModule,
  setLibraryPrefs,
  syncLibraryNow,
  useLibraryStatus,
} from '../../../state/library';
import { signIn } from '../../../components/status/signin';
import { useSiteAccess } from '../../../state/siteAccess';
import { useAppState } from '../../../state/store';
import { setSheetOpenMode, useSheetOpenMode } from '../../../state/libraryOpen';
import { ConfirmModal } from '../../library/dialogs';
import { formatBytes, ownPdfsGone, relativeTime } from '../../library/present';
import { Row, Section, Switch } from '../parts';

const TONE: Record<string, string> = { ok: 'text-good', syncing: 'text-accent', idle: 'text-ink-3', 'signed-out': 'text-warn', offline: 'text-warn', error: 'text-bad' };

export default function LibrarySection() {
  const rawPrefs = useAppState((s) => s.prefs);
  const modules = useAppState((s) => s.modules);
  const lib = useMemo(() => prefsOf({ prefs: rawPrefs }).library, [rawPrefs]);
  const status = useLibraryStatus();
  const site = useSiteAccess();
  const openMode = useSheetOpenMode();
  const [cap, setCap] = useState(String(lib.maxCacheMB));
  const [confirm, setConfirm] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => setCap(String(lib.maxCacheMB)), [lib.maxCacheMB]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const active = modules.filter((m) => !m.archived);
  const auto = autoCacheModuleIds(lib, modules);
  const allOn = lib.autoCacheAll !== false;
  const moodle = describeSource('moodle', status.moodle);
  const files = describeSource('library', status.library);
  const syncing = status.syncing || status.moodle.state === 'syncing';

  const commitCap = () => {
    const n = Math.round(Number(cap));
    if (!Number.isFinite(n) || n < 50) {
      setCap(String(lib.maxCacheMB));
      toast('The limit must be at least 50 MB.');
      return;
    }
    if (n !== lib.maxCacheMB) setLibraryPrefs({ maxCacheMB: Math.min(n, 50_000) });
  };

  return (
    <Section title="Library" hint="Moodle files, read in the background and saved so they open offline.">
      {status.available && !site.moodle ? (
        <Row label="Moodle sync" help="Moodle is not connected. Without it, the Library holds the PDFs you import yourself.">
          <button type="button" className="btn" onClick={() => signIn('moodle')}>
            Connect Moodle (Warwick)
          </button>
        </Row>
      ) : status.available ? (
        <Row
          label="Moodle sync"
          help={`${moodle.message}${status.lastSyncedAt ? ` Last synced ${relativeTime(status.lastSyncedAt, now)}.` : ''} Runs every 6 hours while the dashboard is open, without opening tabs.`}
        >
          <span className={`text-xs ${TONE[moodle.state] ?? 'text-ink-3'}`}>{syncing ? 'Syncing' : moodle.state === 'ok' ? 'Up to date' : moodle.state === 'signed-out' ? 'Needs sign-in' : moodle.state === 'idle' ? 'Not synced' : moodle.state === 'offline' ? 'Offline' : 'Error'}</span>
          <button type="button" className="btn" disabled={syncing} onClick={() => void syncLibraryNow()}>
            {syncing ? <LoaderCircle size={14} strokeWidth={1.75} className="animate-spin" /> : <RefreshCw size={14} strokeWidth={1.75} />} Sync now
          </button>
        </Row>
      ) : (
        <Row label="Moodle sync" help="Background sync and automatic downloads need the Catch-up extension. On this website you can still import PDFs in the Library." >
          <span className="text-xs text-ink-3">Extension only</span>
        </Row>
      )}

      <Row label="Library: open problem sheets in" help="Clicking a linked problem sheet starts its lap timer and question tools, or just shows the PDF. On this device only.">
        <Segmented
          size="sm"
          options={[
            { value: 'workspace', label: 'Timer workspace' },
            { value: 'viewer', label: 'PDF viewer' },
          ]}
          value={openMode}
          onChange={(v) => setSheetOpenMode(v as 'workspace' | 'viewer')}
        />
      </Row>

      <Row
        label="Save every PDF automatically"
        help="After each sync, downloads the PDFs on each linked course page and in its folders. Assignment hand-in pages are never opened. Turn off a module below to skip it."
      >
        <Switch label="Save every PDF automatically" checked={allOn} onChange={(v) => setLibraryPrefs({ autoCacheAll: v })} />
      </Row>

      {active.length > 0 && site.moodle && (
        <div>
          <div className="mb-2 text-xs text-ink-3">{allOn ? 'Modules saved automatically (click to opt out)' : 'Only these modules are saved automatically (click to add)'}</div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Modules saved automatically">
            {active.map((m) => {
              const on = auto.has(m.id);
              const linked = !!m.moodleCourseId;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={on}
                  className={`chip gap-1.5 ${on ? '' : 'opacity-60 line-through decoration-ink-4'}`}
                  onClick={() => setAutoCacheForModule(m.id, !on)}
                  title={linked ? undefined : 'Not linked to a Moodle course yet (link it in Modules)'}
                >
                  <ModuleDot color={m.color} size={7} />
                  {m.code ?? m.name}
                  {!linked && <span className="font-normal text-ink-4">no course</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <Row label="Hide solutions" help="Solutions are still saved, but stay hidden in the Library and Search until you choose to show them.">
        <Switch label="Hide solutions" checked={lib.hideSolutions} onChange={(v) => setLibraryPrefs({ hideSolutions: v })} />
      </Row>

      <Row
        label="Solutions on a problem sheet"
        help="When they can be opened beside the sheet without asking first. After a question means once you have pressed Solved or Attempted. They never open on their own, and a file that is only a guess always asks."
      >
        <Segmented
          options={[
            { value: 'ask', label: 'Ask first' },
            { value: 'finished', label: 'After a question' },
            { value: 'always', label: 'Always' },
          ]}
          value={lib.solutionReveal ?? 'ask'}
          onChange={(v) => setLibraryPrefs({ solutionReveal: v as 'ask' | 'finished' | 'always' })}
        />
      </Row>

      <Row label="Offline storage limit" help={`${formatBytes(status.usage.bytes)} used by ${status.usage.count} file${status.usage.count === 1 ? '' : 's'}. Automatic downloads stop when the limit is reached.`}>
        <input
          className="input w-24 text-right num"
          inputMode="numeric"
          aria-label="Offline storage limit in MB"
          value={cap}
          onChange={(e) => setCap(e.target.value.replace(/[^\d]/g, ''))}
          onBlur={commitCap}
          onKeyDown={(e) => e.key === 'Enter' && commitCap()}
        />
        <span className="text-sm text-ink-3">MB</span>
      </Row>

      <Row label="Clear offline copies" help={status.library.state !== 'idle' ? files.message : 'Removes saved files from this computer. Moodle items stay listed.'}>
        <button type="button" className="btn" disabled={status.usage.count === 0} onClick={() => setConfirm(true)}>
          Clear all
        </button>
      </Row>

      <Row label="Library diagnostics" help="A redacted report of the last sync (counts and page structure only: no titles, links, cookies or session keys). Useful if Moodle files are missing.">
        <button type="button" className="btn" onClick={() => void downloadLibraryDiagnostics()}>
          Download
        </button>
      </Row>

      {confirm && (
        <ConfirmModal
          title="Clear all offline copies?"
          body={`${status.usage.count} file${status.usage.count === 1 ? '' : 's'} (${formatBytes(status.usage.bytes)}) will be removed from this computer. Files on Moodle can be downloaded again.${ownPdfsGone(getLibrary({ includeHidden: true }).filter((r) => r.cached && r.id.startsWith('local:')).length)}${allOn ? ' Automatic downloads save Moodle PDFs again after the next sync.' : ''}`}
          confirm="Clear"
          onConfirm={() => void clearCached().then((n) => toast(`Cleared ${n} offline cop${n === 1 ? 'y' : 'ies'}.`))}
          onClose={() => setConfirm(false)}
        />
      )}
    </Section>
  );
}
