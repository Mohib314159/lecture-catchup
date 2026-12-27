import { BookOpen, Check, ExternalLink, MoreHorizontal, Play, Square } from 'lucide-react';
import { completionLabel } from '@core';
import { formatClock, formatMin } from '../../lib/format';
import { useRelevantNotes } from '../../components/notes/RelevantNotes';
import { useAppState } from '../../state/store';
import { Menu, ModuleDot, ProgressBar, hue } from '../../components/ui';
import type { TimerSnapshot } from '../../state/timer';
import { progressWords, type Row } from './model';
import { openRow, startTimerFor } from './NextUpCard';
import { transcriptItems } from '../transcript/menuItems';

interface ListProps {
  title: string;
  rows: Row[];
  offset: number;
  selected: number;
  t: TimerSnapshot;
  onSelect: (i: number) => void;
  onToggle: (row: Row) => void;
  onStop: () => void;
}

export function TaskGroup({ title, rows, offset, selected, t, onSelect, onToggle, onStop }: ListProps) {
  if (rows.length === 0) return null;
  const total = rows.reduce((a, r) => a + r.minutes, 0);
  const left = rows.filter((r) => !r.done).reduce((a, r) => a + r.minutes, 0);
  return (
    <section aria-label={title}>
      <div className="mb-1 flex items-baseline justify-between gap-3 px-3">
        <h3 className="text-sm text-ink-3">{title}</h3>
        <span className="num text-sm text-ink-3">
          {left > 0 && left < total ? `${formatMin(left)} left of ${formatMin(total)}` : formatMin(total)}
        </span>
      </div>
      <ul className="space-y-px" role="listbox" aria-label={title}>
        {rows.map((r, i) => (
          <TaskRow
            key={r.key}
            row={r}
            selected={selected === offset + i}
            running={t.running && t.task?.refId === r.refId && t.task?.kind === r.kind}
            elapsedSec={t.elapsedSec}
            onSelect={() => onSelect(offset + i)}
            onToggle={() => onToggle(r)}
            onStop={onStop}
          />
        ))}
      </ul>
    </section>
  );
}

interface RowProps {
  row: Row;
  selected: boolean;
  running: boolean;
  elapsedSec: number;
  onSelect: () => void;
  onToggle: () => void;
  onStop: () => void;
}

