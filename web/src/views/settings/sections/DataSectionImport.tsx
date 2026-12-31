/** The import window of Settings > Data: what is in the file, merge or replace, the PDFs, and what did not come back. */
import { useMemo, useState, type ReactNode } from 'react';
import { MigrationError, prefsOf, withoutSample, type AppState } from '@core';
import { diffStates, mergeImport, nothingOwn, parseImport, stateHash, withCalendarLinks, type ParsedImport } from '@core/backup';
import { sameModules, withSameIds } from '@core/backup-match';
import { actions, getState, isExtension } from '../../../state/store';
import { isSaveBlocked } from '../../../state/upgradeSafety';
import { bringBackPdfs, isZip, openArchive, type OpenArchive, type Progress } from '../../../state/backupArchive';
import { withCalendars } from '../../../state/calendars';
import { bringBackFiles, getLibrary, type FilesNotBack } from '../../../state/library';
import { blobToBytes } from '../../../lib/idb';
import { ProgressBar } from '../../../components/ui/ProgressBar';
import { Modal, Segmented } from '../../../components/ui';
import { toast } from '../../../lib/toast';
import { navigate } from '../../../router';
import { DiffTable, errText, fmtWhen, useWithBackup } from './DataSectionParts';

export interface OpenedBackup {
  name: string;
  parsed: ParsedImport;
  archive?: OpenArchive;
}

