/** Library dialogs: PDF viewer, edit details, link to a sheet, confirm. */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { CloudDownload, Download, ExternalLink, FileWarning, Link2, RefreshCw, Timer, Unlink, X } from 'lucide-react';
import type { ProblemSheet, ResourceKind } from '@core';
import { isDownloadable, labelNumber, resolveModuleId, type LibraryItem } from '@core/library';
import { Modal, ModuleDot } from '../../components/ui';
import { toast } from '../../lib/toast';
import {
  cacheResource,
  cancelDownload,
  editResource,
  getRememberedPage,
  getResourceBlob,
  linkSheet,
  rememberPage,
  saveCopyToDisk,
  suggestionsForSheet,
  useDownload,
  useLibraryStatus,
} from '../../state/library';
import { noteLibrary } from '../../state/resume';
import { useAppState } from '../../state/store';
import { openExternal, openSheet } from '../../state/workspace';
import { KIND_LABEL, KINDS, formatBytes } from './present';

const PdfViewer = lazy(() => import('../../components/pdf/PdfViewer'));

function isOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Progress bar for a running download (indeterminate when Moodle sends no size). */
export function DownloadBar({ loaded, total, className = '' }: { loaded: number; total?: number; className?: string }) {
  const pct = total ? Math.min(100, Math.round((loaded / total) * 100)) : undefined;
  return (
    <div className={`h-1 overflow-hidden rounded-full bg-line ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: pct === undefined ? '35%' : `${pct}%`, opacity: pct === undefined ? 0.6 : 1 }} />
    </div>
  );
}

/** Keep the page in this PDF's own address. The viewer can report a page just after it was closed: by then the
 *  address belongs to the screen it was opened from, and must be left alone. Exported for tests. */
export function updateHashPage(id: string, page: number) {
  try {
    const own = `#/library/${encodeURIComponent(id)}`;
    if (location.hash.split('?')[0] !== own) return;
    const target = `${own}${page > 1 ? `?page=${page}` : ''}`;
    if (location.hash !== target) history.replaceState(history.state, '', target);
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Viewer                                                              */
/* ------------------------------------------------------------------ */

export function ViewerModal({ resource, initialPage, onClose, onStartSheet }: { resource: LibraryItem; initialPage?: number; onClose: () => void; onStartSheet?: () => void }) {
  const status = useLibraryStatus();
  const dl = useDownload(resource.id);
  const [blob, setBlob] = useState<Blob | null | undefined>(undefined);
  const [error, setError] = useState<string>();
  const [page, setPage] = useState<{ page: number; count: number }>();
  const startPage = useRef(initialPage ?? getRememberedPage(resource.id) ?? 1);
  const hash = resource.cached?.hash;

  useEffect(() => {
    let alive = true;
    setBlob(undefined);
    void getResourceBlob(resource.id).then((b) => alive && setBlob(b));
    return () => {
      alive = false;
    };
  }, [resource.id, hash]);

  const canDownload = status.available && isDownloadable(resource) && !resource.id.startsWith('local:');
  const download = (force = false) => {
    setError(undefined);
    cacheResource(resource.id, { force })
      .then((b) => setBlob(b))
      .catch((e: Error) => {
        if ((e as { reason?: string }).reason !== 'aborted') setError(e.message);
      });
  };
  const openOriginal = () => openExternal(resource.url, 'moodle');
  const hasOriginal = !!resource.url && !resource.id.startsWith('local:');

  return (
    <Modal open onClose={onClose} bare width={1240} className="h-[calc(100vh-48px)]">
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line pl-5 pr-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-base font-medium text-ink">{resource.title}</div>
          </div>
          {page && <span className="num shrink-0 text-xs text-ink-3">Page {page.page} of {page.count}</span>}
          {onStartSheet && (
            <button type="button" className="btn-primary !h-7 shrink-0" onClick={onStartSheet} title="Open the sheet workspace and start the lap timer">
              <Timer size={14} strokeWidth={1.75} /> Start sheet
            </button>
          )}
          {resource.cached?.stale && canDownload && (
            <button type="button" className="btn !h-7 shrink-0" onClick={() => download(true)} disabled={!!dl} title="Moodle has a newer version of this file">
              <RefreshCw size={14} strokeWidth={1.75} /> Get new version
            </button>
          )}
          {blob && (
            <button type="button" className="btn-ghost !h-7 shrink-0" onClick={() => void saveCopyToDisk(resource.id)} title="Save a copy to your computer">
              <Download size={14} strokeWidth={1.75} /> Save copy
            </button>
          )}
          {hasOriginal && (
            <button type="button" className="btn-ghost !h-7 shrink-0" onClick={openOriginal}>
              <ExternalLink size={14} strokeWidth={1.75} /> Moodle
            </button>
          )}
          <button type="button" data-modal-close className="btn-ghost !h-7 !w-7 shrink-0 !justify-center !px-0" onClick={onClose} aria-label="Close">
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>
        <div className="relative min-h-0 flex-1 bg-canvas/60">
          {blob ? (
            <Suspense fallback={<div className="p-6 text-sm text-ink-3">Opening...</div>}>
              <PdfViewer
                data={blob}
                initialPage={startPage.current}
                onPageChange={(p, count) => {
                  setPage({ page: p, count });
                  rememberPage(resource.id, p);
                  noteLibrary(resource.id, p, count);
                  updateHashPage(resource.id, p);
                }}
              />
            </Suspense>
          ) : blob === null ? (
            <div className="flex h-full items-center justify-center p-6">
              <div className="w-full max-w-md text-center">
                <FileWarning size={28} strokeWidth={1.5} className="mx-auto mb-3 text-ink-3" />
                <div className="text-base font-medium text-ink">Not saved offline yet</div>
                <p className="mt-1 text-sm text-ink-3">
                  {!status.available
                    ? 'Downloading from Moodle works in the Catch-up extension app. You can still open the original page.'
                    : !isDownloadable(resource)
                      ? 'This is not a file Catch-up can save. Open it on Moodle instead.'
                      : !isOnline()
                        ? 'You are offline, and this file was not saved before. Connect to download it.'
                        : 'Download it once and it opens here, even offline.'}
                </p>
                {dl ? (
                  <div className="mx-auto mt-4 max-w-xs">
                    <DownloadBar loaded={dl.loaded} total={dl.total} />
                    <div className="mt-2 flex items-center justify-between text-xs text-ink-3">
                      <span className="num">{dl.total ? `${formatBytes(dl.loaded)} of ${formatBytes(dl.total)}` : formatBytes(dl.loaded)}</span>
                      <button type="button" className="btn-ghost !h-6 !px-1.5 text-xs" onClick={() => cancelDownload(resource.id)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {canDownload && (
                      <button type="button" className="btn-primary" onClick={() => download()} disabled={!isOnline()}>
                        <CloudDownload size={14} strokeWidth={1.75} /> Download and open
                      </button>
                    )}
                    {hasOriginal && (
                      <button type="button" className="btn" onClick={openOriginal}>
                        <ExternalLink size={14} strokeWidth={1.75} /> Open original on Moodle
                      </button>
                    )}
                  </div>
                )}
                {error && <p className="mt-3 text-sm text-warn">{error}</p>}
              </div>
            </div>
          ) : (
            <div className="p-6 text-sm text-ink-3">Opening...</div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Edit details                                                        */
/* ------------------------------------------------------------------ */

export function EditModal({ resource, onClose }: { resource: LibraryItem; onClose: () => void }) {
  const modules = useAppState((s) => s.modules);
  const natural = resolveModuleId({ courseId: resource.courseId, moduleId: resource.original.moduleId }, modules);
  const [title, setTitle] = useState(resource.title);
  const [kind, setKind] = useState<ResourceKind>(resource.kind);
  const [moduleId, setModuleId] = useState(resource.moduleId ?? '');
  const [hidden, setHidden] = useState(!!resource.hidden);

  const save = () => {
    const t = title.trim();
    editResource(resource.id, {
      title: t && t !== resource.original.title ? t : undefined,
      kind: kind !== resource.original.kind ? kind : undefined,
      moduleId: moduleId && moduleId !== natural ? moduleId : undefined,
      hidden: hidden || undefined,
    });
    onClose();
  };

  return (
    <Modal open onClose={onClose} title="Edit details" width={460}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="block">
          <span className="label">Title</span>
          <input className="input mt-1 w-full" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          {resource.original.title !== title.trim() && <span className="mt-1 block truncate text-xs text-ink-3">On Moodle: {resource.original.title}</span>}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Type</span>
            <select className="input mt-1 w-full" value={kind} onChange={(e) => setKind(e.target.value as ResourceKind)}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Module</span>
            <select className="input mt-1 w-full" value={moduleId} onChange={(e) => setModuleId(e.target.value)}>
              <option value="">{natural ? 'As on Moodle' : 'No module'}</option>
              {modules
                .filter((m) => !m.archived || m.id === moduleId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code ? `${m.code} ${m.name}` : m.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" className="h-5 w-5 accent-accent" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
          Hide from the library
        </label>
        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            className="btn-ghost"
            disabled={!resource.edited}
            onClick={() => {
              editResource(resource.id, null);
              onClose();
            }}
          >
            Reset to Moodle's details
          </button>
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary">
              Save
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Link to a sheet                                                     */
/* ------------------------------------------------------------------ */

export function LinkModal({ resource, onClose }: { resource: LibraryItem; onClose: () => void }) {
  const sheets = useAppState((s) => s.sheets);
  const modules = useAppState((s) => s.modules);
  const [q, setQ] = useState('');
  const [all, setAll] = useState(!resource.moduleId);
  const num = labelNumber(resource.title) ?? labelNumber(resource.fileName);

  const ranked = useMemo(() => {
    const pool = sheets.filter((s) => all || s.moduleId === resource.moduleId);
    const scored = pool.map((s) => {
      const hit = suggestionsForSheet(s, 20).find((x) => x.resource.id === resource.id);
      const n = labelNumber(s.title);
      return { sheet: s, score: (hit?.score ?? 0) + (n !== undefined && n === num ? 0.05 : 0) };
    });
    return scored.sort(
      (a, b) =>
        Number(b.sheet.resourceId === resource.id) - Number(a.sheet.resourceId === resource.id) ||
        b.score - a.score ||
        Number(a.sheet.done) - Number(b.sheet.done) ||
        a.sheet.title.localeCompare(b.sheet.title, undefined, { numeric: true }),
    );
  }, [sheets, all, resource.id, resource.moduleId, num]);

  const needle = q.trim().toLowerCase();
  const shown = ranked.filter((x) => !needle || x.sheet.title.toLowerCase().includes(needle));
  const modOf = (s: ProblemSheet) => modules.find((m) => m.id === s.moduleId);

  return (
    <Modal open onClose={onClose} title="Link to a problem sheet" width={520}>
      <p className="-mt-1 mb-3 truncate text-sm text-ink-3">{resource.title}</p>
      <div className="mb-3 flex items-center gap-2">
        <input className="input flex-1" placeholder="Find a sheet" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {resource.moduleId && (
          <label className="flex shrink-0 items-center gap-1.5 text-xs text-ink-3">
            <input type="checkbox" className="h-3.5 w-3.5 accent-accent" checked={all} onChange={(e) => setAll(e.target.checked)} />
            All modules
          </label>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-3">{sheets.length ? 'No sheets match.' : 'Add problem sheets in Backlog first.'}</p>
      ) : (
        <ul className="max-h-[50vh] divide-y divide-line/60 overflow-y-auto rounded-md border border-line">
          {shown.map(({ sheet, score }) => {
            const linkedHere = sheet.resourceId === resource.id;
            const m = modOf(sheet);
            return (
              <li key={sheet.id} className="flex items-center gap-3 px-3 py-2">
                {m && <ModuleDot color={m.color} size={8} />}
                <div className="min-w-0 flex-1">
                  <div className={`truncate text-sm ${sheet.done ? 'text-ink-3' : 'text-ink'}`}>{sheet.title}</div>
                  <div className="truncate text-xs text-ink-3">
                    {linkedHere
                      ? sheet.resourceLink === 'manual'
                        ? 'Linked by you'
                        : 'Linked automatically'
                      : sheet.resourceId
                        ? 'Linked to another PDF; linking replaces it'
                        : score >= 0.5
                          ? 'Likely match'
                          : m
                            ? m.code ?? m.name
                            : ''}
                  </div>
                </div>
                {linkedHere ? (
                  <button
                    type="button"
                    className="btn-ghost !h-7"
                    onClick={() => {
                      linkSheet(sheet.id, null);
                      toast('Unlinked.');
                    }}
                  >
                    <Unlink size={14} strokeWidth={1.75} /> Unlink
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn !h-7"
                    onClick={() => {
                      linkSheet(sheet.id, resource.id);
                      toast(`Linked to ${sheet.title}.`, { label: 'Open sheet', run: () => openSheet(sheet.id) });
                      onClose();
                    }}
                  >
                    <Link2 size={14} strokeWidth={1.75} /> Link
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Confirm                                                             */
/* ------------------------------------------------------------------ */

export function ConfirmModal({
  title,
  body,
  confirm,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirm: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open onClose={onClose} title={title} width={420}>
      <p className="text-sm text-ink-2">{body}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Cancel
        </button>
        <button
          type="button"
          className="btn !border-bad/40 !text-bad hover:!bg-bad/10"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirm}
        </button>
      </div>
    </Modal>
  );
}
