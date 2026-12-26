/** Settings > Data: export, import with preview, automatic backups, prior-progress import, danger zone. OWNER: data agent. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { migrateState, MigrationError, today, type AppState } from '@core';
import {
  COLLECTION_LABEL,
  applyProgressImport,
  diffStates,
  makeBackupEntry,
  mergeStates,
  parseImport,
  parseProgressFile,
  previewProgressImport,
  reasonLabel,
  type BackupEntry,
  type ParsedImport,
  type ProgressPreview,
  type StateDiff,
} from '@core/backup';
import { actions, getState, mutate } from '../../../state/store';
import { listSnapshots, type Snapshot } from '../../../state/upgradeSafety';
import {
  backupNow,
  deleteBackup,
  downloadAllCsvZip,
  downloadBackupFile,
  downloadCsv,
  missingLocalPdfs,
  saveBlob,
  useBackups,
  withBackup,
} from '../../../state/backup';
import { useLibrary } from '../../../state/library';
import { Modal, Segmented } from '../../../components/ui';
import { toast } from '../../../lib/toast';
import { deleteAllTranscripts } from '../../../state/transcripts';
import { Section, Row } from '../parts';

const CSV_TABLES: [string, string][] = [
  ['lectures', 'Lectures'],
  ['sheets', 'Sheets'],
  ['sessions', 'Sessions'],
  ['questions', 'Questions'],
  ['bookmarks-notes', 'Bookmarks and notes'],
];

const fmtBytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const fmtWhen = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const errText = (e: unknown) =>
  e instanceof MigrationError ? e.message : e instanceof SyntaxError ? 'That file is not valid JSON.' : (e as Error)?.message || 'Something went wrong reading that file.';

function DiffTable({ diff, mode }: { diff: StateDiff; mode: 'merge' | 'replace' }) {
  const rows = diff.collections.filter((c) => c.added || c.changed || c.removed || c.same);
  return (
    <div className="rounded-md border border-line overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left label bg-raised">
            <th className="px-3 py-1.5 font-semibold">Collection</th>
            <th className="px-2 py-1.5 text-right font-semibold">New</th>
            <th className="px-2 py-1.5 text-right font-semibold">Changed</th>
            <th className="px-2 py-1.5 text-right font-semibold">{mode === 'merge' ? 'Only here (kept)' : 'Only here (removed)'}</th>
            <th className="px-3 py-1.5 text-right font-semibold">Same</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.collection} className="border-t border-line">
              <td className="px-3 py-1.5 text-ink">{COLLECTION_LABEL[c.collection]}</td>
              <td className={`px-2 py-1.5 text-right num ${c.added ? 'text-good' : 'text-ink-3'}`}>{c.added}</td>
              <td className={`px-2 py-1.5 text-right num ${c.changed ? 'text-warn' : 'text-ink-3'}`}>{c.changed}</td>
              <td className={`px-2 py-1.5 text-right num ${c.removed ? (mode === 'replace' ? 'text-bad' : 'text-ink-2') : 'text-ink-3'}`}>{c.removed}</td>
              <td className="px-3 py-1.5 text-right num text-ink-3">{c.same}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {diff.settingsDiffer && <p className="px-3 py-1.5 border-t border-line text-xs text-ink-3">{mode === 'merge' ? 'Your plan settings, availability and preferences are kept.' : 'Plan settings, availability and preferences come from the file.'}</p>}
    </div>
  );
}

/**
 * Runs something that replaces or removes data, once a backup of it is stored. With no room for that backup
 * nothing happens the first time; asking again goes on without one.
 */
function useWithBackup() {
  const [noRoom, setNoRoom] = useState(false);
  const run = async (reason: string, fn: () => void): Promise<boolean> => {
    if (!noRoom) return withBackup(reason, fn, () => setNoRoom(true));
    fn();
    return true;
  };
  const warning = noRoom ? (
    <p className="text-sm text-warn mt-3">There is no room to save a backup of your data as it is now, so nothing has changed. Export a backup file first, or go on without one.</p>
  ) : null;
  return { run, warning, label: (usual: string) => (noRoom ? 'Go on without a backup' : usual), reset: () => setNoRoom(false) };
}

