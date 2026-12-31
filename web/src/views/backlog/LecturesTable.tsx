import { useMemo, useState } from 'react';
import { ChevronRight, Play, Plus, Search, X } from 'lucide-react';
import { coverageThresholdOf, STORE_EDITION, studyFactor, transcriptKeyOf, type Lecture, type Module } from '@core';
import { useAppState } from '../../state/store';
import { setLectureComplete } from '../../state/completion';
import { openLecture } from '../../state/workspace';
import { useTranscripts } from '../../state/transcripts';
import { useViewState } from '../../state/viewState';
import { toast } from '../../lib/toast';
import { AddLectures, byHand } from './AddWork';
import { Checkbox, keepPlace } from './shared';
import { LectureRowMenu } from './RowActions';
import { cleanLectureTitle, lectureSubtitle } from './present';

/** Nothing is said about a lecture that has not been asked about. */
const transcriptMark = (status: 'ok' | 'none' | undefined) => (status === 'ok' ? ' · transcript saved' : status === 'none' ? ' · no transcript' : '');

export default function LecturesTable({ module: m, onThrough }: { module: Module; onThrough: (n: number) => void }) {
  const all = useAppState((s) => s.lectures);
  const transcripts = useTranscripts();
  const threshold = useAppState((s) => coverageThresholdOf(s.prefs?.tracking));
  const factor = useAppState((s) => studyFactor(s, m.id));
  const rows = useMemo(() => all.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index), [all, m.id]);
  const [q, setQ] = useViewState(`backlog.q:${m.id}`, '');
  const [showDone, setShowDone] = useViewState(`backlog.done:${m.id}`, false);

  const [adding, setAdding] = useState(false);
  const own = byHand(m);

  const query = q.trim().toLowerCase();
  const match = (l: Lecture) =>
    !query || cleanLectureTitle(l, m).toLowerCase().includes(query) || String(l.index) === query || `lecture ${l.index}`.includes(query);
  const doneRows = rows.filter((l) => l.done);
  const todoRows = rows.filter((l) => !l.done && match(l));
  const doneShown = doneRows.filter(match);
  const expanded = showDone || !!query;
  const firstTodo = rows.find((l) => !l.done);

  const toggle = (l: Lecture) => {
    keepPlace(document.activeElement);
    setLectureComplete(l.id, !l.done);
    toast(`${cleanLectureTitle(l, m)} ${l.done ? 'is back on the list' : 'done'}`, { label: 'Undo', run: () => setLectureComplete(l.id, l.done) });
  };
  // Shift-click asks to tick everything up to this lecture (with a confirmation and undo).
  const tick = (l: Lecture, e: React.MouseEvent) => (e.shiftKey && !l.done ? onThrough(l.index) : toggle(l));

  const row = (l: Lecture) => {
    const playable = !!l.url;
    const next = l.id === firstTodo?.id;
    const open = () => playable && openLecture(l.id);
    return (
      <li
        key={l.id}
        onClick={open}
        className={`group relative flex min-h-[72px] items-center gap-3 border-t border-line/70 px-3 py-2.5 transition-colors duration-150 sm:px-4 ${
          playable ? 'cursor-pointer hover:bg-raised/60' : ''
        }`}
      >
        <div onClick={(e) => e.stopPropagation()}>
          <Checkbox checked={l.done} label={`Lecture ${l.index} done`} onChange={(e) => tick(l, e)} />
        </div>
        <button
          type="button"
          disabled={!playable}
          onClick={(e) => {
            e.stopPropagation();
            open();
          }}
          className="min-w-0 flex-1 rounded text-left disabled:cursor-default"
          aria-label={playable ? `Open lecture ${l.index}: ${cleanLectureTitle(l, m)}` : undefined}
        >
          <span className={`block truncate text-[15px] ${l.done ? 'text-ink-3' : 'text-ink'}`}>{cleanLectureTitle(l, m)}</span>
          <span className="num mt-0.5 block truncate text-xs text-ink-3">
            {lectureSubtitle(l, m, threshold, factor)}
            {transcriptMark(transcripts.get(transcriptKeyOf(l) ?? '')?.status)}
            {!playable && !own && ' · no recording link yet'}
          </span>
        </button>
        <LectureRowMenu lecture={l} title={cleanLectureTitle(l, m)} onToggle={() => toggle(l)} />
        {(playable || !own) && <button
          type="button"
          disabled={!playable}
          aria-label={playable ? `Play lecture ${l.index}` : `Lecture ${l.index} has no recording link`}
          title={playable ? 'Play' : 'No recording link yet'}
          onClick={(e) => {
            e.stopPropagation();
            open();
          }}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors duration-150 disabled:opacity-30 ${
            next ? 'bg-accent text-accent-ink hover:brightness-110' : 'bg-accent/15 text-accent hover:bg-accent hover:text-accent-ink'
          }`}
        >
          <Play size={16} strokeWidth={0} fill="currentColor" className="ml-0.5" />
        </button>}
      </li>
    );
  };

  return (
    <section className="card">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:px-4">
        <h2 className="text-sm font-medium text-ink !font-sans">
          Lectures <span className="num ml-1 text-ink-3">{doneRows.length}/{rows.length}</span>
        </h2>
        {rows.length > 6 && (
          <div className="relative ml-auto min-w-[150px] flex-1 sm:max-w-[220px]">
            <Search size={13} strokeWidth={1.75} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              className="input w-full pl-8 pr-7"
              placeholder="Filter"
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
        )}
        <div className={rows.length > 6 ? '' : 'ml-auto'}>
          <ThroughPicker rows={rows} module={m} onPick={onThrough} />
        </div>
        {own && rows.length > 0 && (
          <button type="button" className="btn-ghost" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
            <Plus size={14} strokeWidth={1.75} /> Add more
          </button>
        )}
      </header>
      {own && adding && rows.length > 0 && (
        <div className="border-t border-line/70 px-3 py-3 sm:px-4">
          <AddLectures moduleId={m.id} autoFocus onAdded={() => setAdding(false)} />
        </div>
      )}

      {rows.length === 0 ? (
        <div className="border-t border-line/70 px-3 py-5 text-sm text-ink-3 sm:px-4">
          {own ? (
            <>
              <p className="mb-3">
                No lectures yet. Say how many you have to watch and they go in your plan.
                {m.moodleCourseId !== undefined && ' If they are on Echo360, open the class there and press the Catch-up button instead.'}
              </p>
              <AddLectures moduleId={m.id} />
            </>
          ) : STORE_EDITION ? (
            <p>No recordings in this class yet. When there are some, open it on Echo360 again and press the Catch-up button.</p>
          ) : (
            <p>No lectures yet. They appear here once Catch-up has read this module's Echo360 recordings.</p>
          )}
        </div>
      ) : (
        <>
          <ul>
            {todoRows.map(row)}
            {todoRows.length === 0 && (
              <li className="border-t border-line/70 px-4 py-4 text-sm text-ink-3">
                {query ? 'No unfinished lectures match.' : firstTodo ? '' : 'Every lecture is done.'}
              </li>
            )}
          </ul>
          {doneRows.length > 0 && (
            <div className="border-t border-line/70">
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
    </section>
  );
}

function ThroughPicker({ rows, module: m, onPick }: { rows: Lecture[]; module: Module; onPick: (n: number) => void }) {
  const todo = rows.filter((l) => !l.done);
  if (todo.length === 0) return null;
  const firstTodo = todo[0].index;
  return (
    <label className="flex items-center gap-1.5 text-xs text-ink-3">
      <span className="whitespace-nowrap">Done through</span>
      <select
        className="input num w-[132px]"
        aria-label="Mark lectures done through lecture number"
        value=""
        onChange={(e) => e.target.value && onPick(+e.target.value)}
      >
        <option value="">Lecture…</option>
        {rows.map((l) => (
          <option key={l.id} value={l.index} disabled={l.index < firstTodo}>
            {l.index}. {cleanLectureTitle(l, m)}
          </option>
        ))}
      </select>
    </label>
  );
}
