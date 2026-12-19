import { Check, ExternalLink, Play, Square, X } from 'lucide-react';
import type { PlanDay } from '@core';
import { formatClock, formatDate, formatMin, pct } from '../../lib/format';
import { ModuleDot, ProgressBar, Tooltip } from '../../components/ui';
import { timer, type TimerSnapshot } from '../../state/timer';
import type { Row } from './model';
import { openTask } from '../../state/workspace';

const ICON = { size: 15, strokeWidth: 1.75 } as const;

/** Always at least mm:ss, e.g. '00:42', '12:34', '1:02:34'. */
function mmss(sec: number) {
  const s = formatClock(sec);
  return s.length === 4 ? `0${s}` : s;
}

function speedLabel(x: number) {
  return `${Number(x.toFixed(2))}×`;
}

export function detailLine(row: Row): string {
  if (row.kind === 'lecture' && row.lecture) {
    const speed = row.module?.playbackSpeed ?? 1;
    const parts = [`Recording ${formatMin(row.lecture.durationMin)} at ${speedLabel(speed)}`];
    const w = row.watchedFraction;
    if (w > 0.01 && w < 0.99) parts.push(`${pct(w)} watched`, `~${formatMin(row.minutes)} left with notes`);
    else parts.push(`~${formatMin(row.minutes)} with notes`);
    return parts.join(' · ');
  }
  if (row.kind === 'sheet' && row.sheet) {
    const parts: string[] = [];
    if (row.part && row.part.n > 1) parts.push(`Part ${row.part.k} of ${row.part.n}`);
    parts.push(`${formatMin(row.minutes)} of ~${formatMin(row.sheet.estMin)} total`);
    if (row.sheet.progress > 0.01 && !row.sheet.done) parts.push(`${pct(row.sheet.progress)} done`);
    if (row.sheet.dueDate) parts.push(`due ${formatDate(row.sheet.dueDate, 'short')}`);
    return parts.join(' · ');
  }
  return formatMin(row.minutes);
}

export function startTimerFor(row: Pick<Row, 'kind' | 'refId' | 'title' | 'moduleId'>) {
  timer.start({ kind: row.kind, refId: row.refId, title: row.title, moduleId: row.moduleId });
}

export function openRow(row: Pick<Row, 'url' | 'kind' | 'refId'>) {
  openTask({ kind: row.kind, refId: row.refId });
}

interface Props {
  row: Row;
  t: TimerSnapshot;
  lectureCount?: number;
  flash?: string | null;
  onToggle: (row: Row) => void;
  onStop: () => void;
}

