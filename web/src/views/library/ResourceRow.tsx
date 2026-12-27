import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  ClipboardList,
  CloudDownload,
  Download,
  Ellipsis,
  Eye,
  EyeOff,
  ExternalLink,
  File as FileIcon,
  FileCheck2,
  FileText,
  FileUp,
  Folder,
  Link2,
  ListChecks,
  Pencil,
  Presentation,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { ProblemSheet, ResourceKind } from '@core';
import { isDownloadable, offlineStatus, type LibraryItem } from '@core/library';
import { useDownloadFailure, type DownloadProgress } from '../../state/library';
import { DownloadBar } from './dialogs';
import { formatBytes, formatLabel, KIND_LABEL, relativeDay } from './present';

const KIND_ICON: Record<ResourceKind, LucideIcon> = {
  sheet: ClipboardList,
  solutions: FileCheck2,
  notes: BookOpen,
  slides: Presentation,
  handout: FileText,
  other: FileIcon,
};

function iconFor(r: LibraryItem): LucideIcon {
  if (r.modType === 'url' || r.modType === 'lti') return Link2;
  if (r.modType === 'quiz') return ListChecks;
  if (r.modType === 'folder' && !r.fileUrl) return Folder;
  return KIND_ICON[r.kind];
}

export interface RowActions {
  open: (r: LibraryItem) => void;
  download: (r: LibraryItem, force?: boolean) => void;
  cancel: (r: LibraryItem) => void;
  remove: (r: LibraryItem) => void;
  edit: (r: LibraryItem) => void;
  link: (r: LibraryItem) => void;
  openSheet: (sheetId: string) => void;
  /** Title click: the sheet workspace for a linked problem sheet (per the device setting), else the viewer. */
  openMain: (r: LibraryItem, linked?: ProblemSheet) => void;
  openOriginal: (r: LibraryItem) => void;
  saveCopy: (r: LibraryItem) => void;
  /** A PDF added by hand whose file is not in this browser: pick the same file again. */
  addAgain: (r: LibraryItem) => void;
  checkUpdate: (r: LibraryItem) => void;
  toggleHidden: (r: LibraryItem) => void;
}

interface MenuItem {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  danger?: boolean;
}

