/**
 * Library: every Moodle resource of the linked courses (synced in the background by the extension app),
 * grouped module -> week, with offline copies that open in the in-app PDF viewer.
 * Deep link: #/library/<resourceId>?page=N opens the viewer.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { ChevronDown, FileUp, Library, LoaderCircle, RefreshCw, Search, Settings2, Timer } from 'lucide-react';
import { prefsOf, type ProblemSheet } from '@core';
import { isDownloadable, type LibraryItem } from '@core/library';
import { DiscoveryStatus } from '../../components/DiscoveryStatus';
import { signIn } from '../../components/status/signin';
import { EmptyState, ModuleDot, Segmented } from '../../components/ui';
import { toast } from '../../lib/toast';
import { navigate, useRoute, useRouteParam, useRouteQuery } from '../../router';
import {
  autoCachedModules,
  cacheMany,
  cacheResource,
  cancelDownload,
  checkForUpdates,
  clearCached,
  editResource,
  getLibrary,
  importLocalPdf,
  MOODLE_ORIGIN,
  openInLibrary,
  removeCached,
  saveCopyToDisk,
  syncLibraryNow,
  useCacheCap,
  useLibrary,
  useLibraryCourses,
  useLibraryStatus,
  retryFailedDownloads,
  copyDownloadReport,
  signInMoodle,
  type LibraryStatusView,
} from '../../state/library';
import { useSiteAccess } from '../../state/siteAccess';
import { useAppState } from '../../state/store';
import { openExternal, openSheet } from '../../state/workspace';
import { closeToPrevious, useViewState } from '../../state/viewState';
import { getSheetOpenMode, nextOpenSheet, rowTarget } from '../../state/libraryOpen';
import { ConfirmModal, EditModal, LinkModal, ViewerModal } from './dialogs';
import { ResourceRow, type RowActions } from './ResourceRow';
import {
  EMPTY_FILTERS,
  formatBytes,
  groupLibrary,
  importMessage,
  KIND_LABEL,
  KINDS,
  matchesFilters,
  newIds,
  ownPdfsGone,
  pageParam,
  relativeTime,
  weekOptions,
  type Filters,
  type ModuleGroup,
  type OfflineFilter,
} from './present';

type Dialog =
  | { type: 'edit'; id: string }
  | { type: 'link'; id: string }
  | { type: 'confirm'; title: string; body: string; confirm: string; run: () => void }
  | null;

function isPdfFile(f: File) {
  return f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
}

function statusLine(s: LibraryStatusView, total: number, offline: number, now: number): string {
  if (!s.available) return total ? `${total} item${total === 1 ? '' : 's'} · ${offline} stored in this browser` : 'PDFs you import are stored in this browser and open offline.';
  if (s.syncing || s.moodle.state === 'syncing') {
    const p = s.moodle.progress;
    return p ? `Reading Moodle course ${Math.min(p.done + 1, p.total)} of ${p.total}...` : 'Reading Moodle...';
  }
  const parts: string[] = [];
  parts.push(s.lastSyncedAt ? `Synced ${relativeTime(s.lastSyncedAt, now)}` : 'Not synced yet');
  if (total) parts.push(`${total} item${total === 1 ? '' : 's'}`, `${offline} offline`);
  if (s.autoCache.running) parts.push(`downloading ${s.autoCache.done} of ${s.autoCache.total} PDFs…`);
  return parts.join(' · ');
}

function Banner({ tone, children, actions }: { tone: 'warn' | 'bad' | 'info'; children: React.ReactNode; actions?: React.ReactNode }) {
  const color = tone === 'bad' ? 'rgb(var(--c-bad))' : tone === 'warn' ? 'rgb(var(--c-warn))' : 'rgb(var(--c-accent))';
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-raised/50 px-4 py-3">
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <div className="min-w-0 flex-1 text-sm text-ink-2">{children}</div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

const NO_ROOM = 'no room left on this computer';
/** Why a file could not be added, in the student's words. */
const whyNot = (e: unknown) => ((e as Error)?.name === 'QuotaExceededError' ? NO_ROOM : (e as Error).message);

