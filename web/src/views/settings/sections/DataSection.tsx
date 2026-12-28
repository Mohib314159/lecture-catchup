/** Settings > Data: export, import with preview, automatic backups, prior-progress import, danger zone. OWNER: data agent. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { STORE_EDITION, migrateState, today, type AppState } from '@core';
import {
  applyProgressImport,
  diffStates,
  makeBackupEntry,
  parseProgressFile,
  previewProgressImport,
  reasonLabel,
  type BackupEntry,
  type ProgressPreview,
} from '@core/backup';
import { actions, getState, mutate } from '../../../state/store';
import { listSnapshots, type Snapshot } from '../../../state/upgradeSafety';
import {
  backupNow,
  deleteBackup,
  downloadAllCsvZip,
  downloadBackupFile,
  downloadCsv,
  saveBlob,
  useBackups,
} from '../../../state/backup';
import { buildArchive, type Progress } from '../../../state/backupArchive';
import { useLibraryStatus } from '../../../state/library';
import { Modal } from '../../../components/ui';
import { toast } from '../../../lib/toast';
import { deleteAllTranscripts } from '../../../state/transcripts';
import { Section, Row } from '../parts';
import { DiffTable, errText, fmtBytes, fmtWhen, useWithBackup } from './DataSectionParts';
import { ImportModal, openBackupFile, type OpenedBackup } from './DataSectionImport';

const CSV_TABLES: [string, string][] = [
  ['lectures', 'Lectures'],
  ['sheets', 'Sheets'],
  ['sessions', 'Sessions'],
  ['questions', 'Questions'],
  ['bookmarks-notes', 'Bookmarks and notes'],
];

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

/** The backup and every saved PDF in one file (a few files past 4 GB). */
function ExportWithPdfs({ onError }: { onError: (text: string) => void }) {
  const { count, bytes } = useLibraryStatus().usage;
  const [progress, setProgress] = useState<Progress | null>(null);
  const run = async () => {
    onError('');
    setProgress({ done: 0, total: count });
    try {
      const { parts, unread } = await buildArchive(setProgress);
      for (const p of parts) saveBlob(p.name, p.blob, 'application/zip');
      if (parts.length > 1) toast(`Saved as ${parts.length} files. Keep them all.`);
      if (unread.length) onError(`Everything is in the file except these PDFs, whose saved copy could not be read: ${unread.join(', ')}.`);
    } catch (e) {
      onError(errText(e));
    } finally {
      setProgress(null);
    }
  };
  return (
    <Row
      label="Backup with PDFs"
      help={
        count
          ? `The same, with the ${count === 1 ? 'PDF' : `${count} PDFs`} saved on this computer (${fmtBytes(bytes)}). Course files belong to your university: this copy is for your own use, so do not share it.`
          : 'No PDFs are saved on this computer yet.'
      }
    >
      <button className="btn disabled:opacity-50" disabled={!count || !!progress} onClick={() => void run()}>
        {progress ? <span className="num">Reading {progress.done} of {progress.total}</span> : 'Export with PDFs'}
      </button>
    </Row>
  );
}

export default function DataSection() {
  const { backups, loading } = useBackups();
  const [error, setError] = useState<{ at: 'export' | 'import'; text: string } | null>(null);
  const problem = (at: 'export' | 'import') => error?.at === at && <p className="text-sm text-bad max-w-xl" role="alert">{error.text}</p>;
  const [imp, setImp] = useState<OpenedBackup | null>(null);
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
    setError(null);
    try {
      setImp(await openBackupFile(f));
    } catch (e) {
      setError({ at: 'import', text: errText(e) });
    }
  };
  const onProgress = async (f: File) => {
    setError(null);
    try {
      const rows = parseProgressFile(await f.text());
      setProg({ preview: previewProgressImport(getState(), rows, { asOf: new Date(f.lastModified).toISOString() }), name: f.name });
    } catch (e) {
      setError({ at: 'import', text: errText(e) });
    }
  };

  return (
    <Section title="Data" hint="Export, import and automatic backups.">
      <p className="text-sm text-ink-2 max-w-xl">
        Your data lives in this browser profile. {STORE_EDITION ? 'Removing Catch-up from the browser deletes it, so export a backup first.' : 'Export a backup before reinstalling or moving the extension folder.'}
      </p>

      <Sub>Export</Sub>
      <p className="text-sm text-ink-2 max-w-xl">A backup file does not include your PDFs{STORE_EDITION ? '' : ' or saved transcripts'}. To keep the PDFs too, export with PDFs.</p>
      <Row label="Backup file" help="Everything else as readable JSON. Contains no cookies or login details.">
        <button className="btn" onClick={() => void downloadBackupFile(date).catch((e) => setError({ at: 'export', text: errText(e) }))}>Export JSON</button>
      </Row>
      <ExportWithPdfs onError={(text) => setError(text ? { at: 'export', text } : null)} />
      {problem('export')}
      <Row label="Spreadsheets" help="CSV files that open in Excel.">
        <div className="flex flex-wrap justify-end gap-1.5 max-w-[420px]">
          {CSV_TABLES.map(([k, label]) => (
            <button key={k} className="chip" onClick={() => downloadCsv(k, date)}>{label}</button>
          ))}
          <button className="chip" onClick={() => downloadAllCsvZip(date)}>All (zip)</button>
        </div>
      </Row>

      <Sub>Import</Sub>
      <Row label="From a backup file" help="With or without PDFs. Preview first, then merge or replace.">
        <FilePick accept="application/json,.json,application/zip,.zip" label="Choose file" onFile={onImport} />
      </Row>
      <Row label="Prior progress" help="CSV or JSON with module, lecture, done and watched columns.">
        <FilePick accept=".csv,text/csv,application/json,.json" label="Choose file" onFile={onProgress} />
      </Row>
      {problem('import')}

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
      <Row label="Clear everything" help={`Removes all modules, lectures, sheets${STORE_EDITION ? ' and history' : ', history and saved transcripts'}. A backup is saved first.`}>
        <button className="btn text-bad" onClick={() => setDanger('clear')}>Clear</button>
      </Row>

      {imp && <ImportModal {...imp} onClose={() => setImp(null)} />}
      {prog && <ProgressModal preview={prog.preview} name={prog.name} onClose={() => setProg(null)} />}
      {restore && <RestoreModal entry={restore} onClose={() => setRestore(null)} />}
      <Modal open={danger !== null} onClose={endDanger} title={danger === 'reset' ? 'Reset to sample data?' : 'Clear everything?'}>
        <p className="text-sm text-ink-2">
          {danger === 'reset' ? 'This replaces your data with the sample data.' : `This deletes all modules, lectures, sheets and history.${STORE_EDITION ? '' : ' Saved transcripts are deleted too, and they are not in the backup.'}`} A backup is saved first, and you can restore it from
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
