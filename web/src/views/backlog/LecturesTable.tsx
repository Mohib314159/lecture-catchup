import { useMemo, useState } from 'react';
import { CheckCheck, ChevronRight, Play, Plus, Search, X } from 'lucide-react';
import type { Lecture, Module } from '@core';
import { actions, useAppState } from '../../state/store';
import { setLectureComplete } from '../../state/completion';
import { openLecture } from '../../state/workspace';
import { ProgressBar } from '../../components/ui';
import { Checkbox, IconButton, InlineNum, InlineText, SourceBadge } from './shared';

export default function LecturesTable({ module: m, onThrough }: { module: Module; onThrough: (n: number) => void }) {
  const all = useAppState((s) => s.lectures);
  const rows = useMemo(() => all.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index), [all, m.id]);
  const [q, setQ] = useState('');
  const [showDone, setShowDone] = useState(false);

  const query = q.trim().toLowerCase();
  const match = (l: Lecture) => !query || l.title.toLowerCase().includes(query) || String(l.index) === query || `lecture ${l.index}`.includes(query);
  const doneRows = rows.filter((l) => l.done);
  const todoRows = rows.filter((l) => !l.done && match(l));
  const doneShown = doneRows.filter(match);
  const expanded = showDone || !!query;
  const firstTodo = rows.find((l) => !l.done);

  const toggle = (l: Lecture, e: React.MouseEvent) => {
    // Shift-click asks to tick everything up to this lecture (with a confirmation and undo).
    if (e.shiftKey && !l.done) return onThrough(l.index);
    setLectureComplete(l.id, !l.done);
  };

  const row = (l: Lecture) => (
    <li key={l.id} className="group flex min-h-[40px] items-center gap-2 border-t border-white/[0.06] px-3 py-0.5 hover:bg-raised/60 sm:px-4">
      <Checkbox checked={l.done} label={`Lecture ${l.index} done`} onChange={(e) => toggle(l, e)} />
      <span className="num w-7 shrink-0 text-right text-sm text-ink-3">{l.index}</span>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <InlineText value={l.title} onCommit={(v) => actions.updateLecture(l.id, { title: v })} className={l.done ? '!text-ink-3' : ''} />
        {l.source !== 'manual' && <SourceBadge source={l.source} />}
      </div>
      <div className="hidden w-[132px] shrink-0 items-center gap-1.5 sm:flex" title="Measured watch coverage (unchanged by ticking)">
        {l.watchedFraction > 0 ? (
          <>
            <ProgressBar value={l.watchedFraction} color={m.color} height={4} className="w-14" label={`Lecture ${l.index} watched`} />
            <span className="num text-xs text-ink-2">{Math.round(l.watchedFraction * 100)}%</span>
          </>
        ) : (l.manualFraction ?? 0) > 0 ? null : (
          <span className="text-xs text-ink-3">not watched</span>
        )}
        {(l.manualFraction ?? 0) > l.watchedFraction + 0.005 && (
          <span className="num text-xs text-ink-3" title="Progress you marked by ticking part of a planned block; not measured coverage">
            {l.watchedFraction > 0 ? '· ' : ''}{Math.round((l.manualFraction ?? 0) * 100)}% marked
          </span>
        )}
      </div>
      <div className="shrink-0">
        <InlineNum value={l.durationMin} min={1} suffix="min" width="w-10" onCommit={(v) => actions.updateLecture(l.id, { durationMin: v })} />
      </div>
      <div className="flex shrink-0 items-center">
        <IconButton label={l.url ? `Open lecture ${l.index}` : `Lecture ${l.index} has no recording link`} disabled={!l.url} onClick={() => openLecture(l.id)}>
          <Play size={14} strokeWidth={1.75} />
        </IconButton>
        {!l.done ? (
          <IconButton label={`Mark lectures 1 to ${l.index} done`} onClick={() => onThrough(l.index)}>
            <CheckCheck size={14} strokeWidth={1.75} />
          </IconButton>
        ) : (
          <span className="h-7 w-7" aria-hidden />
        )}
        <IconButton label={`Delete lecture ${l.index}`} danger onClick={() => actions.removeLecture(l.id)}>
          <X size={14} strokeWidth={1.75} />
        </IconButton>
      </div>
    </li>
  );

  return (
    <section className="card">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 sm:px-4">
        <h2 className="text-sm font-medium text-ink !font-sans">
          Lectures <span className="num ml-1 text-ink-3">{doneRows.length}/{rows.length}</span>
        </h2>
        <div className="relative ml-auto min-w-[150px] flex-1 sm:max-w-[240px]">
          <Search size={13} strokeWidth={1.75} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            className="input w-full pl-8 pr-7"
            placeholder="Filter lectures"
            aria-label="Filter lectures"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQ('')}
          />
          {q && (
            <button className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-ink-3 hover:text-ink" aria-label="Clear filter" onClick={() => setQ('')}>
              <X size={12} strokeWidth={1.75} />
            </button>
          )}
        </div>
        <ThroughPicker rows={rows} onPick={onThrough} />
        <button className="btn" onClick={() => actions.addLectures(m.id, 1, rows[rows.length - 1]?.durationMin ?? 60)}>
          <Plus size={13} strokeWidth={1.75} /> Lecture
        </button>
      </header>

      {rows.length === 0 ? (
        <p className="border-t border-white/[0.06] px-4 py-6 text-sm text-ink-3">No lectures yet. Use quick setup above, or link an Echo360 course below.</p>
      ) : (
        <>
          <ul>
            {todoRows.map(row)}
            {todoRows.length === 0 && (
              <li className="border-t border-white/[0.06] px-4 py-4 text-sm text-ink-3">
                {query ? 'No unfinished lectures match.' : firstTodo ? '' : 'Every lecture is done.'}
              </li>
            )}
          </ul>
          {doneRows.length > 0 && (
            <div className="border-t border-white/[0.06]">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setShowDone((v) => !v)}
                disabled={!!query}
                className="flex h-10 w-full items-center gap-2 px-4 text-left text-sm text-ink-2 transition-colors duration-150 hover:bg-raised/60 hover:text-ink disabled:cursor-default"
              >
                <ChevronRight size={14} strokeWidth={1.75} className={`transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`} />
                {query
                  ? `${doneShown.length} completed ${doneShown.length === 1 ? 'match' : 'matches'}`
                  : expanded
                    ? `Hide ${doneRows.length} completed`
                    : `Show ${doneRows.length} completed`}
              </button>
              {expanded && <ul>{doneShown.map(row)}</ul>}
            </div>
          )}
        </>
      )}
      <p className="hidden border-t border-white/[0.06] px-4 py-2 text-xs text-ink-3 sm:block">
        Shift-click a box to mark everything up to that lecture done. You will see exactly what changes first, and can undo it.
      </p>
    </section>
  );
}

function ThroughPicker({ rows, onPick }: { rows: Lecture[]; onPick: (n: number) => void }) {
  const todo = rows.filter((l) => !l.done);
  if (todo.length === 0) return null;
  const firstTodo = todo[0].index;
  return (
    <label className="flex items-center gap-1.5 text-sm text-ink-2">
      <span className="whitespace-nowrap">Done through</span>
      <select
        className="input w-[104px] num"
        aria-label="Mark lectures done through lecture number"
        value=""
        onChange={(e) => e.target.value && onPick(+e.target.value)}
      >
        <option value="">Lecture…</option>
        {rows.map((l) => (
          <option key={l.id} value={l.index} disabled={l.index < firstTodo}>
            #{l.index}
          </option>
        ))}
      </select>
    </label>
  );
}
