import { Check, ExternalLink, Play, Square } from 'lucide-react';
import { formatClock, formatMin } from '../../lib/format';
import { ProgressBar } from '../../components/ui';
import type { TimerSnapshot } from '../../state/timer';
import type { Row } from './model';
import { openRow, startTimerFor } from './NextUpCard';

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
      <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
        <h3 className="text-sm font-medium text-ink-2">{title}</h3>
        <span className="num text-xs text-ink-3">
          {left > 0 && left < total ? `${formatMin(left)} left of ${formatMin(total)}` : formatMin(total)}
        </span>
      </div>
      <ul className="space-y-1.5" role="listbox" aria-label={title}>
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
  const showWatched = row.kind === 'lecture' && !row.done && row.watchedFraction > 0.01 && row.watchedFraction < 0.99;
  const sub =
    row.kind === 'lecture' && row.lecture && row.module
      ? `${formatMin(row.lecture.durationMin)} at ${Number(row.module.playbackSpeed.toFixed(2))}×`
      : null;

  return (
    <li
      role="option"
      aria-selected={selected}
      data-row-selected={selected || undefined}
      onClick={onSelect}
      className={`group relative flex cursor-default items-center gap-3 overflow-hidden rounded-md border py-2 pl-4 pr-3 transition-colors duration-150 ${
        selected ? 'border-line-strong bg-raised' : 'border-line bg-surface hover:bg-raised'
      }`}
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 left-0 w-[3px] ${row.done ? 'opacity-30' : ''}`}
        style={{ backgroundColor: row.color }}
      />

      <button
        type="button"
        role="checkbox"
        aria-checked={row.done}
        aria-label={row.done ? `Mark ${row.title} not done` : `Mark ${row.title} done`}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
          row.done ? 'border-transparent' : 'border-ink-4 hover:border-ink-2'
        }`}
        style={row.done ? { backgroundColor: row.color } : undefined}
      >
        {row.done && <Check size={12} strokeWidth={2.5} className="text-canvas" />}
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
            <span className="shrink-0 rounded-sm border border-bad/30 px-1.5 text-2xs font-medium leading-4 text-bad">
              late
            </span>
          )}
        </div>
        <div className={`mt-0.5 flex min-w-0 items-center gap-1.5 text-xs ${row.done ? 'text-ink-4' : 'text-ink-3'}`}>
          <span className="truncate">{row.moduleName}</span>
          {sub && !row.done && (
            <>
              <span aria-hidden className="hidden text-ink-4 sm:inline">·</span>
              <span className="hidden shrink-0 sm:inline">{sub}</span>
            </>
          )}
          {showWatched && (
            <>
              <span aria-hidden className="text-ink-4">·</span>
              <span className="num shrink-0">{Math.round(row.watchedFraction * 100)}% watched</span>
            </>
          )}
        </div>
        {showWatched && (
          <ProgressBar value={row.watchedFraction} color={row.color} height={2} className="mt-1.5 max-w-[220px]" />
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {(row.kind === 'sheet' || row.url) && !row.done && (
          <button
            type="button"
            aria-label={row.kind === 'lecture' ? 'Open recording' : 'Open sheet'}
            title={row.kind === 'lecture' ? 'Open recording' : 'Open sheet'}
            onClick={(e) => {
              e.stopPropagation();
              openRow(row);
            }}
            className="flex h-7 w-7 items-center justify-center rounded text-ink-4 transition-colors duration-150 hover:bg-overlay hover:text-ink-2 group-hover:text-ink-3"
          >
            <ExternalLink size={14} strokeWidth={1.75} />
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
              className="flex h-7 items-center gap-1.5 rounded px-2 text-accent transition-colors duration-150 hover:bg-overlay"
            >
              <Square size={11} strokeWidth={2} className="fill-current" />
              <span className="num text-xs font-medium">{formatClock(elapsedSec)}</span>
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
              className="flex h-7 w-7 items-center justify-center rounded text-ink-4 transition-colors duration-150 hover:bg-overlay hover:text-ink-2 group-hover:text-ink-3"
            >
              <Play size={13} strokeWidth={2} className="fill-current" />
            </button>
          ))}
      </div>

      <span className={`num w-14 shrink-0 text-right text-sm ${row.done ? 'text-ink-4' : 'text-ink-2'}`}>
        {formatMin(row.minutes)}
      </span>
    </li>
  );
}