export function NextUpCard({ row, t, lectureCount, flash, onToggle, onStop }: Props) {
  const running = t.running && t.task?.refId === row.refId && t.task?.kind === row.kind;
  const plannedSec = Math.max(60, row.minutes * 60);
  const isLecture = row.kind === 'lecture';
  const over = running && t.elapsedSec > plannedSec;

  const openBtn = isLecture ? (
    row.url ? (
      <button type="button" className="btn-primary" onClick={() => openRow(row)}>
        <ExternalLink {...ICON} />
        Open lecture
        <span className="kbd ml-1 hidden border-transparent bg-black/10 text-accent-ink/70 md:inline-flex">↵</span>
      </button>
    ) : (
      <Tooltip content="Link Echo360 in Backlog to open recordings" className="hidden sm:inline-flex">
        <button type="button" className="btn cursor-not-allowed text-ink-3 opacity-60 hover:bg-raised hover:border-line" disabled aria-disabled>
          <ExternalLink {...ICON} />
          Open lecture
        </button>
      </Tooltip>
    )
  ) : (
    // Sheets always open: the workspace works with or without a Moodle link.
    <button type="button" className="btn" onClick={() => openRow(row)}>
      <ExternalLink {...ICON} />
      Open sheet
    </button>
  );

  const timerBtn = running ? (
    <button type="button" className="btn" onClick={onStop}>
      <Square size={13} strokeWidth={2} className="fill-current" />
      Stop
      <span className="kbd ml-1 hidden md:inline-flex">T</span>
    </button>
  ) : (
    <button
      type="button"
      className={isLecture && row.url ? 'btn' : 'btn-primary'}
      onClick={() => startTimerFor(row)}
    >
      <Play size={14} strokeWidth={2} className="fill-current" />
      Start timer
      <span
        className={`kbd ml-1 hidden md:inline-flex ${isLecture && row.url ? '' : 'border-transparent bg-black/10 text-accent-ink/70'}`}
      >
        T
      </span>
    </button>
  );

  return (
    <section className="card relative flex min-w-0 flex-col overflow-hidden p-5" aria-label="Next up">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="label">{running ? 'In progress' : 'Next up'}</span>
          {running && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" />}
        </div>
        {row.late && (
          <span className="rounded-sm border border-bad/30 px-1.5 py-px text-2xs font-medium text-bad">Late</span>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm text-ink-2">
            <ModuleDot color={row.color} />
            <span className="truncate">{row.moduleName}</span>
            {isLecture && row.lecture && lectureCount ? (
              <span className="num shrink-0 text-ink-3">
                · {row.lecture.index} of {lectureCount}
              </span>
            ) : null}
          </div>
          <h2 className="mt-1.5 line-clamp-2 text-2xl font-semibold text-ink">
            {row.title}
            {!isLecture && row.part && row.part.n > 1 && (
              <span className="num ml-2 align-middle text-base font-normal text-ink-3">
                {row.part.k}/{row.part.n}
              </span>
            )}
          </h2>
          <p className="mt-1.5 text-sm text-ink-3">{detailLine(row)}</p>
        </div>

        <div className={`shrink-0 sm:text-right ${running ? '' : 'hidden sm:block'}`}>
          {running ? (
            <>
              <div className={`num text-3xl font-semibold ${over ? 'text-warn' : 'text-ink'}`}>
                {mmss(t.elapsedSec)}
              </div>
              <div className="num mt-0.5 text-xs text-ink-3">
                {over
                  ? `${formatMin((t.elapsedSec - plannedSec) / 60)} over the ${formatMin(row.minutes)} planned`
                  : `of ${formatMin(row.minutes)} planned`}
              </div>
            </>
          ) : (
            <>
              <div className="num text-3xl font-semibold text-ink">{formatMin(row.minutes)}</div>
              <div className="mt-0.5 text-xs text-ink-3">planned</div>
            </>
          )}
        </div>
      </div>

      {isLecture && row.watchedFraction > 0.01 && row.watchedFraction < 0.99 && !running && (
        <ProgressBar value={row.watchedFraction} color={row.color} height={3} className="mt-4" label="Watched" />
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
        {openBtn}
        {timerBtn}
        <button type="button" className="btn" onClick={() => onToggle(row)}>
          <Check {...ICON} />
          Done
          <span className="kbd ml-1 hidden md:inline-flex">X</span>
        </button>
        {running && (
          <button type="button" className="btn-ghost" onClick={() => timer.discard()} title="Stop without logging">
            <X {...ICON} />
            Discard
          </button>
        )}
        {flash && <span className="ml-auto text-sm text-ink-3">{flash}</span>}
      </div>

      {running && (
        <div className="absolute inset-x-0 bottom-0">
          <ProgressBar value={t.elapsedSec / plannedSec} color={over ? '#E5B25D' : '#8B9CF7'} height={2} track={false} />
        </div>
      )}
    </section>
  );
}

/** Shown when today's list is finished but work remains. */
export function DayDoneCard({
  doneMin,
  count,
  tomorrow,
  flash,
}: {
  doneMin: number;
  count: number;
  tomorrow?: PlanDay;
  flash?: string | null;
}) {
  const first = tomorrow?.tasks[0];
  return (
    <section className="card flex min-w-0 flex-col p-5" aria-label="Next up">
      <span className="label">Today</span>
      <h2 className="mt-4 text-2xl font-semibold text-ink">
        {count > 0 ? "Today's list is done" : 'Nothing planned today'}
      </h2>
      <p className="mt-1.5 text-sm text-ink-3">
        {count > 0
          ? `${count} ${count === 1 ? 'task' : 'tasks'}, ${formatMin(doneMin)} of planned work.`
          : 'This is a day off in your availability.'}
        {first ? ` ${formatDate(tomorrow!.date, 'weekday')} starts with ${first.title}.` : ''}
      </p>
      {first && (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button type="button" className="btn" onClick={() => startTimerFor(first)}>
            <Play size={14} strokeWidth={2} className="fill-current" />
            Start {first.title} early
          </button>
          {flash && <span className="ml-auto text-sm text-ink-3">{flash}</span>}
        </div>
      )}
    </section>
  );
}
