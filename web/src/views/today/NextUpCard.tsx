/**
 * The hero of Today: the one thing to do now and one big action.
 * - Idle: "Start studying" runs the focus session from this task (same as the old Start studying bar).
 * - Timer running on this task (outside a session): the clock, then Done / Open / Stop / Discard.
 * - Session active: where the session is, and the way back to it.
 * Secondary actions are quiet text buttons; their keys (Enter, T, X) are in the shortcuts sheet.
 */
import { Check, ExternalLink, Pause, Play, Square, Timer, X } from 'lucide-react';
import type { PlanDay } from '@core';
import { formatClock, formatDate, formatMin, pct } from '../../lib/format';
import { ModuleDot, ProgressBar, Tooltip, tok } from '../../components/ui';
import { timer, type TimerSnapshot } from '../../state/timer';
import { session, type SessionSnapshot } from '../../state/session';
import { progressWords, type Row } from './model';
import { openTask } from '../../state/workspace';

const ICON = { size: 16, strokeWidth: 1.75 } as const;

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
    if (row.coverageNote) parts.push(row.coverageNote);
    else if (w > 0.01 && w < 0.99) parts.push(progressWords(row), `~${formatMin(row.minutes)} left with notes`);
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

/** Big primary button used by every hero state. */
function Primary({ onClick, icon, label, meta, title }: { onClick: () => void; icon: React.ReactNode; label: string; meta?: string; title?: string }) {
  return (
    <button type="button" className="btn-primary h-12 gap-2.5 rounded-lg px-5 text-base" onClick={onClick} title={title}>
      {icon}
      {label}
      {meta && <span className="num font-medium opacity-70">{meta}</span>}
    </button>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-3">{children}</div>;
}

interface Props {
  row: Row;
  t: TimerSnapshot;
  lectureCount?: number;
  flash?: string | null;
  /** True when "Start studying" will begin with this row (it is first in today's queue). */
  canStartSession: boolean;
  onToggle: (row: Row) => void;
  onStop: () => void;
}

export function NextUpCard({ row, t, lectureCount, flash, canStartSession, onToggle, onStop }: Props) {
  const running = t.running && t.task?.refId === row.refId && t.task?.kind === row.kind;
  const plannedSec = Math.max(60, row.minutes * 60);
  const isLecture = row.kind === 'lecture';
  const over = running && t.elapsedSec > plannedSec;
  const canOpen = !isLecture || !!row.url;
  const openLabel = isLecture ? 'Open lecture' : 'Open sheet';

  const open = canOpen ? (
    <button type="button" className="btn-ghost" onClick={() => openRow(row)} title={`${openLabel} without starting a session (Enter)`}>
      <ExternalLink {...ICON} />
      {openLabel}
    </button>
  ) : (
    <Tooltip content="Link Echo360 in Backlog to open recordings">
      <button type="button" className="btn-ghost cursor-not-allowed opacity-50 hover:bg-transparent hover:text-ink-2" disabled aria-disabled>
        <ExternalLink {...ICON} />
        {openLabel}
      </button>
    </Tooltip>
  );

  let primary: React.ReactNode;
  let secondary: React.ReactNode;
  if (running) {
    primary = <Primary onClick={() => onToggle(row)} icon={<Check size={18} strokeWidth={2} />} label="Mark done" title="Mark done and log the time (X)" />;
    secondary = (
      <>
        {canOpen && open}
        <button type="button" className="btn-ghost" onClick={onStop} title="Stop and log the time (T)">
          <Square size={14} strokeWidth={2} className="fill-current" />
          Stop
        </button>
        <button type="button" className="btn-ghost" onClick={() => timer.discard()} title="Stop without logging">
          <X {...ICON} />
          Discard
        </button>
      </>
    );
  } else {
    primary = canStartSession ? (
      <Primary
        onClick={() => session.start()}
        icon={<Play size={18} strokeWidth={2} className="fill-current" />}
        label="Start studying"
        meta={formatMin(row.minutes)}
        title="Opens this, runs the timer and moves through today's list"
      />
    ) : canOpen ? (
      <Primary onClick={() => openRow(row)} icon={<ExternalLink size={18} strokeWidth={2} />} label={openLabel} meta={formatMin(row.minutes)} title={`${openLabel} (Enter)`} />
    ) : (
      <Primary onClick={() => startTimerFor(row)} icon={<Play size={18} strokeWidth={2} className="fill-current" />} label="Start timer" meta={formatMin(row.minutes)} title="Start timer (T)" />
    );
    // The primary already opens (no session) or starts the timer (nothing to open): don't repeat it.
    const primaryOpens = !canStartSession && canOpen;
    const primaryTimes = !canStartSession && !canOpen;
    secondary = (
      <>
        {!primaryOpens && open}
        {!primaryTimes && (
          <button type="button" className="btn-ghost" onClick={() => startTimerFor(row)} title="Start a timer only (T)">
            <Timer {...ICON} />
            Timer
          </button>
        )}
        <button type="button" className="btn-ghost" onClick={() => onToggle(row)} title="Mark done (X)">
          <Check {...ICON} />
          Done
        </button>
      </>
    );
  }

  return (
    <section className="min-w-0" aria-label="Next up">
      <Eyebrow>
        <span className={running ? 'font-medium text-accent' : ''}>{running ? 'In progress' : 'Up next'}</span>
        <span aria-hidden>·</span>
        <span className="inline-flex min-w-0 items-center gap-2 text-ink-2">
          <ModuleDot color={row.color} />
          <span className="truncate">{row.moduleName}</span>
        </span>
        {isLecture && row.lecture && lectureCount ? (
          <span className="num shrink-0">
            {row.lecture.index} of {lectureCount}
          </span>
        ) : null}
        {row.late && <span className="font-medium text-bad">Late</span>}
      </Eyebrow>

      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="min-w-0">
          <h2 className="line-clamp-2 font-display text-[34px] font-semibold leading-[40px] tracking-[-0.025em] text-ink">
            {row.title}
            {!isLecture && row.part && row.part.n > 1 && (
              <span className="num ml-3 align-middle text-lg font-normal text-ink-3">
                {row.part.k}/{row.part.n}
              </span>
            )}
          </h2>
          <p className="mt-2 text-base text-ink-3">{detailLine(row)}</p>
        </div>
        {running && (
          <div className="shrink-0 sm:text-right">
            <div className={`num font-display text-[34px] font-semibold leading-[40px] ${over ? 'text-warn' : 'text-ink'}`}>{mmss(t.elapsedSec)}</div>
            <div className="num mt-0.5 text-sm text-ink-3">
              {over ? `${formatMin((t.elapsedSec - plannedSec) / 60)} over the ${formatMin(row.minutes)} planned` : `of ${formatMin(row.minutes)} planned`}
            </div>
          </div>
        )}
      </div>

      {running ? (
        <ProgressBar value={t.elapsedSec / plannedSec} color={over ? tok('warn') : tok('accent')} height={3} className="mt-5 max-w-md" label="Time against plan" />
      ) : isLecture && row.watchedFraction > 0.01 && row.watchedFraction < 0.99 ? (
        <ProgressBar value={row.watchedFraction} color={row.color} height={3} className="mt-5 max-w-md" label={row.markedByHand ? 'Marked done' : 'Watched'} />
      ) : null}

      <div className="mt-7 flex flex-wrap items-center gap-x-1 gap-y-2">
        <span className="mr-3">{primary}</span>
        {secondary}
        {flash && <span className="ml-auto text-sm text-ink-3" role="status">{flash}</span>}
      </div>
    </section>
  );
}

/** Hero while a focus session is running: where it is, and the way back. */
export function SessionHero({ snap, moduleName, color, flash }: { snap: SessionSnapshot; moduleName: string; color: string; flash?: string | null }) {
  const c = snap.current;
  const paused = snap.phase === 'paused' || snap.phase === 'break';
  const label =
    snap.phase === 'break' ? 'On a break' : snap.phase === 'paused' ? 'Paused' : snap.phase === 'transition' ? 'Choose what is next' : 'Studying now';
  return (
    <section className="min-w-0" aria-label="Study session">
      <Eyebrow>
        <span className="font-medium text-accent">{label}</span>
        {c && (
          <>
            <span aria-hidden>·</span>
            <span className="inline-flex min-w-0 items-center gap-2 text-ink-2">
              <ModuleDot color={color} />
              <span className="truncate">{moduleName}</span>
            </span>
          </>
        )}
      </Eyebrow>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <h2 className="line-clamp-2 min-w-0 font-display text-[34px] font-semibold leading-[40px] tracking-[-0.025em] text-ink">{c?.title ?? 'Session'}</h2>
        {snap.phase === 'running' && (
          <div className="shrink-0 sm:text-right">
            <div className="num font-display text-[34px] font-semibold leading-[40px] text-ink">{mmss(snap.elapsedSec)}</div>
            {snap.estMin > 0 && <div className="num mt-0.5 text-sm text-ink-3">of {formatMin(snap.estMin)} planned</div>}
          </div>
        )}
      </div>
      <div className="mt-7 flex flex-wrap items-center gap-x-1 gap-y-2">
        <span className="mr-3">
          <Primary
            onClick={() => (paused ? session.resume() : session.reopenCurrent())}
            icon={paused ? <Play size={18} strokeWidth={2} className="fill-current" /> : <ExternalLink size={18} strokeWidth={2} />}
            label={paused ? 'Resume' : 'Back to it'}
          />
        </span>
        {snap.phase === 'running' && (
          <button type="button" className="btn-ghost" onClick={() => session.pause()}>
            <Pause {...ICON} />
            Pause
          </button>
        )}
        {flash && <span className="ml-auto text-sm text-ink-3" role="status">{flash}</span>}
      </div>
    </section>
  );
}

/** Shown when today's list is finished but work remains. */
export function DayDoneCard({ doneMin, count, tomorrow, flash }: { doneMin: number; count: number; tomorrow?: PlanDay; flash?: string | null }) {
  const first = tomorrow?.tasks[0];
  return (
    <section className="min-w-0" aria-label="Next up">
      <Eyebrow>
        <span>Today</span>
      </Eyebrow>
      <h2 className="mt-3 font-display text-[34px] font-semibold leading-[40px] tracking-[-0.025em] text-ink">
        {count > 0 ? "Today's list is done" : 'Nothing planned today'}
      </h2>
      <p className="mt-2 text-base text-ink-3">
        {count > 0 ? `${count} ${count === 1 ? 'task' : 'tasks'}, ${formatMin(doneMin)} of planned work.` : 'This is a day off in your availability.'}
        {first ? ` ${formatDate(tomorrow!.date, 'weekday')} starts with ${first.title}.` : ''}
      </p>
      {first && (
        <div className="mt-7 flex flex-wrap items-center gap-2">
          <button type="button" className="btn h-11 px-4" onClick={() => startTimerFor(first)}>
            <Play size={16} strokeWidth={2} className="fill-current" />
            Start {first.title} early
          </button>
          {flash && <span className="ml-auto text-sm text-ink-3" role="status">{flash}</span>}
        </div>
      )}
    </section>
  );
}
