import { CheckCheck, ChevronDown, Inbox } from 'lucide-react';
import { useMemo } from 'react';
import type { InboxItem } from '@core/inbox';
import { EmptyState, Segmented } from '../../components/ui';
import { toast } from '../../lib/toast';
import { addToPlan, dismiss, markAllSeen, markSeen, undismiss, useInbox, useSyncTimes } from '../../state/inbox';
import { useAppState } from '../../state/store';
import { useViewState } from '../../state/viewState';
import { navigate } from '../../router';
import { useSiteAccess } from '../../state/siteAccess';
import { openExternal, openLecture, openSheet } from '../../state/workspace';
import { InboxRow } from './InboxRow';
import { FILTERS, matchesFilter, type FilterId } from './present';
import { SourcesPanel } from './SourcesPanel';

export default function InboxView() {
  const items = useInbox();
  const site = useSiteAccess();
  const none = !site.moodle && !site.echo;
  const modules = useAppState((s) => s.modules);
  const sync = useSyncTimes();
  const [filter, setFilter] = useViewState<FilterId>('inbox.filter', 'all');
  const [moduleId, setModuleId] = useViewState('inbox.module', '');
  const [showDismissed, setShowDismissed] = useViewState('inbox.showDismissed', false);
  const now = Date.now();

  const byModule = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);
  const active = useMemo(() => items.filter((i) => i.status !== 'dismissed'), [items]);
  const dismissed = useMemo(() => items.filter((i) => i.status === 'dismissed'), [items]);
  const inModule = (i: InboxItem) => !moduleId || i.moduleId === moduleId;
  const scoped = useMemo(() => active.filter(inModule), [active, moduleId]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => scoped.filter((i) => matchesFilter(i, filter)), [scoped, filter]);
  const unread = active.filter((i) => i.status === 'new' || i.status === 'unread').length;
  const urgent = active.filter((i) => i.urgent).length;
  const counts = Object.fromEntries(FILTERS.map((f) => [f.id, scoped.filter((i) => matchesFilter(i, f.id)).length])) as Record<FilterId, number>;
  // Only a sync that worked counts: a failed try has a time too.
  const hasSynced = [sync.moodle, sync.echo, sync.library].some((s) => s?.state === 'ok');

  const open = (i: InboxItem) => {
    markSeen(i);
    if (i.lectureId) openLecture(i.lectureId);
    else if (i.url) openExternal(i.url, i.source === 'echo' ? 'echo' : 'moodle');
  };
  const onDismiss = (i: InboxItem) => {
    dismiss(i);
    toast('Dismissed. It stays hidden unless it changes.', { label: 'Undo', run: () => undismiss(i) });
  };
  const onAdd = (i: InboxItem) => {
    const id = addToPlan(i);
    if (id) toast('Added to your plan.', { label: 'Open', run: () => openSheet(id) });
    else toast('Link this course to one of your modules first, on the Modules page.');
  };
  const onOpenPlan = (i: InboxItem) => {
    markSeen(i);
    if (i.lectureId) openLecture(i.lectureId);
    else if (i.sheetId) openSheet(i.sheetId);
  };

  const rowProps = (i: InboxItem) => {
    const m = i.moduleId ? byModule.get(i.moduleId) : undefined;
    return { item: i, color: m?.color, moduleName: m?.code ?? m?.name, now, onOpen: open, onSeen: markSeen, onDismiss, onRestore: undismiss, onAdd, onOpenPlan };
  };

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-5 md:px-8 md:py-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl text-ink">Inbox</h1>
          <p className="mt-0.5 text-sm text-ink-3">
            {active.length === 0
              ? 'New recordings, files and deadlines from Echo360 and Moodle.'
              : `${unread} unread${urgent ? ` · ${urgent} need attention` : ''} · ${active.length} in total`}
          </p>
        </div>
        <button type="button" className="btn" disabled={unread === 0} onClick={() => markAllSeen(active)}>
          <CheckCheck size={14} strokeWidth={1.75} /> Mark all read
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_248px]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Segmented
              size="sm"
              value={filter}
              onChange={(v) => setFilter(v as FilterId)}
              options={FILTERS.map((f) => ({ value: f.id, label: counts[f.id] ? `${f.label} ${counts[f.id]}` : f.label }))}
            />
            <select
              aria-label="Filter by module"
              className="input !h-7 ml-auto max-w-[200px] !py-0 text-xs"
              value={moduleId}
              onChange={(e) => setModuleId(e.target.value)}
            >
              <option value="">All modules</option>
              {modules
                .filter((m) => !m.archived)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code ? `${m.code} ${m.name}` : m.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="card overflow-hidden">
            {shown.length > 0 ? (
              <ul className="divide-y divide-line/60">
                {shown.map((i) => (
                  <InboxRow key={i.id} {...rowProps(i)} />
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={<Inbox size={28} strokeWidth={1.5} />}
                title={active.length === 0 ? (hasSynced ? 'You are up to date' : 'Nothing has arrived yet') : 'Nothing matches this filter'}
                body={
                  active.length === 0
                    ? hasSynced
                      ? 'No new recordings, files or deadlines since the last sync.'
                      : none
                        ? 'It fills in from Moodle and Echo360, and neither is connected. If you type your lectures in yourself, you can leave this page alone.'
                        : 'New recordings, files and deadlines land here once Moodle and Echo360 have been read.'
                    : 'Try another filter or module.'
                }
                action={
                  active.length > 0 ? (
                    <button className="btn" onClick={() => { setFilter('all'); setModuleId(''); }}>Show everything</button>
                  ) : none && !hasSynced ? (
                    <button className="btn" onClick={() => navigate('settings')}>Connect a site</button>
                  ) : undefined
                }
              />
            )}
          </div>

          {dismissed.length > 0 && (
            <div className="mt-3">
              <button type="button" className="btn-ghost" onClick={() => setShowDismissed((v) => !v)} aria-expanded={showDismissed}>
                <ChevronDown size={14} strokeWidth={1.75} className={showDismissed ? '' : '-rotate-90'} /> Dismissed ({dismissed.length})
              </button>
              {showDismissed && (
                <div className="card mt-2 overflow-hidden">
                  <ul className="divide-y divide-line/60">
                    {dismissed.filter(inModule).map((i) => (
                      <InboxRow key={i.id} {...rowProps(i)} />
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="lg:sticky lg:top-4 lg:self-start">
          <SourcesPanel now={now} />
        </div>
      </div>
    </div>
  );
}