export default function LibraryView() {
  const all = useLibrary({ includeHidden: true });
  const status = useLibraryStatus();
  const site = useSiteAccess();
  const failedCount = Object.keys(status.failures).length;
  const courses = useLibraryCourses();
  const cap = useCacheCap();
  const modules = useAppState((s) => s.modules);
  const sheets = useAppState((s) => s.sheets);
  const rawPrefs = useAppState((s) => s.prefs);
  const prefs = useMemo(() => prefsOf({ prefs: rawPrefs }).library, [rawPrefs]);
  const param = useRouteParam();
  const routeId = useRoute() === 'library' ? param : undefined; // on the way out, the address belongs to the next screen
  const query = useRouteQuery();
  const initialPage = pageParam(query.get('page'));

  const [f, setF] = useViewState<Filters>('library.filters', EMPTY_FILTERS);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [collapsed, setCollapsed] = useViewState<string[]>('library.collapsed', []);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const againInput = useRef<HTMLInputElement>(null);
  const again = useRef<LibraryItem | null>(null);
  const dragDepth = useRef(0);
  const now = Date.now();
  const set = (patch: Partial<Filters>) => setF((x) => ({ ...x, ...patch }));

  const moduleName = useMemo(() => new Map(modules.map((m) => [m.id, m.code ? `${m.code} ${m.name}` : m.name])), [modules]);
  const sheetsByResource = useMemo(() => {
    const m = new Map<string, ProblemSheet[]>();
    for (const s of sheets) if (s.resourceId) m.set(s.resourceId, [...(m.get(s.resourceId) ?? []), s]);
    return m;
  }, [sheets]);
  const fresh = useMemo(() => newIds(all, now), [all]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = useMemo(() => all.filter((r) => !r.hidden), [all]);
  const shown = useMemo(
    () => all.filter((r) => matchesFilters(r, f, { hideSolutions: prefs.hideSolutions, moduleName: r.moduleId ? moduleName.get(r.moduleId) : undefined })),
    [all, f, prefs.hideSolutions, moduleName],
  );
  const groups = useMemo(() => groupLibrary(shown, modules, courses), [shown, modules, courses]);
  // Unfiltered groups: header totals (visible items) and what "Clear" removes (every cached item of the group).
  const totals = useMemo(() => new Map(groupLibrary(visible, modules, courses).map((g) => [g.key, g])), [visible, modules, courses]);
  const cachedIdsByGroup = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const g of groupLibrary(all, modules, courses)) m.set(g.key, g.sections.flatMap((x) => x.items).filter((r) => r.cached).map((r) => r.id));
    return m;
  }, [all, modules, courses]);
  const weeks = useMemo(() => weekOptions(visible), [visible]);
  const hiddenCount = all.length - visible.length;
  const hiddenSolutions = prefs.hideSolutions && !f.showSolutions ? visible.filter((r) => r.kind === 'solutions').length : 0;
  const offlineCount = visible.filter((r) => r.cached).length;
  const hasUnlinked = visible.some((r) => !r.moduleId);
  const filtered = !!(f.q || f.moduleId || f.kind || f.week || f.offline !== 'all');
  const counts = useMemo(() => {
    const base = all.filter((r) => matchesFilters(r, { ...f, offline: 'all' }, { hideSolutions: prefs.hideSolutions, moduleName: r.moduleId ? moduleName.get(r.moduleId) : undefined }));
    return {
      all: base.length,
      available: base.filter((r) => r.cached && !r.cached.stale).length,
      stale: base.filter((r) => r.cached?.stale).length,
      'not-cached': base.filter((r) => !r.cached).length,
    } as Record<OfflineFilter, number>;
  }, [all, f, prefs.hideSolutions, moduleName]);
  const viewing = routeId ? all.find((r) => r.id === routeId) : undefined;
  const viewingSheet = viewing?.kind === 'sheet' ? sheets.find((x) => x.resourceId === viewing.id) : undefined;
  const full = status.usage.bytes >= cap || !!status.autoCache.full;
  const autoMods = useMemo(() => autoCachedModules(), [rawPrefs, modules]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (routeId && status.loaded && !viewing) {
      toast('That item is no longer in your library.');
      navigate('library');
    }
  }, [routeId, status.loaded, viewing]);

  /* ---------------- actions ---------------- */

  const download = useCallback((r: LibraryItem, force = false) => {
    cacheResource(r.id, { force })
      .then(() => toast(`Saved offline: ${r.title}`))
      .catch((e: Error & { reason?: string }) => {
        if (e.reason === 'aborted') return;
        toast(e.message, r.url ? { label: 'Open on Moodle', run: () => openExternal(r.url, 'moodle') } : undefined, 6000);
      });
  }, []);

  const openResource = (r: LibraryItem) => {
    const local = r.id.startsWith('local:');
    if (r.cached || local || isDownloadable(r)) openInLibrary(r.id);
    else openExternal(r.url, 'moodle');
  };

  const actions: RowActions = useMemo(
    () => ({
      open: openResource,
      download,
      cancel: (r) => cancelDownload(r.id),
      remove: (r) => {
        const local = r.id.startsWith('local:');
        if (local) {
          setDialog({
            type: 'confirm',
            title: 'Delete imported PDF?',
            body: `"${r.title}" is removed from Catch-up. The file on your computer is not touched.`,
            confirm: 'Delete',
            run: () => void removeCached(r.id).then(() => toast('Deleted.')),
          });
        } else void removeCached(r.id).then(() => toast('Offline copy removed. It stays listed and opens from Moodle.'));
      },
      edit: (r) => setDialog({ type: 'edit', id: r.id }),
      link: (r) => setDialog({ type: 'link', id: r.id }),
      openSheet,
      openMain: (r, linked) => {
        const t = rowTarget(r, linked, getSheetOpenMode());
        if (t.to === 'sheet') openSheet(t.sheetId);
        else openResource(r);
      },
      openOriginal: (r) => openExternal(r.url, 'moodle'),
      saveCopy: (r) => void saveCopyToDisk(r.id),
      addAgain: (r) => {
        again.current = r;
        againInput.current?.click();
      },
      checkUpdate: (r) =>
        void checkForUpdates([r.id]).then((res) =>
          toast(res.updated ? 'Downloaded the new version. The old one is kept.' : res.failed ? (res.signedOut ? 'Moodle needs you to sign in first.' : 'Could not check right now.') : 'Already the latest version.'),
        ),
      toggleHidden: (r) => {
        editResource(r.id, { hidden: r.hidden ? undefined : true });
        if (!r.hidden) toast('Hidden from the library.', { label: 'Undo', run: () => editResource(r.id, { hidden: undefined }) });
      },
    }),
    [download],
  );

  const importFiles = async (list: FileList | File[]) => {
    const moduleId = f.moduleId && f.moduleId !== '__none' ? f.moduleId : undefined;
    const saved = new Set(getLibrary({ includeHidden: true }).filter((r) => r.cached).map((r) => r.id));
    const added: LibraryItem[] = [];
    const here: LibraryItem[] = [];
    const failed: { name: string; why: string }[] = [];
    for (const file of [...list]) {
      try {
        if (!isPdfFile(file)) throw new Error('not a PDF');
        const r = await importLocalPdf(file, { moduleId });
        (saved.has(r.id) ? here : added).push(r);
        saved.add(r.id);
      } catch (e) {
        failed.push({ name: file.name, why: whyNot(e) });
      }
    }
    const { text, open } = importMessage(added, here, failed, (id) => modules.find((x) => x.id === id)?.name);
    toast(text, open ? { label: 'Open', run: () => openInLibrary(open) } : undefined, failed.length || here.length ? 9000 : undefined);
  };

  const pickAgain = async (file: File) => {
    const want = again.current;
    if (!want) return;
    try {
      const r = await importLocalPdf(file, { moduleId: want.moduleId });
      toast(r.id === want.id ? `${want.title} is back.` : `This is not the same file as before, so it was added next to ${want.title}.`, { label: 'Open', run: () => openInLibrary(r.id) }, 8000);
    } catch (e) {
      toast(whyNot(e) === NO_ROOM ? `${file.name} was not added: ${NO_ROOM}.` : (e as Error).message);
    }
  };

  const confirmClear = (g?: ModuleGroup) => {
    const ids = g ? cachedIdsByGroup.get(g.key) ?? [] : undefined;
    const bytes = g ? all.filter((r) => r.cached && ids!.includes(r.id)).reduce((a, r) => a + (r.cached?.size ?? 0), 0) : status.usage.bytes;
    const n = ids ? ids.length : status.usage.count;
    const own = all.filter((r) => r.cached && r.id.startsWith('local:') && (!ids || ids.includes(r.id))).length;
    if (ids && !ids.length) return;
    const autoOn = g?.moduleId ? autoMods.has(g.moduleId) : !g && autoMods.size > 0;
    setDialog({
      type: 'confirm',
      title: g ? `Clear offline copies for ${g.title}?` : 'Clear all offline copies?',
      body: `${n} saved file${n === 1 ? '' : 's'} (${formatBytes(bytes)}) will be removed from this computer. Moodle items stay listed and can be downloaded again.${ownPdfsGone(own)}${autoOn ? ' Automatic downloads save Moodle PDFs again after the next sync unless you turn them off in Settings.' : ''}`,
      confirm: 'Clear',
      run: () => void clearCached(ids ? { ids } : {}).then((k) => toast(`Cleared ${k} offline cop${k === 1 ? 'y' : 'ies'}.`)),
    });
  };

  const downloadGroup = (g: ModuleGroup) => {
    const ids = g.sections.flatMap((s) => s.items).filter((r) => !r.cached && isDownloadable(r) && !r.removed && !r.id.startsWith('local:')).map((r) => r.id);
    if (!ids.length) {
      toast('Everything here that can be saved is already offline.');
      return;
    }
    toast(`Saving ${ids.length} file${ids.length === 1 ? '' : 's'} offline...`);
    void cacheMany(ids).then((res) =>
      toast(
        res.stopped === 'signed-out'
          ? 'Stopped: Moodle needs you to sign in.'
          : res.stopped === 'offline'
            ? 'Stopped: you are offline.'
            : res.stopped === 'cache-full'
              ? 'Stopped: offline storage is full.'
              : `Saved ${res.saved} offline${res.failed ? `; ${res.failed} could not be saved` : ''}.`,
      ),
    );
  };

  /* ---------------- drag and drop ---------------- */

  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  const dnd = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDragging(true);
    },
    onDragOver: (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    },
    onDragLeave: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      void importFiles(e.dataTransfer.files);
    },
  };

  /* ---------------- render ---------------- */

  // Without Moodle there is nothing to sync: the Library is then for your own PDFs.
  const s = site.moodle ? status : { ...status, available: false };
  const moodleState = s.moodle.state;
  const syncing = s.syncing || moodleState === 'syncing';
  const editing = dialog && dialog.type !== 'confirm' ? all.find((r) => r.id === dialog.id) : undefined;

  return (
    <div className="relative mx-auto w-full max-w-[1280px] px-4 py-6 md:px-8 md:py-8" {...dnd}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {/* The app header already shows "Library"; keep the heading for screen readers only. */}
          <h1 className="sr-only">Library</h1>
          <p className="text-sm text-ink-3" aria-live="polite">
            {statusLine(s, visible.length, offlineCount, now)}
          </p>
          <DiscoveryStatus className="mt-0.5" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void importFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={againInput}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.[0]) void pickAgain(e.target.files[0]);
              e.target.value = '';
            }}
          />
          <button type="button" className="btn" onClick={() => fileInput.current?.click()} title="Add PDFs from your computer (or drop them on this page)">
            <FileUp size={14} strokeWidth={1.75} /> Import PDF
          </button>
          {s.available && offlineCount > 0 && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() =>
                void checkForUpdates().then((res) =>
                  toast(
                    res.signedOut
                      ? 'Moodle needs you to sign in before files can be checked.'
                      : res.updated
                        ? `${res.updated} file${res.updated === 1 ? '' : 's'} had a new version. Old versions are kept.`
                        : `Checked ${res.checked} file${res.checked === 1 ? '' : 's'}: all up to date.`,
                  ),
                )
              }
            >
              <RefreshCw size={14} strokeWidth={1.75} /> Check for updates
            </button>
          )}
          {s.available && (
            <button type="button" className="btn-primary" disabled={syncing} onClick={() => void syncLibraryNow()}>
              {syncing ? <LoaderCircle size={14} strokeWidth={2} className="animate-spin" /> : <RefreshCw size={14} strokeWidth={2} />}
              {syncing ? 'Syncing' : 'Sync now'}
            </button>
          )}
        </div>
      </div>

      {!status.available && (
        <Banner tone="info">
          Moodle sync and automatic downloads run in the Catch-up extension app. Open its dashboard from the toolbar icon to read your courses.
        </Banner>
      )}
      {s.available && moodleState === 'signed-out' && (
        <Banner
          tone="warn"
          actions={
            <>
              <button type="button" className="btn !h-9" onClick={() => void signInMoodle()}>
                Sign in to Moodle
              </button>
              <button type="button" className="btn-ghost !h-9" onClick={() => void syncLibraryNow()}>
                Try again
              </button>
            </>
          }
        >
          {s.moodle.message || 'Moodle needs you to sign in.'} Saved PDFs still open.
        </Banner>
      )}
      {s.available && moodleState === 'error' && (
        <Banner
          tone="warn"
          actions={
            <button type="button" className="btn-ghost !h-9" onClick={() => void syncLibraryNow()}>
              Try again
            </button>
          }
        >
          Moodle didn't sync last time. Your saved files are all here.
        </Banner>
      )}
      {s.available && failedCount > 0 && !s.autoCache.running && moodleState !== 'signed-out' && (
        <Banner
          tone="warn"
          actions={
            <>
              <button type="button" className="btn !h-9" onClick={() => void retryFailedDownloads()}>
                Retry failed downloads
              </button>
              <button
                type="button"
                className="btn-ghost !h-9"
                onClick={() => void copyDownloadReport().then(() => toast('Download report copied. It has no names, links or IDs.'))}
              >
                Copy download report
              </button>
            </>
          }
        >
          {failedCount} PDF{failedCount === 1 ? '' : 's'} couldn't be saved. The reason is shown on each one.
        </Banner>
      )}
      {s.available && moodleState === 'offline' && <Banner tone="info">You are offline. Saved PDFs still open; Catch-up syncs again when you are back online.</Banner>}
      {s.available && full && (
        <Banner
          tone="warn"
          actions={
            <>
              <button type="button" className="btn !h-9" onClick={() => navigate('settings')}>
                <Settings2 size={14} strokeWidth={1.75} /> Settings
              </button>
            </>
          }
        >
          Offline storage is full ({formatBytes(s.usage.bytes)} of {formatBytes(cap)}). New PDFs are not being saved. Raise the limit or clear a module below.
        </Banner>
      )}

      {all.length > 0 && (
        <div className="mb-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[200px] flex-1 sm:max-w-[300px]">
              <Search size={14} strokeWidth={1.75} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
              <input className="input w-full !pl-8" placeholder="Search titles, files, weeks" value={f.q} onChange={(e) => set({ q: e.target.value })} aria-label="Search the library" />
            </label>
            <select aria-label="Filter by type" className="input !h-8 max-w-[150px]" value={f.kind} onChange={(e) => set({ kind: e.target.value as Filters['kind'] })}>
              <option value="">All types</option>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
            {weeks.length > 0 && (
              <select aria-label="Filter by week" className="input !h-8 max-w-[120px]" value={f.week} onChange={(e) => set({ week: e.target.value })}>
                <option value="">All weeks</option>
                {weeks.map((w) => (
                  <option key={w} value={String(w)}>
                    Week {w}
                  </option>
                ))}
              </select>
            )}
            <Segmented
              size="sm"
              value={f.offline}
              onChange={(v) => set({ offline: v as OfflineFilter })}
              options={[
                { value: 'all', label: 'All' },
                { value: 'available', label: `Offline ${counts.available}` },
                { value: 'not-cached', label: `Not saved ${counts['not-cached']}` },
                ...(counts.stale ? [{ value: 'stale', label: `Update ready ${counts.stale}` }] : []),
              ]}
            />
            <div className="ml-auto flex items-center gap-3 text-xs text-ink-3">
              {prefs.hideSolutions && (
                <label className="flex items-center gap-1.5" title="Solutions are hidden until you ask (Settings, Library)">
                  <input type="checkbox" className="h-3.5 w-3.5 accent-accent" checked={f.showSolutions} onChange={(e) => set({ showSolutions: e.target.checked })} />
                  Show solutions{hiddenSolutions ? ` (${hiddenSolutions})` : ''}
                </label>
              )}
              {hiddenCount > 0 && (
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" className="h-3.5 w-3.5 accent-accent" checked={f.showHidden} onChange={(e) => set({ showHidden: e.target.checked })} />
                  Hidden ({hiddenCount})
                </label>
              )}
            </div>
          </div>
          {(modules.length > 1 || hasUnlinked) && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by module">
              <button type="button" className={`chip ${!f.moduleId ? 'chip-on' : ''}`} onClick={() => set({ moduleId: '' })}>
                All modules
              </button>
              {modules
                .filter((m) => !m.archived && visible.some((r) => r.moduleId === m.id))
                .map((m) => (
                  <button key={m.id} type="button" className={`chip gap-1.5 ${f.moduleId === m.id ? 'chip-on' : ''}`} onClick={() => set({ moduleId: f.moduleId === m.id ? '' : m.id })}>
                    <ModuleDot color={m.color} size={7} />
                    {m.code ?? m.name}
                  </button>
                ))}
              {hasUnlinked && (
                <button type="button" className={`chip ${f.moduleId === '__none' ? 'chip-on' : ''}`} onClick={() => set({ moduleId: f.moduleId === '__none' ? '' : '__none' })}>
                  Not linked
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {groups.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Library size={28} strokeWidth={1.5} />}
            title={all.length ? 'Nothing matches these filters' : s.available ? (s.lastSyncedAt ? 'No resources found on your Moodle courses' : 'Your Moodle library appears here') : 'No PDFs yet'}
            body={
              all.length
                ? hiddenSolutions && f.kind === ''
                  ? 'Solutions are hidden. Tick "Show solutions" to list them.'
                  : 'Try another search or clear the filters.'
                : s.available
                  ? s.lastSyncedAt
                    ? 'The last sync found no files on your current Moodle courses. If that looks wrong, export diagnostics in Settings, Library.'
                    : 'Catch-up reads your Moodle course pages in the background (no tabs open) and saves the PDFs so they open offline. Sign in to Moodle in this browser, then sync.'
                  : 'Import PDFs from your computer, or drop them on this page. They are stored in this browser and open offline.'
            }
            action={
              all.length ? (
                <button type="button" className="btn" onClick={() => setF((x) => ({ ...EMPTY_FILTERS, showHidden: x.showHidden }))}>
                  Clear filters
                </button>
              ) : s.available ? (
                <button type="button" className="btn-primary" disabled={syncing} onClick={() => void syncLibraryNow()}>
                  {syncing ? 'Syncing' : 'Sync now'}
                </button>
              ) : (
                <span className="flex flex-wrap items-center justify-center gap-2">
                  <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
                    <FileUp size={14} strokeWidth={1.75} /> Import PDF
                  </button>
                  {status.available && (
                    <button type="button" className="btn-ghost" title="Saves the PDFs on your course pages here" onClick={() => signIn('moodle')}>
                      Connect Moodle (Warwick)
                    </button>
                  )}
                </span>
              )
            }
          />
        </div>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => {
            const open = !collapsed.includes(g.key) || filtered;
            const t = totals.get(g.key) ?? g;
            const canSave = s.available && g.sections.some((x) => x.items.some((r) => !r.cached && isDownloadable(r) && !r.removed && !r.id.startsWith('local:')));
            return (
              <section key={g.key} className="card" aria-label={g.title}>
                <header className="flex items-center gap-3 px-4 py-2.5">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    aria-expanded={open}
                    onClick={() =>
                      setCollapsed((c) => (c.includes(g.key) ? c.filter((k) => k !== g.key) : [...c, g.key]))
                    }
                  >
                    <ChevronDown size={14} strokeWidth={1.75} className={`shrink-0 text-ink-3 transition-transform ${open ? '' : '-rotate-90'}`} />
                    {g.color && <ModuleDot color={g.color} size={9} />}
                    <span className="truncate text-base font-medium text-ink">{g.title}</span>
                    {g.subtitle && <span className="shrink-0 text-xs text-ink-3">{g.subtitle}</span>}
                  </button>
                  <span className="num hidden shrink-0 text-xs text-ink-3 lg:inline">
                    {t.count !== g.count ? `${g.count} of ${t.count}` : t.count} item{t.count === 1 ? '' : 's'} · {t.offline} offline{t.bytes ? ` · ${formatBytes(t.bytes)}` : ''}
                    {g.moduleId && s.available && !autoMods.has(g.moduleId) ? ' · auto-download off' : ''}
                  </span>
                  {g.moduleId && nextOpenSheet(sheets, g.moduleId) && (
                    <button type="button" className="btn !h-9 shrink-0" onClick={() => openSheet(nextOpenSheet(sheets, g.moduleId)!.id)} title={`Open ${nextOpenSheet(sheets, g.moduleId)!.title} and start the timer`}>
                      <Timer size={16} strokeWidth={1.75} /> Work through
                    </button>
                  )}
                  {canSave && (
                    <button type="button" className="btn-ghost !h-9 shrink-0" onClick={() => downloadGroup(g)}>
                      Save all offline
                    </button>
                  )}
                  {(cachedIdsByGroup.get(g.key)?.length ?? 0) > 0 && (
                    <button type="button" className="btn-ghost !h-9 shrink-0" onClick={() => confirmClear(g)} title="Remove this module's offline copies">
                      Clear
                    </button>
                  )}
                </header>
                {open && (
                  <div className="border-t border-line/60">
                    {g.sections.map((sec) => (
                      <div key={sec.key}>
                        <div className="flex items-center gap-2 bg-raised/30 px-4 pb-1 pt-2.5">
                          <span className="label truncate">{sec.title}</span>
                          <span className="text-xs text-ink-4">{sec.items.length}</span>
                        </div>
                        <ul className="divide-y divide-line/40">
                          {sec.items.map((r) => (
                            <ResourceRow
                              key={r.id}
                              r={r}
                              sheets={sheetsByResource.get(r.id)}
                              progress={s.downloads[r.id]}
                              isNew={fresh.has(r.id)}
                              canDownload={s.available}
                              now={now}
                              actions={actions}
                            />
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {(s.usage.count > 0 || s.available) && all.length > 0 && (
        <div className="card mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <div className="min-w-[220px] flex-1">
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="text-ink-2">Offline storage</span>
              <span className="num text-ink-3">
                {formatBytes(s.usage.bytes)} of {formatBytes(cap)} · {s.usage.count} file{s.usage.count === 1 ? '' : 's'}
              </span>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line">
              <div className={`h-full rounded-full ${full ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${Math.min(100, (s.usage.bytes / cap) * 100)}%` }} />
            </div>
          </div>
          <div className="text-xs text-ink-3">
            {s.available ? (autoMods.size ? `New PDFs are saved automatically for ${autoMods.size} module${autoMods.size === 1 ? '' : 's'}.` : 'Automatic downloads are off.') : 'Stored in this browser only.'}
          </div>
          <div className="flex items-center gap-1">
            <button type="button" className="btn-ghost !h-9" onClick={() => navigate('settings')}>
              Settings
            </button>
            {offlineCount > 0 && (
              <button type="button" className="btn-ghost !h-9 text-bad" onClick={() => confirmClear()}>
                Clear all
              </button>
            )}
          </div>
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center lc-scrim">
          <div className="rounded-lg border-2 border-dashed border-accent/70 bg-overlay/90 px-10 py-8 text-center">
            <FileUp size={26} strokeWidth={1.5} className="mx-auto mb-2 text-accent" />
            <div className="text-base font-medium text-ink">Drop PDFs to add them to your library</div>
            <div className="mt-1 text-sm text-ink-3">{f.moduleId && f.moduleId !== '__none' ? `They go under ${moduleName.get(f.moduleId)}.` : 'Set their module afterwards with Edit details.'}</div>
          </div>
        </div>
      )}

      {viewing && <ViewerModal key={viewing.id} resource={viewing} initialPage={initialPage} onClose={() => closeToPrevious(() => navigate('library'))} onStartSheet={viewingSheet ? () => openSheet(viewingSheet.id) : undefined} />}
      {dialog?.type === 'edit' && editing && <EditModal resource={editing} onClose={() => setDialog(null)} />}
      {dialog?.type === 'link' && editing && <LinkModal resource={editing} onClose={() => setDialog(null)} />}
      {dialog?.type === 'confirm' && <ConfirmModal title={dialog.title} body={dialog.body} confirm={dialog.confirm} onConfirm={dialog.run} onClose={() => setDialog(null)} />}
    </div>
  );
}