/** Small overflow menu, rendered in a portal so cards never clip it. */
function RowMenu({ label, items }: { label: string; items: (MenuItem | false | undefined)[] }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number }>({ right: 0 });
  const list = items.filter(Boolean) as MenuItem[];

  const place = () => {
    if (!btn.current) return false;
    const r = btn.current.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return false;
    const right = Math.max(8, window.innerWidth - r.right);
    const h = list.length * 32 + 12;
    setPos(r.bottom + h + 8 > window.innerHeight ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
    return true;
  };

  useLayoutEffect(() => {
    if (open) place();
  }, [open, list.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        btn.current?.focus();
      }
    };
    // Follow the button while the page scrolls; close once it leaves the window.
    const onScroll = () => {
      if (!place()) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    requestAnimationFrame(() => menu.current?.querySelector<HTMLElement>('button')?.focus());
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className="btn-ghost !h-9 !w-9 !justify-center !px-0"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Ellipsis size={15} strokeWidth={1.75} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            className="fixed z-50 min-w-[200px] rounded-md border border-line bg-overlay p-1 shadow-pop"
            style={pos}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              e.preventDefault();
              const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
              const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
              buttons[(i + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
            }}
          >
            {list.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={`flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm outline-none hover:bg-raised focus:bg-raised ${it.danger ? 'text-bad' : 'text-ink-2 hover:text-ink'}`}
                onClick={() => {
                  setOpen(false);
                  it.onClick();
                }}
              >
                <it.icon size={14} strokeWidth={1.75} /> {it.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

function IconBtn({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className="btn-ghost !h-9 !w-9 !justify-center !px-0" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

export interface ResourceRowProps {
  r: LibraryItem;
  sheets?: ProblemSheet[];
  progress?: DownloadProgress;
  isNew: boolean;
  canDownload: boolean;
  now: number;
  actions: RowActions;
}

function RowImpl({ r, sheets, progress, isNew, canDownload, now, actions }: ResourceRowProps) {
  const Icon = iconFor(r);
  const local = r.id.startsWith('local:');
  const status = offlineStatus(r);
  const downloadable = isDownloadable(r) && !local;
  const missing = local && !r.cached;
  const hasOriginal = !!r.url && !local;
  const linked = sheets?.[0];
  const failure = useDownloadFailure(r.cached ? undefined : r.id);
  const meta = [
    KIND_LABEL[r.kind],
    formatLabel(r),
    r.cached ? formatBytes(r.cached.size) : undefined,
    local ? `added ${relativeDay(r.firstSeenAt, now)}` : r.removed ? `last seen ${relativeDay(r.lastSeenAt, now)}` : `seen ${relativeDay(r.lastSeenAt, now)}`,
  ].filter(Boolean);

  return (
    <li className={`group grid grid-cols-[32px_minmax(0,1fr)_100px_minmax(0,120px)_112px] items-center gap-x-3 px-4 py-2.5 xl:grid-cols-[32px_minmax(0,1fr)_118px_minmax(0,176px)_112px] ${r.hidden ? 'opacity-55' : ''}`} data-resource-id={r.id}>
      <span className="flex h-8 w-8 items-center justify-center rounded-sm bg-raised text-ink-2" title={KIND_LABEL[r.kind]}>
        <Icon size={15} strokeWidth={1.75} />
      </span>

      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => actions.openMain(r, linked)}
            className={`line-clamp-2 min-w-0 break-words text-left text-base hover:text-ink hover:underline decoration-line-strong underline-offset-2 ${r.removed ? 'text-ink-3 line-through decoration-ink-4' : 'text-ink'}`}
            title={r.fileName && r.fileName !== r.title ? `${r.title} (${r.fileName})` : r.title}
          >
            {r.title}
          </button>
          {isNew && (
            <span className="pill shrink-0" style={{ ['--tint' as string]: 'rgb(var(--c-accent))' }}>
              New
            </span>
          )}
          {r.removed && (
            <span className="pill shrink-0" style={{ ['--tint' as string]: 'rgb(var(--c-ink-3))' }} title="No longer on the Moodle page">
              Removed from Moodle
            </span>
          )}
          {r.completion === 'complete' && (
            <span className="pill shrink-0" style={{ ['--tint' as string]: 'rgb(var(--c-good))' }} title="Marked done on Moodle">
              Done
            </span>
          )}
          {r.hidden && <span className="shrink-0 text-xs text-ink-3">Hidden</span>}
        </div>
        <div className="mt-0.5 truncate text-xs text-ink-3">{meta.join(' · ')}</div>
        {failure && !progress && (
          <div className="mt-0.5 truncate text-xs text-warn" title={failure.detail}>
            Couldn't save: {failure.detail || 'download failed'}
          </div>
        )}
      </div>

      <div className="min-w-0 text-xs">
        {progress ? (
          <div className="flex items-center gap-1.5">
            <DownloadBar loaded={progress.loaded} total={progress.total} className="flex-1" />
            <button type="button" className="text-ink-3 hover:text-ink" aria-label="Cancel download" title="Cancel download" onClick={() => actions.cancel(r)}>
              <X size={13} strokeWidth={1.75} />
            </button>
          </div>
        ) : status === 'available' ? (
          <span className="inline-flex items-center gap-1.5 text-ink-2" title={r.cached ? `Saved ${relativeDay(r.cached.cachedAt, now)}` : undefined}>
            <span className="h-1.5 w-1.5 rounded-full bg-good" /> Offline
          </span>
        ) : status === 'stale' ? (
          <span className="inline-flex items-center gap-1.5 text-warn" title="Moodle has a newer version. The saved copy still opens.">
            <span className="h-1.5 w-1.5 rounded-full bg-warn" /> Update ready
          </span>
        ) : downloadable ? (
          <span className="inline-flex items-center gap-1.5 text-ink-3">
            <span className="h-1.5 w-1.5 rounded-full border border-ink-4" /> Not saved
          </span>
        ) : missing ? (
          <span className="inline-flex items-center gap-1.5 text-warn" title="You added this PDF yourself, and its file is not in this browser. Add the same file again.">
            <span className="h-1.5 w-1.5 rounded-full bg-warn" /> File missing
          </span>
        ) : (
          <span className="text-ink-4">Online only</span>
        )}
      </div>

      <div className="min-w-0">
        {linked ? (
          <button
            type="button"
            className="flex h-9 min-w-0 max-w-full items-center gap-1.5 truncate text-left text-[13px] text-ink-2 hover:text-ink"
            onClick={() => actions.openSheet(linked.id)}
            title={`${linked.resourceLink === 'manual' ? 'Linked by you' : 'Linked automatically'}: ${sheets!.map((s) => s.title).join(', ')}`}
          >
            <Link2 size={12} strokeWidth={1.75} className="shrink-0 text-ink-3" />
            <span className="truncate">{linked.title}</span>
            {sheets!.length > 1 && <span className="shrink-0 text-ink-3">+{sheets!.length - 1}</span>}
          </button>
        ) : r.kind === 'sheet' && !r.removed ? (
          <button type="button" className="inline-flex h-9 items-center gap-1.5 text-[13px] text-ink-3 hover:text-ink" onClick={() => actions.link(r)}>
            <Link2 size={12} strokeWidth={1.75} /> Link to sheet
          </button>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-0.5">
        {missing ? (
          <IconBtn label="Add the file again" onClick={() => actions.addAgain(r)}>
            <FileUp size={14} strokeWidth={1.75} />
          </IconBtn>
        ) : status !== 'not-cached' || !downloadable ? (
          <IconBtn label={status === 'not-cached' ? 'Open on Moodle' : 'Open'} onClick={() => actions.open(r)}>
            {status === 'not-cached' ? <ExternalLink size={14} strokeWidth={1.75} /> : <Eye size={14} strokeWidth={1.75} />}
          </IconBtn>
        ) : (
          <IconBtn label={canDownload ? 'Download for offline' : 'Open'} onClick={() => (canDownload ? actions.download(r) : actions.open(r))} disabled={!!progress}>
            {canDownload ? <CloudDownload size={14} strokeWidth={1.75} /> : <Eye size={14} strokeWidth={1.75} />}
          </IconBtn>
        )}
        {status === 'stale' && canDownload ? (
          <IconBtn label="Download the new version" onClick={() => actions.download(r, true)} disabled={!!progress}>
            <RefreshCw size={14} strokeWidth={1.75} />
          </IconBtn>
        ) : (
          <span className="h-9 w-9" />
        )}
        <RowMenu
          label="More actions"
          items={[
            status !== 'not-cached' && downloadable && { label: 'Open', icon: Eye, onClick: () => actions.open(r) },
            status === 'not-cached' && downloadable && canDownload && { label: 'Download and open', icon: CloudDownload, onClick: () => actions.open(r) },
            missing && { label: 'Add the file again', icon: FileUp, onClick: () => actions.addAgain(r) },
            hasOriginal && { label: 'Open original on Moodle', icon: ExternalLink, onClick: () => actions.openOriginal(r) },
            !!r.cached && { label: 'Save a copy to this computer', icon: Download, onClick: () => actions.saveCopy(r) },
            !!r.cached && downloadable && canDownload && { label: 'Check for a new version', icon: RefreshCw, onClick: () => actions.checkUpdate(r) },
            { label: 'Edit details', icon: Pencil, onClick: () => actions.edit(r) },
            { label: linked ? 'Change linked sheet' : 'Link to a sheet', icon: Link2, onClick: () => actions.link(r) },
            { label: r.hidden ? 'Show in library' : 'Hide from library', icon: r.hidden ? Eye : EyeOff, onClick: () => actions.toggleHidden(r) },
            (!!r.cached || missing) && { label: local ? 'Delete imported PDF' : 'Remove offline copy', icon: Trash2, onClick: () => actions.remove(r), danger: true },
          ]}
        />
      </div>
    </li>
  );
}

export const ResourceRow = memo(RowImpl);
