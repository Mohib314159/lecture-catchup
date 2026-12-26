/** Presentation helpers for inbox rows: labels, tints and date text. Pure. */
import { toISODate, today as todayFn, type SourceStatus } from '@core';
import type { DueStatus, InboxItem, InboxKind } from '@core/inbox';
import { formatDate, relativeDay } from '../../lib/format';

export type FilterId = 'all' | 'unread' | 'deadlines' | 'recordings' | 'resources' | 'changes';

export const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'deadlines', label: 'Deadlines' },
  { id: 'recordings', label: 'Recordings' },
  { id: 'resources', label: 'Resources' },
  { id: 'changes', label: 'Changes' },
];

export function matchesFilter(i: InboxItem, f: FilterId): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'unread':
      return i.status === 'new' || i.status === 'unread';
    case 'deadlines':
      return i.kind === 'deadline' || i.kind === 'risk';
    case 'recordings':
      return i.kind === 'recording';
    case 'resources':
      return i.kind === 'resource';
    case 'changes':
      return i.kind === 'changed' || i.kind === 'removed' || i.dueStatus === 'changed';
  }
}

export const KIND_LABEL: Record<InboxKind, string> = {
  recording: 'Recording',
  deadline: 'Deadline',
  resource: 'New resource',
  changed: 'Updated file',
  removed: 'Removed',
  risk: 'Deadline risk',
};

export const SOURCE_LABEL = { echo: 'Echo360', moodle: 'Moodle', library: 'Moodle library', planner: 'Planner' } as const;

/** Tints are the design tokens (hex), used through the --tint variable of .pill. */
export const TINT = { accent: 'rgb(var(--c-accent))', good: 'rgb(var(--c-good))', warn: 'rgb(var(--c-warn))', bad: 'rgb(var(--c-bad))', quiet: 'rgb(var(--c-ink-3))' } as const;

export interface Chip {
  label: string;
  tint: string;
}

const DUE_CHIP: Partial<Record<DueStatus, Chip>> = {
  overdue: { label: 'Overdue', tint: TINT.bad },
  changed: { label: 'Date changed', tint: TINT.warn },
  missing: { label: 'No date yet', tint: TINT.quiet },
  estimated: { label: 'Estimated date', tint: TINT.quiet },
  cancelled: { label: 'Cancelled', tint: TINT.quiet },
  confirmed: { label: 'Confirmed date', tint: TINT.quiet },
};

/** Chips for a row, most important first. At most three. */
export function chipsFor(i: InboxItem): Chip[] {
  const out: Chip[] = [];
  if (i.severity && i.risk) {
    out.push(
      i.risk.level === 'overdue'
        ? { label: 'Overdue', tint: TINT.bad }
        : i.severity === 'urgent'
          ? { label: 'Cannot fit', tint: TINT.bad }
          : i.severity === 'high'
            ? { label: 'At risk', tint: TINT.warn }
            : { label: 'Tight', tint: TINT.warn },
    );
  }
  if (i.dueStatus && !(i.dueStatus === 'overdue' && out.length)) {
    const c = DUE_CHIP[i.dueStatus];
    if (c && i.dueStatus !== 'confirmed' && (i.kind === 'deadline' || i.kind === 'risk')) out.push(c);
  }
  if (i.kind === 'changed') out.push({ label: 'Updated', tint: TINT.accent });
  if (i.kind === 'removed') out.push({ label: 'Removed', tint: TINT.quiet });
  if (i.status === 'new' && i.kind !== 'deadline' && i.kind !== 'risk') out.push({ label: 'New', tint: TINT.accent });
  return out.slice(0, 3);
}

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function dayOf(iso: string): string {
  return iso.length <= 10 ? iso : toISODate(new Date(iso));
}

/** 'in 3 days', 'in 5 hours', '2 days ago' for a timestamp relative to now. */
export function fromNow(iso: string, now = Date.now()): string {
  const t = iso.length <= 10 ? new Date(`${iso}T23:59:59`).getTime() : Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const diff = t - now;
  const abs = Math.abs(diff);
  const m = Math.round(abs / 60000);
  const h = Math.round(abs / 3600000);
  const d = Math.round(abs / 86400000);
  const span = m < 60 ? `${Math.max(1, m)} min` : h < 36 ? `${h} hour${h === 1 ? '' : 's'}` : `${d} day${d === 1 ? '' : 's'}`;
  return diff >= 0 ? `in ${span}` : `${span} ago`;
}

/** The date line of a row: 'Due Mon 21 Dec, 12:00' or 'Released Yesterday'. */
export function dateText(i: InboxItem, now = Date.now()): { main: string; sub: string } {
  if (!i.date) return { main: '', sub: '' };
  const day = dayOf(i.date);
  const timed = i.date.length > 10;
  if (i.kind === 'deadline' || i.kind === 'risk') {
    if (i.dueStatus === 'missing') return { main: 'Due date unknown', sub: '' };
    return { main: `Due ${formatDate(day)}${timed ? `, ${timeOf(i.date)}` : ''}`, sub: fromNow(i.date, now) };
  }
  const verb = i.kind === 'changed' ? 'Updated' : i.kind === 'removed' ? 'Last seen' : i.kind === 'recording' ? 'Recorded' : 'Added';
  return { main: `${verb} ${relativeDay(day, todayFn())}`, sub: '' };
}

/** 'Synced 12 min ago' style text for a sync timestamp. */
export function syncedText(at: string | undefined, now = Date.now()): string {
  if (!at) return 'Not synced yet';
  const t = Date.parse(at);
  if (Number.isNaN(t)) return 'Not synced yet';
  if (now - t < 60_000) return 'Synced just now';
  return `Synced ${fromNow(at, now)}`;
}

/** One line per source: what state it is in, or when it was last read. A failed try never counts as a sync. */
export function sourceText(s: SourceStatus | undefined, readAt: string | undefined, now = Date.now()): string {
  switch (s?.state) {
    case 'syncing':
      return 'Syncing now';
    case 'signed-out':
      return 'Sign-in needed';
    case 'offline':
      return "Can't be reached";
    case 'error':
      return "Couldn't be read last time";
    case 'ok':
      return syncedText(s.at ?? readAt, now);
    default:
      return syncedText(readAt, now);
  }
}

/** Moodle calls a deadline "Essay 1 is due"; the date beside it already says so. */
export function shortTitle(i: InboxItem): string {
  if (i.kind !== 'deadline' && i.kind !== 'risk') return i.title;
  return i.title.replace(/\s+(?:is due|closes)$/i, '') || i.title;
}