/* ---------------- import backup ---------------- */

function MissingPdfs({ titles }: { titles: string[] }) {
  if (!titles.length) return null;
  return (
    <div className="mt-4">
      <p className="text-sm text-ink max-w-xl">These PDFs are not in this browser. Add the same files again in Library and they link back.</p>
      <ul className="mt-2 max-h-40 overflow-y-auto rounded-md border border-line divide-y divide-line" aria-label="PDFs to add again">
        {titles.map((t, i) => (
          <li key={i} className="px-3 py-1.5 text-sm text-ink-2 truncate">{t}</li>
        ))}
      </ul>
    </div>
  );
}

function ImportModal({ parsed, name, onClose }: { parsed: ParsedImport; name: string; onClose: () => void }) {
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const library = useLibrary({ includeHidden: true });
  const missing = missingLocalPdfs(parsed.library, parsed.state, new Set(library.map((r) => r.id)));
  const safely = useWithBackup();
  const local = getState();
  const diff = diffStates(local, parsed.state);

  const run = async () => {
    try {
      const ok = await safely.run('before-import', () => {
        if (mode === 'merge') mutate(() => mergeStates(getState(), parsed.state));
        else actions.importJSON(JSON.stringify(parsed.state));
      });
      if (!ok) return;
      toast(`${mode === 'merge' ? 'Merged' : 'Replaced'}.${safely.warning ? '' : ' A backup of your previous data was saved.'}`);
      if (missing.length) setDone(true);
      else onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  if (done) {
    return (
      <Modal open onClose={onClose} title="Backup imported" width={560}>
        <MissingPdfs titles={missing} />
        <div className="flex justify-end mt-5">
          <button className="btn-primary" onClick={onClose}>Done</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title="Import preview" width={640}>
      <p className="text-sm text-ink-2 mb-3">
        <span className="text-ink">{name}</span>
        {parsed.exportedAt && <> exported {fmtWhen(parsed.exportedAt)}</>}
        {parsed.appVersion && <> by version {parsed.appVersion}</>}
        {parsed.kind === 'legacy' && <> (plain data file)</>}
        {parsed.fromSchema < 2 && <>. Older format, upgraded automatically; nothing is lost.</>}
      </p>
      {diff.identical ? (
        <p className="text-sm text-good mb-4">This file matches your current data. Nothing would change.</p>
      ) : (
        <>
          <div className="mb-3">
            <Segmented
              options={[
                { value: 'merge', label: 'Merge' },
                { value: 'replace', label: 'Replace' },
              ]}
              value={mode}
              onChange={(v) => {
                setMode(v as 'merge' | 'replace');
                setConfirming(false);
              }}
            />
          </div>
          <p className="text-xs text-ink-3 mb-3 max-w-xl">
            {mode === 'merge'
              ? 'Adds what is new and keeps what you have. Where both have an item, the more recent change wins and coverage never goes down.'
              : 'Your data becomes exactly the file. Anything only you have is removed (a backup is saved first).'}
          </p>
          <DiffTable diff={diff} mode={mode} />
        </>
      )}
      {diff.identical && <div className="mb-4"><MissingPdfs titles={missing} /></div>}
      {mode === 'replace' && confirming && !diff.identical && (
        <p className="text-sm text-warn mt-3">This replaces everything in this browser with the file. Your current data is backed up first and can be restored below.</p>
      )}
      {safely.warning}
      {error && <p className="text-sm text-bad mt-3">{error}</p>}
      <div className="flex justify-end gap-2 mt-5">
        <button className="btn" onClick={onClose}>Cancel</button>
        {diff.identical ? null : mode === 'merge' ? (
          <button className="btn-primary" onClick={() => void run()}>{safely.label('Merge into my data')}</button>
        ) : confirming ? (
          <button className="btn-primary" onClick={() => void run()}>{safely.label('Back up and replace')}</button>
        ) : (
          <button className="btn-primary" onClick={() => setConfirming(true)}>Replace my data...</button>
        )}
      </div>
    </Modal>
  );
}

/* ---------------- restore ---------------- */

function RestoreModal({ entry, onClose }: { entry: BackupEntry; onClose: () => void }) {
  const diff = diffStates(getState(), entry.state);
  const safely = useWithBackup();
  const [error, setError] = useState('');
  const run = async () => {
    try {
      if (!(await safely.run('before-restore', () => actions.importJSON(JSON.stringify(entry.state))))) return;
      toast('Backup restored.');
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };
  return (
    <Modal open onClose={onClose} title="Restore this backup?" width={620}>
      <p className="text-sm text-ink-2 mb-3">
        Backup from <span className="text-ink">{fmtWhen(entry.at)}</span> ({reasonLabel(entry.reason).toLowerCase()}). Restoring makes your data exactly this.
        Your current data is backed up first.
      </p>
      {diff.identical ? <p className="text-sm text-good">Same as your current data.</p> : <DiffTable diff={diff} mode="replace" />}
      {safely.warning}
      {error && <p className="text-sm text-bad mt-3">{error}</p>}
      <div className="flex justify-end gap-2 mt-5">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary"
          disabled={diff.identical}
          onClick={() => void run()}
        >
          {safely.label('Back up current and restore')}
        </button>
      </div>
    </Modal>
  );
}

/* ---------------- prior progress ---------------- */

const OUTCOME_LABEL: Record<string, string> = {
  apply: 'Will update',
  same: 'No change',
  'skip-manual': 'Skipped (edited later)',
  conflict: 'Kept yours',
  'unknown-module': 'Unknown module',
  'unknown-lecture': 'Unknown lecture',
  ambiguous: 'Ambiguous',
};

function ProgressModal({ preview, name, onClose }: { preview: ProgressPreview; name: string; onClose: () => void }) {
  const c = preview.counts;
  const issues = preview.matches.filter((m) => m.outcome !== 'same');
  const unknown = c['unknown-module'] + c['unknown-lecture'] + c.ambiguous;
  const safely = useWithBackup();
  return (
    <Modal open onClose={onClose} title="Import prior progress" width={680}>
      <p className="text-sm text-ink-2 mb-3">
        <span className="text-ink">{name}</span>: {preview.matches.length} rows. <span className="text-good">{c.apply} will update</span>, {c.same} already match
        {c['skip-manual'] + c.conflict > 0 && <>, {c['skip-manual'] + c.conflict} left as you have them</>}
        {unknown > 0 && <>, <span className="text-warn">{unknown} not matched</span></>}.
      </p>
      <p className="text-xs text-ink-3 mb-3 max-w-xl">Completed lectures are marked as imported, not as watched. Coverage only ever goes up, and nothing you changed after the file was saved is touched.</p>
      <div className="rounded-md border border-line max-h-64 overflow-y-auto">
        <table className="w-full text-sm">
          <tbody>
            {issues.length === 0 && (
              <tr><td className="px-3 py-2 text-ink-3">Nothing to change.</td></tr>
            )}
            {issues.slice(0, 200).map((m, i) => (
              <tr key={i} className="border-t border-line first:border-t-0">
                <td className="px-3 py-1.5 text-ink truncate max-w-[260px]">{m.label}</td>
                <td className={`px-2 py-1.5 whitespace-nowrap ${m.outcome === 'apply' ? 'text-good' : m.outcome.startsWith('unknown') || m.outcome === 'ambiguous' ? 'text-warn' : 'text-ink-2'}`}>{OUTCOME_LABEL[m.outcome]}</td>
                <td className="px-3 py-1.5 text-xs text-ink-3">{m.detail ?? (m.setDone ? 'Mark complete' : m.setWatched !== undefined ? `Coverage ${Math.round(m.setWatched * 100)}%` : '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {issues.length > 200 && <p className="text-xs text-ink-3 mt-1">Showing the first 200 of {issues.length}.</p>}
      {safely.warning}
      <div className="flex justify-end gap-2 mt-5">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary"
          disabled={c.apply === 0}
          onClick={async () => {
            if (!(await safely.run('before-import', () => mutate((s: AppState) => applyProgressImport(s, preview))))) return;
            toast(`Updated ${c.apply} lecture${c.apply === 1 ? '' : 's'}.`);
            onClose();
          }}
        >
          {safely.label(`Apply ${c.apply} change${c.apply === 1 ? '' : 's'}`)}
        </button>
      </div>
    </Modal>
  );
}

/* ---------------- copies kept before upgrades ---------------- */

function UpgradeCopies({ onRestore }: { onRestore: (e: BackupEntry) => void }) {
  const [list, setList] = useState<Snapshot[]>([]);
  useEffect(() => void listSnapshots().then(setList), []);
  if (!list.length) return null;
  const open = (s: Snapshot): BackupEntry | null => {
    try {
      return makeBackupEntry(migrateState(JSON.parse(s.raw)), 'before-upgrade', new Date(s.at));
    } catch {
      return null;
    }
  };
  return (
    <>
      <Sub>Saved before upgrades</Sub>
      <p className="text-xs text-ink-3 max-w-xl">Your data as it was before a new version changed its format. The last 3 are kept.</p>
      <ul className="rounded-md border border-line divide-y divide-line">
        {list.map((s) => {
          const entry = open(s);
          return (
            <li key={s.at + s.raw.length} className="flex items-center gap-3 px-3 py-1.5 text-sm">
              <span className="text-ink w-32 shrink-0">{fmtWhen(s.at)}</span>
              <span className="text-xs text-ink-3 flex-1 truncate">
                {entry ? fmtBytes(entry.bytes) : 'This version cannot open it. Download it to keep a copy.'}
              </span>
              <button className="btn-ghost" onClick={() => saveBlob(`catch-up-before-upgrade-${s.at.slice(0, 10)}.json`, s.raw, 'application/json')}>
                Download
              </button>
              {entry && (
                <button className="btn-ghost" onClick={() => onRestore(entry)}>
                  Restore backup
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/* ---------------- section ---------------- */

function FilePick({ accept, label, onFile }: { accept: string; label: string; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      <button className="btn" onClick={() => ref.current?.click()}>{label}</button>
    </>
  );
}

function Sub({ children }: { children: ReactNode }) {
  return <h3 className="label pt-2">{children}</h3>;
}

export default function DataSection() {
  const { backups, loading } = useBackups();
  const [error, setError] = useState('');
  const [imp, setImp] = useState<{ parsed: ParsedImport; name: string } | null>(null);
  const [prog, setProg] = useState<{ preview: ProgressPreview; name: string } | null>(null);
  const [restore, setRestore] = useState<BackupEntry | null>(null);
  const [danger, setDanger] = useState<null | 'reset' | 'clear'>(null);
  const safely = useWithBackup();
  const endDanger = () => {
    safely.reset();
    setDanger(null);
  };
  const date = today();
  const total = backups.reduce((n, b) => n + b.bytes, 0);

  const onImport = async (f: File) => {
    setError('');
    try {
      setImp({ parsed: parseImport(await f.text()), name: f.name });
    } catch (e) {
      setError(errText(e));
    }
  };
  const onProgress = async (f: File) => {
    setError('');
    try {
      const rows = parseProgressFile(await f.text());
      setProg({ preview: previewProgressImport(getState(), rows, { asOf: new Date(f.lastModified).toISOString() }), name: f.name });
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <Section title="Data" hint="Export, import and automatic backups.">
      <p className="text-sm text-ink-2 max-w-xl">
        Your data lives in this browser profile. Export a backup before reinstalling or moving the extension folder.
      </p>
      {error && <p className="text-sm text-bad">{error}</p>}

      <Sub>Export</Sub>
      <p className="text-sm text-ink-2 max-w-xl">Backups do not include PDF files. Keep copies of any you added yourself.</p>
      <Row label="Backup file" help="Everything as readable JSON. Contains no cookies or login details.">
        <button className="btn" onClick={() => void downloadBackupFile(date)}>Export JSON</button>
      </Row>
      <Row label="Spreadsheets" help="CSV files that open in Excel.">
        <div className="flex flex-wrap justify-end gap-1.5 max-w-[420px]">
          {CSV_TABLES.map(([k, label]) => (
            <button key={k} className="chip" onClick={() => downloadCsv(k, date)}>{label}</button>
          ))}
          <button className="chip" onClick={() => downloadAllCsvZip(date)}>All (zip)</button>
        </div>
      </Row>

      <Sub>Import</Sub>
      <Row label="From a backup file" help="Preview first, then merge or replace.">
        <FilePick accept="application/json,.json" label="Choose file" onFile={onImport} />
      </Row>
      <Row label="Prior progress" help="CSV or JSON with module, lecture, done and watched columns.">
        <FilePick accept=".csv,text/csv,application/json,.json" label="Choose file" onFile={onProgress} />
      </Row>

      <Sub>Automatic backups</Sub>
      <Row label="Kept on this device" help="On start, every 6 hours, and before anything destructive. The last 10 are kept.">
        <span className="text-xs text-ink-3 num">{backups.length} / 10 · {fmtBytes(total)}</span>
        <button
          className="btn"
          onClick={async () => {
            const r = await backupNow('manual');
            toast(r.added ? 'Backup saved.' : r.skipped === 'unchanged' ? 'Already backed up, nothing has changed.' : 'Could not save a backup.');
          }}
        >
          Back up now
        </button>
      </Row>
      {backups.length === 0 ? (
        <p className="text-sm text-ink-3">{loading ? 'Loading...' : 'No backups yet. The first one is made shortly after the app opens.'}</p>
      ) : (
        <ul className="rounded-md border border-line divide-y divide-line">
          {backups.map((b) => (
            <li key={b.id} className="flex items-center gap-3 px-3 py-1.5 text-sm">
              <span className="text-ink w-32 shrink-0">{fmtWhen(b.at)}</span>
              <span className="text-ink-2 w-28 shrink-0">{reasonLabel(b.reason)}</span>
              <span className="text-xs text-ink-3 num flex-1 truncate">
                {b.state.lectures.filter((l) => l.done).length}/{b.state.lectures.length} lectures · {fmtBytes(b.bytes)}
              </span>
              <button className="btn-ghost" onClick={() => setRestore(b)}>Restore</button>
              <button className="btn-ghost" aria-label="Delete backup" onClick={() => void deleteBackup(b.id)}>Delete</button>
            </li>
          ))}
        </ul>
      )}

      <UpgradeCopies onRestore={setRestore} />

      <Sub>Danger zone</Sub>
      <Row label="Reset to sample data" help="Replaces everything with the built-in example. A backup is saved first.">
        <button className="btn" onClick={() => setDanger('reset')}>Reset</button>
      </Row>
      <Row label="Clear everything" help="Removes all modules, lectures, sheets, history and saved transcripts. A backup is saved first.">
        <button className="btn text-bad" onClick={() => setDanger('clear')}>Clear</button>
      </Row>

      {imp && <ImportModal parsed={imp.parsed} name={imp.name} onClose={() => setImp(null)} />}
      {prog && <ProgressModal preview={prog.preview} name={prog.name} onClose={() => setProg(null)} />}
      {restore && <RestoreModal entry={restore} onClose={() => setRestore(null)} />}
      <Modal open={danger !== null} onClose={endDanger} title={danger === 'reset' ? 'Reset to sample data?' : 'Clear everything?'}>
        <p className="text-sm text-ink-2">
          {danger === 'reset' ? 'This replaces your data with the sample data.' : 'This deletes all modules, lectures, sheets and history.'} A backup is saved first, and you can restore it from
          the list above.
        </p>
        {safely.warning}
        <div className="flex justify-end gap-2 mt-5">
          <button className="btn" onClick={endDanger}>Cancel</button>
          <button
            className="btn-primary"
            onClick={async () => {
              const ok =
                danger === 'reset'
                  ? await safely.run('before-reset', () => actions.resetToSample())
                  : await safely.run('before-clear', () => {
                      actions.clearAll();
                      void deleteAllTranscripts().catch(() => undefined);
                    });
              if (ok) endDanger();
            }}
          >
            {safely.label(danger === 'reset' ? 'Back up and reset' : 'Back up and clear')}
          </button>
        </div>
      </Modal>
    </Section>
  );
}
