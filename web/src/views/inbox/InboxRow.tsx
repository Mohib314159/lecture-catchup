import { AlertTriangle, CalendarClock, Check, ExternalLink, FileText, FileX, ListPlus, ListChecks, RefreshCw, Undo2, Video, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { InboxItem, InboxKind } from '@core/inbox';
import { ModuleDot } from '../../components/ui';
import { shortTitle, chipsFor, dateText, KIND_LABEL, SOURCE_LABEL } from './present';

const ICON: Record<InboxKind, LucideIcon> = {
  recording: Video,
  deadline: CalendarClock,
  resource: FileText,
  changed: RefreshCw,
  removed: FileX,
  risk: AlertTriangle,
};

export interface RowProps {
  item: InboxItem;
  color?: string;
  moduleName?: string;
  now: number;
  onOpen: (i: InboxItem) => void;
  onSeen: (i: InboxItem) => void;
  onDismiss: (i: InboxItem) => void;
  onRestore: (i: InboxItem) => void;
  onAdd: (i: InboxItem) => void;
  onOpenPlan: (i: InboxItem) => void;
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="btn-ghost !h-7 !w-7 !justify-center !px-0" aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

export function InboxRow({ item, color, moduleName, now, onOpen, onSeen, onDismiss, onRestore, onAdd, onOpenPlan }: RowProps) {
  const Icon = ICON[item.kind];
  const unread = item.status === 'new' || item.status === 'unread';
  const dismissed = item.status === 'dismissed';
  const chips = chipsFor(item);
  const date = dateText(item, now);
  const risky = item.urgent && !dismissed;
  const edge = item.dueStatus === 'overdue' || item.severity === 'urgent' ? 'rgb(var(--c-bad))' : item.urgent ? 'rgb(var(--c-warn))' : 'transparent';
  const openable = !!item.url;

  return (
    <li
      className={`group relative grid grid-cols-[10px_28px_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5 ${dismissed ? 'opacity-60' : ''}`}
      style={risky ? { boxShadow: `inset 2px 0 0 ${edge}`, background: `color-mix(in srgb, ${edge} 5%, transparent)` } : undefined}
    >
      <span aria-label={unread ? 'Unread' : undefined} className={`h-1.5 w-1.5 rounded-full ${unread ? 'bg-accent' : 'bg-transparent'}`} />
      <span className="flex h-7 w-7 items-center justify-center rounded-sm bg-raised text-ink-2" title={KIND_LABEL[item.kind]}>
        <Icon size={15} strokeWidth={1.75} />
      </span>

      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          {color && <ModuleDot color={color} size={8} />}
          <button
            type="button"
            disabled={!openable}
            title={item.title}
            onClick={() => onOpen(item)}
            className={`min-w-0 truncate text-left text-base ${unread ? 'font-semibold text-ink' : 'text-ink-2'} ${openable ? 'hover:text-ink hover:underline decoration-line-strong underline-offset-2' : 'cursor-default'}`}
          >
            {shortTitle(item)}
          </button>
          {chips.map((c) => (
            <span key={c.label} className="pill shrink-0" style={{ ['--tint' as string]: c.tint }}>
              {c.label}
            </span>
          ))}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-ink-3">
          <span className="truncate">{moduleName ? `${moduleName} · ` : ''}{SOURCE_LABEL[item.source]}</span>
          <span aria-hidden>·</span>
          <span className="truncate">{item.detail}</span>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <div className="w-[150px] shrink-0 whitespace-nowrap text-right num">
          <div className={`text-xs ${item.dueStatus === 'overdue' ? 'text-bad' : 'text-ink-2'}`}>{date.main}</div>
          {date.sub && <div className="text-2xs text-ink-3">{date.sub}</div>}
        </div>
        <div className="flex w-[148px] items-center justify-end gap-0.5">
          {dismissed ? (
            <button type="button" className="btn-ghost !h-7" onClick={() => onRestore(item)}>
              <Undo2 size={14} strokeWidth={1.75} /> Restore
            </button>
          ) : (
            <>
              {item.canAddToPlan ? (
                <button type="button" className="btn !h-7 !px-2 whitespace-nowrap" onClick={() => onAdd(item)} title="Add to your plan">
                  <ListPlus size={14} strokeWidth={1.75} /> Plan
                </button>
              ) : item.inPlan && (item.sheetId || item.lectureId) ? (
                <button type="button" className="btn-ghost !h-7 !px-2 whitespace-nowrap text-good" onClick={() => onOpenPlan(item)} title="Already in your plan. Open it.">
                  <ListChecks size={14} strokeWidth={1.75} /> In plan
                </button>
              ) : null}
              {openable && (
                <IconBtn label="Open original" onClick={() => onOpen(item)}>
                  <ExternalLink size={14} strokeWidth={1.75} />
                </IconBtn>
              )}
              {unread && (
                <IconBtn label="Mark as read" onClick={() => onSeen(item)}>
                  <Check size={14} strokeWidth={1.75} />
                </IconBtn>
              )}
              <IconBtn label="Dismiss" onClick={() => onDismiss(item)}>
                <X size={14} strokeWidth={1.75} />
              </IconBtn>
            </>
          )}
        </div>
      </div>
    </li>
  );
}