function TaskRow({ row, selected, running, elapsedSec, onSelect, onToggle, onStop }: RowProps) {
  const note = row.kind === 'lecture' && !row.done ? row.coverageNote : undefined;
  const showWatched = !note && row.kind === 'lecture' && !row.done && row.watchedFraction > 0.01 && row.watchedFraction < 0.99;
  const sub =
    row.kind === 'lecture' && row.lecture && row.module
      ? `${formatMin(row.lecture.durationMin)} at ${Number(row.module.playbackSpeed.toFixed(2))}×`
      : null;
  // How a finished lecture was completed (automatic vs ticked), same wording as the Backlog.
  const how = row.done && row.kind === 'lecture' && row.lecture ? completionLabel(row.lecture.completion, row.lecture.watchedFraction) : null;

  return (
    <li
      role="option"
      aria-selected={selected}
      data-row-selected={selected || undefined}
      onClick={onSelect}
      className={`group relative flex min-h-[60px] cursor-default items-center gap-3.5 rounded-md py-2 pl-3 pr-3 transition-colors duration-150 ${
        selected ? 'bg-raised' : 'hover:bg-raised/50'
      }`}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={row.done}
        aria-label={row.done ? `Mark ${row.title} not done` : `Mark ${row.title} done`}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors duration-150 ${
          row.done ? 'border-transparent' : 'border-ink-3/70 hover:border-ink-2'
        }`}
        style={row.done ? { backgroundColor: hue(row.color) } : undefined}
      >
        {row.done && <Check size={12} strokeWidth={2.75} className="text-canvas" />}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`truncate text-base ${row.done ? 'text-ink-3 line-through decoration-ink-4' : 'text-ink'}`}
          >
            {row.title}
          </span>
          {row.part && row.part.n > 1 && (
            <span className="num shrink-0 text-xs text-ink-3">
              part {row.part.k}/{row.part.n}
            </span>
          )}
          {row.late && !row.done && (
            <span className="shrink-0 text-xs font-medium text-bad">Late</span>
          )}
        </div>
        <div className={`mt-0.5 flex min-w-0 items-center gap-1.5 text-sm text-ink-3`}>
          <ModuleDot color={row.color} size={6} className={row.done ? 'opacity-50' : ''} />
          <span className="truncate">{row.moduleName}</span>
          {sub && !row.done && (
            <>
              <span aria-hidden className="hidden text-ink-4 sm:inline">·</span>
              <span className="hidden shrink-0 sm:inline">{sub}</span>
            </>
          )}
          {how && (
            <>
              <span aria-hidden className="text-ink-4">·</span>
              <span className="truncate" title={how.kind === 'auto' ? 'Completed automatically from your viewing' : undefined}>
                {how.text}
              </span>
            </>
          )}
          {note && (
            <>
              <span aria-hidden className="text-ink-4">·</span>
              <span className="num truncate">{note}</span>
            </>
          )}
          {showWatched && (
            <>
              <span aria-hidden className="text-ink-4">·</span>
              <span className="num shrink-0">{progressWords(row)}</span>
            </>
          )}
        </div>
        {showWatched && (
          <ProgressBar value={row.watchedFraction} color={row.color} height={2} className="mt-1.5 max-w-[200px]" />
        )}
      </div>

      <div
        className={`flex shrink-0 items-center gap-0.5 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 ${
          selected || running ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <RowActions row={row} running={running} elapsedSec={elapsedSec} onStop={onStop} />
      </div>

      <span className={`num w-14 shrink-0 text-right text-sm ${row.done ? 'text-ink-3' : 'text-ink-2'}`}>
        {formatMin(row.minutes)}
      </span>
    </li>
  );
}

/** The quiet buttons at the end of a row, on every look: relevant notes, open, timer. */
export function RowActions({ row, running, elapsedSec, onStop }: { row: Row; running: boolean; elapsedSec: number; onStop: () => void }) {
  const item = useAppState((s) => (row.kind === 'lecture' ? s.lectures.find((l) => l.id === row.refId) : s.sheets.find((x) => x.id === row.refId)));
  const notes = useRelevantNotes({ kind: row.kind === 'lecture' ? 'lecture' : 'sheet', id: row.refId }, item?.moduleId, item?.notesLink?.resourceId);
  const transcript = row.kind === 'lecture' && item && 'url' in item ? transcriptItems(item) : [];
  return (
    <>
      {notes.available && !row.done && (
        <button
          type="button"
          aria-label="Open relevant notes"
          title="Open relevant notes"
          disabled={notes.busy}
          onClick={(e) => {
            e.stopPropagation();
            void notes.open();
          }}
          className="flex h-9 w-9 items-center justify-center rounded-md text-ink-3 transition-colors duration-150 hover:bg-overlay hover:text-ink disabled:opacity-50"
        >
          <BookOpen size={16} strokeWidth={1.75} />
        </button>
      )}
      {(row.kind === 'sheet' || row.url) && !row.done && (
        <button
          type="button"
          aria-label={row.kind === 'lecture' ? 'Open recording' : 'Open sheet'}
          title={row.kind === 'lecture' ? 'Open recording' : 'Open sheet'}
          onClick={(e) => {
            e.stopPropagation();
            openRow(row);
          }}
          className="flex h-9 w-9 items-center justify-center rounded-md text-ink-3 transition-colors duration-150 hover:bg-overlay hover:text-ink"
        >
          <ExternalLink size={16} strokeWidth={1.75} />
        </button>
      )}
      {!row.done &&
        (running ? (
          <button
            type="button"
            aria-label="Stop timer"
            title="Stop timer"
            onClick={(e) => {
              e.stopPropagation();
              onStop();
            }}
            className="flex h-9 items-center gap-1.5 rounded-md px-2.5 text-accent transition-colors duration-150 hover:bg-overlay"
          >
            <Square size={11} strokeWidth={2} className="fill-current" />
            <span className="num text-sm font-medium">{formatClock(elapsedSec)}</span>
          </button>
        ) : (
          <button
            type="button"
            aria-label="Start timer"
            title="Start timer"
            onClick={(e) => {
              e.stopPropagation();
              startTimerFor(row);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-md text-ink-3 transition-colors duration-150 hover:bg-overlay hover:text-ink"
          >
            <Play size={14} strokeWidth={2} className="fill-current" />
          </button>
        ))}
      {transcript.length > 0 && (
        <div onClick={(e) => e.stopPropagation()}>
          <Menu
            label={`${row.title}: more actions`}
            items={transcript}
            trigger={<MoreHorizontal size={16} strokeWidth={1.75} />}
            triggerClassName="flex h-9 w-9 items-center justify-center rounded-md text-ink-3 transition-colors duration-150 hover:bg-overlay hover:text-ink"
          />
        </div>
      )}
      {notes.modal}
    </>
  );
}
