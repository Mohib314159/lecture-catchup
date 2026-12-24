/** Transcript hits in the search view, grouped by lecture. */
import { useEffect, useMemo, useState } from 'react';
import { useViewState } from '../../state/viewState';
import { searchTranscripts, type TranscriptGroup, type TranscriptHit } from '@core';
import { formatSec } from '@core/search';
import { openLecture } from '../../state/workspace';
import { useTranscriptMinutes, useTranscripts } from '../../state/transcripts';
import { useAppState } from '../../state/store';
import { ModuleDot } from '../../components/ui';
import { Marked } from './parts';

const GROUPS_SHOWN = 6;
const HITS_SHOWN = 3;

export interface TranscriptRow {
  lectureId: string;
  hit: TranscriptHit;
}

/** Jump to the moment: the lecture opens (or the open one moves) there. */
export const openTranscriptRow = (r: TranscriptRow) => openLecture(r.lectureId, r.hit.sec);

export function useTranscriptResults(query: string, moduleId: string, active: boolean) {
  const records = useTranscripts();
  const lectures = useAppState((s) => s.lectures);
  const [term, setTerm] = useState(query);
  const [open, setOpen] = useViewState<Record<string, boolean>>('search.lectureOpen', {});
  // "Show more" holds for the search it was pressed on.
  const [allFor, setAllFor] = useViewState('search.allFor', '');
  const all = allFor === `${moduleId}|${query}`;
  // Scanning every cue is cheap, but not needed on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => setTerm(query), 90);
    return () => clearTimeout(t);
  }, [query]);

  const asking = active && !!term.trim();
  const minutes = useTranscriptMinutes(asking);
  const groups = useMemo(() => {
    if (!asking) return [];
    const exact = searchTranscripts(records, lectures, term.trim(), moduleId || undefined);
    if (exact.length >= GROUPS_SHOWN || !minutes) return exact;
    return [...exact, ...minutes.moments(lectures, term.trim(), moduleId || undefined, new Set(exact.map((g) => g.lectureId)))];
  }, [asking, records, lectures, term, moduleId, minutes]);
  const shown = useMemo(
    () =>
      (all ? groups : groups.slice(0, GROUPS_SHOWN)).map((g) => {
        if (open[g.lectureId] || g.hits.length <= HITS_SHOWN) return { group: g, hits: g.hits };
        const top = [...g.hits].sort((a, b) => b.score - a.score || a.sec - b.sec).slice(0, HITS_SHOWN);
        return { group: g, hits: top.sort((a, b) => a.sec - b.sec) };
      }),
    [groups, open, all],
  );
  const rows: TranscriptRow[] = useMemo(() => shown.flatMap((s) => s.hits.map((hit) => ({ lectureId: s.group.lectureId, hit }))), [shown]);
  return {
    groups,
    shown,
    rows,
    saved: [...records.values()].filter((r) => r.status === 'ok').length,
    isOpen: (id: string) => !!open[id],
    toggle: (id: string) => setOpen((o) => ({ ...o, [id]: !o[id] })),
    showAll: () => setAllFor(`${moduleId}|${query}`),
    hidden: all ? 0 : Math.max(0, groups.length - GROUPS_SHOWN),
  };
}

export type TranscriptResultsModel = ReturnType<typeof useTranscriptResults>;

export function TranscriptResults({
  model,
  sel,
  base,
  onHover,
}: {
  model: TranscriptResultsModel;
  /** Keyboard selection across the whole result list; transcript rows start at `base`. */
  sel: number;
  base: number;
  onHover: (i: number) => void;
}) {
  const lectures = useAppState((s) => s.lectures);
  const modules = useAppState((s) => s.modules);
  if (!model.groups.length) return null;
  let i = base - 1;
  const total = model.groups.reduce((n, g) => n + g.hits.length, 0);
  return (
    <section className="mb-4">
      <div className="label mb-1.5 flex items-center gap-2 px-1">
        Said in lectures
        <span className="num text-ink-4">{total}</span>
      </div>
      <div className="space-y-2">
        {model.shown.map(({ group, hits }: { group: TranscriptGroup; hits: TranscriptHit[] }) => {
          const l = lectures.find((x) => x.id === group.lectureId);
          const m = modules.find((x) => x.id === l?.moduleId);
          return (
            <div key={group.lectureId} className="card overflow-hidden">
              <div className="flex min-w-0 items-center gap-2 border-b border-line px-3.5 py-2">
                {m && <ModuleDot color={m.color} />}
                <span className="truncate text-sm font-medium text-ink">{l?.title}</span>
                <span className="num ml-auto shrink-0 text-2xs text-ink-3">
                  {m?.code || m?.name} · Lecture {l?.index}
                </span>
              </div>
              {hits.map((hit) => {
                const n = ++i;
                return (
                  <button
                    key={hit.sec}
                    type="button"
                    data-hit={n}
                    onMouseMove={() => n !== sel && onHover(n)}
                    onClick={() => openTranscriptRow({ lectureId: group.lectureId, hit })}
                    className={`flex w-full min-w-0 items-baseline gap-3 px-3.5 py-2 text-left ${n === sel ? 'bg-raised' : ''}`}
                  >
                    <span className="num w-14 shrink-0 text-xs text-accent">{formatSec(hit.sec)}</span>
                    <span className="min-w-0 flex-1 break-words text-xs leading-relaxed text-ink-2">
                      <Marked text={hit.snippet} ranges={hit.ranges} />
                    </span>
                    {hit.partial && <span className="shrink-0 text-2xs text-ink-4">closest moment</span>}
                    {hit.marker && <span className="shrink-0 text-2xs text-ink-4">possible {hit.marker}</span>}
                  </button>
                );
              })}
              {group.hits.length > HITS_SHOWN && (
                <button type="button" className="btn-ghost mx-1.5 mb-1" onClick={() => model.toggle(group.lectureId)}>
                  {model.isOpen(group.lectureId) ? 'Show fewer' : `${group.hits.length - HITS_SHOWN} more in this lecture`}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {model.hidden > 0 && (
        <button type="button" className="btn-ghost mt-1" onClick={model.showAll}>
          Show {model.hidden} more {model.hidden === 1 ? 'lecture' : 'lectures'}
        </button>
      )}
    </section>
  );
}