/** Read a backup file, with or without PDFs. Throws an error that can be shown. */
export async function openBackupFile(file: File): Promise<OpenedBackup> {
  if (!(await isZip(file))) return { name: file.name, parsed: parseImport(new TextDecoder().decode(await blobToBytes(file))) };
  const archive = await openArchive(file);
  if (!archive) throw new MigrationError('There is no Catch-up backup in this zip file, or it was cut off at the start. Nothing has changed.');
  return { name: file.name, parsed: parseImport(archive.text), archive };
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function Titles({ label, titles, children }: { label: string; titles: string[]; children: ReactNode }) {
  if (!titles.length) return null;
  return (
    <div className="mt-4 first:mt-0">
      <p className="max-w-xl text-sm text-ink">{children}</p>
      <ul className="mt-2 max-h-[182px] divide-y divide-line-strong overflow-y-auto rounded-md border border-line-strong" aria-label={label}>
        {titles.map((t, i) => (
          <li key={i} className="truncate px-3 py-1.5 text-sm text-ink-2" title={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

/** What the student still has to do, and what cannot come back. */
function NotBack({ files, more, full }: { files: FilesNotBack; more: string[]; full?: boolean }) {
  const auto = prefsOf(getState()).library.autoCacheAll !== false;
  return (
    <>
      <Titles label="PDFs to add again" titles={files.add}>
        {full ? (
          <>{count(files.add.length, 'PDF')} you added yourself {files.add.length === 1 ? 'is' : 'are'} not back yet, because there was no room.</>
        ) : (
          <>{count(files.add.length, 'PDF')} you added yourself did not come back, as only you have the {files.add.length === 1 ? 'file. It is listed in Library: add the same file' : 'files. They are listed in Library: add each file'} again there, and everything linked to it works as before.</>
        )}
      </Titles>
      <Titles label="PDFs to download again" titles={files.download}>
        {count(files.download.length, 'PDF')} from Moodle {files.download.length === 1 ? 'needs' : 'need'} downloading again. {!isExtension ? 'That works in the Catch-up extension app.' : auto ? 'That happens by itself the next time Catch-up reads Moodle, or you can do it now in Library.' : 'You can do that in Library.'}
      </Titles>
      <Titles label="PDFs no longer on Moodle" titles={files.gone}>
        {files.gone.length === 1 ? '1 PDF is no longer on Moodle, so it' : `${files.gone.length} PDFs are no longer on Moodle, so they`} cannot be downloaded again. {files.gone.length === 1 ? 'It is' : 'They are'} listed in Library without a copy.
      </Titles>
      {more.map((text) => (
        <p key={text} className="mt-4 max-w-xl text-sm text-ink first:mt-0">{text}</p>
      ))}
    </>
  );
}

export function ImportModal({ name, parsed, archive, onClose }: OpenedBackup & { onClose: () => void }) {
  const [local] = useState(getState);
  const [blocked] = useState(isSaveBlocked);
  const fresh = nothingOwn(local);
  const [mode, setMode] = useState<'merge' | 'replace'>(fresh || blocked ? 'replace' : 'merge');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ files: FilesNotBack; more: string[]; full: boolean } | null>(null);
  const safely = useWithBackup();

  const { diff, merged, mergeAdds } = useMemo(() => {
    const mine = withoutSample(local);
    const m = mergeImport(local, parsed.state);
    return { diff: diffStates(mine, withSameIds(mine, parsed.state)), merged: m, mergeAdds: stateHash({ ...m, isSample: local.isSample }) !== stateHash(local) };
  }, [local, parsed]);

  const pdfs = parsed.files ?? [];
  const whole = useMemo(() => new Set(archive?.entries.map((e) => e.name)), [archive]);
  const cut = pdfs.filter((f) => !whole.has(f.path)).length;
  // Files can still come back when the data itself is already the same (the import was stopped, or a second file).
  const filesToAdd = useMemo(() => {
    const here = getLibrary({ includeHidden: true });
    const ids = new Set(here.map((r) => r.id));
    const hashes = new Set(here.flatMap((r) => (r.cached ? [r.cached.hash, ...(r.cached.previous ?? [])] : [])));
    return Object.values(parsed.library?.resources ?? {}).some((r) => r.modType !== 'assign' && !ids.has(r.id)) || pdfs.some((f) => whole.has(f.path) && !hashes.has(f.hash));
  }, [parsed, pdfs, whole]);

  const bringBack = async (withData: boolean, verb: string) => {
    const modules = mode === 'merge' || !withData ? sameModules(local, parsed.state) : new Map<string, string>();
    const moduleOf = (id: string) => modules.get(id) ?? id;
    const result = archive
      ? await bringBackPdfs(archive, pdfs, parsed.library, moduleOf, setProgress)
      : { notBack: await bringBackFiles(parsed.library, moduleOf), full: false };
    const more: string[] = [];
    if (result.full) more.push('The browser ran out of space, so not every PDF fits. Free some space and import the same file again: it goes on where it stopped.');
    if (parsed.part) more.push(`This is file ${parsed.part.n} of ${parsed.part.of}. Import the other${parsed.part.of > 2 ? 's' : ''} too for the rest of the PDFs.`);
    if (parsed.damaged.length) more.push(`Damaged in the file, so left out: ${and(parsed.damaged)}.`);
    const links = withData ? (getState().calendars ?? []).filter((c) => !c.url && parsed.redacted.length && parsed.state.calendars?.some((x) => x.id === c.id)).map((c) => c.name) : [];
    if (links.length) more.push(`Calendar links are private, so backup files leave them out. Your events are here; to keep them up to date, add the link again in Settings, Calendar: ${and(links)}.`);
    const { notBack: files } = result;
    toast(verb);
    if (files.add.length || files.download.length || files.gone.length || more.length) setDone({ files, more, full: result.full });
    else onClose();
  };

  const run = async (withData: boolean) => {
    setError('');
    setBusy(true);
    try {
      if (!withData) return await bringBack(false, archive ? 'Files added.' : 'List of files brought back.');
      const next: AppState = mode === 'replace' ? withCalendarLinks(parsed.state, local) : merged.calendars?.every((c) => c.blocks) ? withCalendars(merged, merged.calendars) : merged;
      const ok = await safely.run('before-import', () => actions.importJSON(JSON.stringify(next)));
      if (!ok) return;
      const saved = fresh || safely.warning ? '' : ' A backup of your previous data was saved.';
      await bringBack(true, `${mode === 'merge' ? 'Merged' : fresh ? 'Imported' : 'Replaced'}.${saved}`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  if (done) {
    return (
      <Modal open onClose={onClose} title="Backup imported" width={600}>
        <NotBack files={done.files} more={done.more} full={done.full} />
        <div className="mt-5 flex justify-end gap-2">
          {done.files.add.length + done.files.download.length > 0 && (
            <button className="btn" onClick={() => { onClose(); navigate('library'); }}>Open Library</button>
          )}
          <button className="btn-primary" onClick={onClose}>Done</button>
        </div>
      </Modal>
    );
  }

  const same = diff.identical;
  return (
    <Modal open onClose={busy ? () => undefined : onClose} title="Import preview" width={640}>
      <p className="mb-3 text-sm text-ink-2">
        <span className="text-ink">{name}</span>
        {parsed.exportedAt && <> exported {fmtWhen(parsed.exportedAt)}</>}
        {parsed.appVersion && <> by version {parsed.appVersion}</>}
        {parsed.kind === 'legacy' && <> (plain data file)</>}
        {parsed.fromSchema < 2 && <>. Older format, upgraded automatically; nothing is lost.</>}
      </p>
      {parsed.damaged.length > 0 && <p className="mb-3 max-w-xl text-sm text-warn">Part of this file is damaged. Everything else can be imported, but not {and(parsed.damaged)}.</p>}
      {pdfs.length > 0 && (
        <p className={`mb-3 max-w-xl text-sm ${cut ? 'text-warn' : 'text-ink-2'}`}>
          {cut ? `This file was cut off: ${pdfs.length - cut} of its ${count(pdfs.length, 'PDF')} are whole and can come back.` : `With ${count(pdfs.length, 'PDF')}.`}
          {parsed.part && ` File ${parsed.part.n} of ${parsed.part.of}.`}
        </p>
      )}
      {same ? (
        <p className="mb-4 text-sm text-good">{filesToAdd ? 'This file matches your current data, but some of the PDFs in it are not in your Library.' : 'This file matches your current data. Nothing would change.'}</p>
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
                if (busy) return;
                setMode(v as 'merge' | 'replace');
                setConfirming(false);
              }}
            />
          </div>
          <p className="mb-3 max-w-xl text-xs text-ink-3">
            {mode === 'merge'
              ? 'Adds what is new and keeps what you have. Where both have an item, the more recent change wins and coverage never goes down.'
              : blocked
                ? 'Your saved data could not be opened, so the file takes its place. The original stays under Saved before upgrades.'
                : fresh
                ? 'You have not added anything here yet, so everything comes from the file, your settings included.'
                : 'Your data becomes exactly the file. Anything only you have is removed (a backup is saved first).'}
          </p>
          <DiffTable diff={diff} mode={mode} />
          {mode === 'merge' && !mergeAdds && <p className="mt-3 text-sm text-ink-2">You already have everything in this file, so merging would change nothing.</p>}
        </>
      )}
      {mode === 'replace' && confirming && !same && (
        <p className="mt-3 text-sm text-warn">This replaces everything in this browser with the file. Your current data is backed up first and can be restored below.</p>
      )}
      {progress && progress.total > 0 && (
        <div className="mt-4" role="status">
          <ProgressBar value={progress.done / progress.total} label="PDFs brought back" />
          <p className="mt-1.5 text-xs text-ink-3">
            <span className="num">{progress.done} of {progress.total}</span> PDFs. Keep this page open; if it closes, import the same file again and the rest is added.
          </p>
        </div>
      )}
      {safely.warning}
      {error && <p className="mt-3 text-sm text-bad">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn disabled:opacity-50" disabled={busy} onClick={onClose}>Cancel</button>
        {same || (mode === 'merge' && !mergeAdds) ? (
          filesToAdd && <button className="btn-primary disabled:opacity-50" disabled={busy} onClick={() => void run(false)}>Add the files</button>
        ) : mode === 'merge' ? (
          <button className="btn-primary disabled:opacity-50" disabled={busy} onClick={() => void run(true)}>{safely.label('Merge into my data')}</button>
        ) : fresh ? (
          <button className="btn-primary disabled:opacity-50" disabled={busy} onClick={() => void run(true)}>{safely.label('Import everything')}</button>
        ) : confirming ? (
          <button className="btn-primary disabled:opacity-50" disabled={busy} onClick={() => void run(true)}>{safely.label('Back up and replace')}</button>
        ) : (
          <button className="btn-primary disabled:opacity-50" disabled={busy} onClick={() => setConfirming(true)}>Replace my data...</button>
        )}
      </div>
    </Modal>
  );
}
