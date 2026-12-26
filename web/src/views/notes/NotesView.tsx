import { useMemo } from 'react';
import { today, type AppState, type BookmarkTag, type NoteTarget } from '@core';
import { dueReviews, sameSpots } from '@core/captures';
import { Bookmark as BookmarkIcon, Plus, Search } from 'lucide-react';
import { EmptyState, ModuleDot, Segmented } from '../../components/ui';
import { BookmarkRow, ConfusionRow, NoteRow, TAGS } from '../../components/notes/Rows';
import { groupByModule, type Group } from '../../components/notes/group';
import { openQuickCapture } from '../../components/notes/useQuickCapture';
import { jumpToLecture, jumpToTarget } from '../../components/notes/targets';
import { useAppState } from '../../state/store';
import { useRouteQuery } from '../../router';
import { useViewState } from '../../state/viewState';

type Tab = 'bookmarks' | 'notes' | 'confusion' | 'weak';
const EMPTY: never[] = [];

export default function NotesView() {
  const q0 = useRouteQuery().get('tab');
  const [tab, setTab] = useViewState<Tab>('notes.tab', (['bookmarks', 'notes', 'confusion', 'weak'] as const).find((t) => t === q0) ?? 'bookmarks');
  const [query, setQuery] = useViewState('notes.query', '');
  const [mod, setMod] = useViewState('notes.module', 'all');
  const [tag, setTag] = useViewState<'all' | BookmarkTag>('notes.tag', 'all');
  const [status, setStatus] = useViewState<'open' | 'resolved' | 'all'>('notes.status', 'open');

  const state = useAppState((s) => s);
  const bookmarks = state.bookmarks ?? EMPTY;
  const notes = state.notes ?? EMPTY;
  const confusions = state.confusions ?? EMPTY;
  const t0 = today();
  const due = dueReviews(state, t0);

  const needle = query.trim().toLowerCase();
  const modOf = (t: NoteTarget) => (t.kind === 'module' ? t.id : t.kind === 'lecture' ? state.lectures.find((l) => l.id === t.id)?.moduleId : t.kind === 'sheet' ? state.sheets.find((x) => x.id === t.id)?.moduleId : undefined);
  const modOk = (t: NoteTarget) => mod === 'all' || modOf(t) === mod;

  const fb = useMemo(
    () =>
      bookmarks
        .filter((b) => modOk({ kind: 'lecture', id: b.lectureId }) && (tag === 'all' || b.tag === tag) && (!needle || `${b.label ?? ''} ${b.tag ?? ''}`.toLowerCase().includes(needle) || lecTitle(state, b.lectureId).includes(needle)))
        .sort((a, b) => a.sec - b.sec),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bookmarks, mod, tag, needle, state.lectures],
  );
  const fn = useMemo(
    () => notes.filter((n) => modOk(n.target) && (!needle || n.body.toLowerCase().includes(needle))).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, mod, needle, state.lectures, state.sheets],
  );
  const fw = useMemo(() => fn.filter((n) => n.weak), [fn]);
  const fc = useMemo(
    () =>
      confusions
        .filter((c) => modOk(c.target) && (status === 'all' || (status === 'open' ? !c.resolved : c.resolved)) && (!needle || c.text.toLowerCase().includes(needle)))
        .sort((a, b) => (a.reviewOn ?? '9') < (b.reviewOn ?? '9') ? -1 : a.reviewOn === b.reviewOn ? (a.createdAt < b.createdAt ? 1 : -1) : 1),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [confusions, mod, status, needle, state.lectures, state.sheets],
  );

  const spots = sameSpots(state);
  const total = bookmarks.length + notes.length + confusions.length;
  const openCount = confusions.filter((c) => !c.resolved).length;

  return (
    <div className="mx-auto w-full max-w-[1100px] px-6 py-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="heading">Notes</h1>
          <p className="mt-0.5 text-sm text-ink-3">Bookmarks, notes and the things you have not understood yet, by module and lecture.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn" onClick={() => openQuickCapture('confusion')}>
            <Plus size={14} strokeWidth={1.75} /> Confusion <span className="kbd">Shift C</span>
          </button>
          <button type="button" className="btn-primary" onClick={() => openQuickCapture('note')}>
            <Plus size={14} strokeWidth={2} /> Note <span className="kbd border-accent-ink/25 bg-accent-ink/10 text-accent-ink">Shift N</span>
          </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented
          value={tab}
          onChange={(v) => setTab(v as Tab)}
          options={[
            { value: 'bookmarks', label: `Bookmarks ${bookmarks.length}` },
            { value: 'notes', label: `Notes ${notes.length}` },
            { value: 'confusion', label: `Confusion ${openCount}` },
            { value: 'weak', label: `Weak topics ${notes.filter((n) => n.weak).length}` },
          ]}
        />
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} strokeWidth={1.75} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
          <input className="input w-full pl-8" placeholder="Search this tab" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search" />
        </div>
        <select className="input w-44" value={mod} onChange={(e) => setMod(e.target.value)} aria-label="Module filter">
          <option value="all">All modules</option>
          {state.modules.map((m) => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
        {tab === 'bookmarks' && (
          <select className="input w-36" value={tag} onChange={(e) => setTag(e.target.value as typeof tag)} aria-label="Tag filter">
            <option value="all">All tags</option>
            {TAGS.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
        )}
        {tab === 'confusion' && (
          <Segmented
            size="sm"
            value={status}
            onChange={(v) => setStatus(v as typeof status)}
            options={[
              { value: 'open', label: 'Unresolved' },
              { value: 'resolved', label: 'Resolved' },
              { value: 'all', label: 'All' },
            ]}
          />
        )}
      </div>

      {tab === 'bookmarks' && <p className="mb-3 text-xs text-ink-3">Click a timestamp to open the lecture. It jumps to that point where supported; otherwise seek to the time shown.</p>}
      {tab === 'confusion' && due.length > 0 && (
        <div className="mb-3 rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-ink-2">
          {due.length} {due.length === 1 ? 'review is' : 'reviews are'} due. Lecture completion never resolves these; mark them resolved when you can explain them yourself.
        </div>
      )}

      {total === 0 && (
        <div className="card">
          <EmptyState
            icon={<BookmarkIcon size={22} strokeWidth={1.5} />}
            title="Nothing captured yet"
            body={
              <>
                Press <span className="kbd">Shift</span> <span className="kbd">N</span> anywhere to jot a note, <span className="kbd">Shift</span> <span className="kbd">C</span> to log something you
                did not follow. Bookmarks made on the lecture player appear here with their timestamps.
              </>
            }
            action={
              <button type="button" className="btn-primary" onClick={() => openQuickCapture('note')}>
                <Plus size={14} strokeWidth={2} /> New note
              </button>
            }
          />
        </div>
      )}

      {total > 0 && tab === 'bookmarks' && (
        <Groups state={state} items={fb} targetOf={(b) => ({ kind: 'lecture', id: b.lectureId })} empty="No bookmarks match." none={bookmarks.length === 0 ? 'No bookmarks yet. Use the bookmark button on the lecture player to mark a moment.' : undefined} render={(b) => <BookmarkRow key={b.id} b={b} confused={spots.ofBookmark.get(b.id)} />} />
      )}
      {total > 0 && tab === 'notes' && (
        <Groups state={state} items={fn} targetOf={(n) => n.target} empty="No notes match." none={notes.length === 0 ? 'No notes yet. Shift N starts one.' : undefined} render={(n) => <NoteRow key={n.id} n={n} state={state} />} />
      )}
      {total > 0 && tab === 'confusion' && (
        <Groups state={state} items={fc} targetOf={(c) => c.target} empty={status === 'open' ? 'Nothing unresolved matches.' : 'No confusion entries match.'} none={confusions.length === 0 ? 'No confusion entries yet. Shift C logs one.' : undefined} render={(c) => <ConfusionRow key={c.id} c={c} state={state} mark={spots.ofConfusion.get(c.id)} />} />
      )}
      {total > 0 && tab === 'weak' && (
        <Groups state={state} items={fw} targetOf={(n) => n.target} empty="No weak topics match." none={notes.every((n) => !n.weak) ? 'Flag a note as a weak topic with the flag icon on the Notes tab, or tick the box in quick capture.' : undefined} render={(n) => <NoteRow key={n.id} n={n} state={state} />} />
      )}
    </div>
  );
}

function lecTitle(s: AppState, id: string) {
  const l = s.lectures.find((x) => x.id === id);
  return l ? `${l.title} lecture ${l.index}`.toLowerCase() : '';
}

function Groups<T>({ state, items, targetOf, render, empty, none }: { state: AppState; items: T[]; targetOf: (x: T) => NoteTarget; render: (x: T) => JSX.Element; empty: string; none?: string }) {
  const groups: Group<T>[] = useMemo(() => groupByModule(state, items, targetOf), [state.modules, state.lectures, state.sheets, items]); // eslint-disable-line react-hooks/exhaustive-deps
  if (groups.length === 0) return <div className="card px-4 py-8 text-center text-sm text-ink-3">{none ?? empty}</div>;
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <section key={g.key} className="card overflow-hidden">
          <header className="flex items-center gap-2 border-b border-line px-4 py-2.5">
            {g.color ? <ModuleDot color={g.color} size={9} /> : <span className="inline-block h-[9px] w-[9px] rounded-full border border-ink-3" aria-hidden />}
            <h2 className="text-base font-bold text-ink">{g.moduleName}</h2>
            <span className="text-xs text-ink-3">{g.count}</span>
          </header>
          {g.subs.map((sub) => (
            <div key={sub.key} className="border-b border-line last:border-b-0">
              {(g.subs.length > 1 || sub.target) && (
                <div className="flex items-center gap-2 bg-raised/40 px-4 py-1.5">
                  {sub.target ? (
                    <button type="button" className="truncate text-xs font-semibold text-ink-2 hover:text-ink hover:underline" onClick={() => (sub.target!.kind === 'lecture' ? jumpToLecture(sub.target!.id) : jumpToTarget(sub.target!))}>
                      {sub.title}
                    </button>
                  ) : (
                    <span className="truncate text-xs font-semibold text-ink-2">{sub.title}</span>
                  )}
                  <span className="text-2xs text-ink-4">{sub.items.length}</span>
                </div>
              )}
              <ul className="divide-y divide-line/60">{sub.items.map(render)}</ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
