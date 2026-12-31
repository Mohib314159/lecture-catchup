import { ArrowRight } from 'lucide-react';
import type { Plan } from '@core';
import { formatDate, formatHours, formatLeft, formatMin, pct } from '../../lib/format';
import { planStatus, type OverallProgress as Progress, type PlanStatus } from '../../lib/progress';
import { ui, useOpenPanel } from '../../lib/ui';
import { navigate } from '../../router';
import { plural } from '../../share/words';
import { Modal, ModuleDot, ProgressBar, hue, tint } from '../ui';

const TONE: Record<PlanStatus['tone'], string> = {
  good: 'text-good',
  warn: 'text-warn',
  bad: 'text-bad',
  neutral: 'text-ink-3',
};
const DOT: Record<PlanStatus['tone'], string> = { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad', neutral: 'bg-ink-4' };

export function StatusPill({ status, className = '' }: { status: PlanStatus; className?: string }) {
  return (
    <span className={`inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-medium ${TONE[status.tone]} ${className}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[status.tone]}`} />
      {status.label}
    </span>
  );
}

/** Module segments sized by share of total work, each filled by that module's completion. */
export function SegmentedProgress({ progress, height = 6, gap = 2 }: { progress: Progress; height?: number; gap?: number }) {
  if (progress.empty) return <div className="w-full rounded-full bg-raised" style={{ height }} />;
  return (
    <div
      className="flex w-full"
      style={{ height, gap }}
      role="progressbar"
      aria-label="Overall progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress.doneFraction * 100)}
    >
      {progress.modules
        .filter((m) => m.totalMin > 0)
        .map((m, i, arr) => (
          <div
            key={m.id}
            className="relative h-full overflow-hidden"
            style={{
              flexGrow: m.totalMin,
              flexBasis: 0,
              minWidth: 4,
              backgroundColor: tint(m.color, 18),
              borderTopLeftRadius: i === 0 ? height : 1,
              borderBottomLeftRadius: i === 0 ? height : 1,
              borderTopRightRadius: i === arr.length - 1 ? height : 1,
              borderBottomRightRadius: i === arr.length - 1 ? height : 1,
            }}
            title={`${m.name}: ${pct(m.doneFraction)} done`}
          >
            <div
              className="h-full transition-[width] duration-150 ease-snappy"
              style={{ width: `${Math.min(100, m.doneFraction * 100)}%`, backgroundColor: hue(m.color) }}
            />
          </div>
        ))}
    </div>
  );
}

function summary(progress: Progress, plan: Plan): string {
  if (progress.empty) return 'Add modules to see what is left';
  if (progress.allDone) return 'Everything done';
  const parts = [`${pct(progress.doneFraction)} done`, `${formatLeft(progress.planLeftMin)} left`];
  if (plan.finishDate) parts.push(`finish ${formatDate(plan.finishDate, 'short')}`);
  return parts.join(' · ');
}

/** Header block: text line, status pill and the segmented bar. Click opens the breakdown. */
export function HeaderProgress({ progress, plan }: { progress: Progress; plan: Plan }) {
  const status = planStatus(plan, progress);
  const text = summary(progress, plan);
  return (
    <>
      {/* ≥ md: full block */}
      <button
        type="button"
        onClick={ui.openProgress}
        className="group hidden w-[clamp(350px,30vw,380px)] [@container(max-width:700px)]:w-[240px] flex-col gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 hover:bg-raised/60 md:flex [@container(max-width:560px)]:!hidden"
        aria-label={`Overall progress: ${text}. ${status.label}. Show breakdown`}
        title={text}
      >
        <div className="flex w-full items-center gap-2">
          {/* Parts that do not fit drop out whole, last first, instead of being cut mid-word. */}
          <span className="num flex h-4 min-w-0 flex-1 flex-wrap overflow-hidden whitespace-pre text-xs text-ink-3">
            {text.split(' · ').map((part, i) => (
              <span key={part} className={i ? '' : 'font-medium text-ink'}>
                {i ? ` · ${part}` : part}
              </span>
            ))}
          </span>
          <StatusPill status={status} className="h-5 px-0 text-2xs" />
        </div>
        <SegmentedProgress progress={progress} height={4} />
      </button>

      {/* < md: compact */}
      <button
        type="button"
        onClick={ui.openProgress}
        className="lc-header-progress flex items-center gap-2 whitespace-nowrap rounded px-1.5 py-1 md:hidden [@container(max-width:560px)]:!flex"
        aria-label={`Overall progress: ${text}. ${status.label}. Show breakdown`}
      >
        <span className="num text-xs text-ink-2">
          <span className="font-medium text-ink">{pct(progress.doneFraction)}</span>
          {!progress.empty && !progress.allDone && <span className="text-ink-3"> · {formatLeft(progress.planLeftMin)} left</span>}
        </span>
        <span className={`h-2 w-2 rounded-full ${DOT[status.tone]}`} aria-hidden />
      </button>
    </>
  );
}

export function ProgressBreakdown({ progress, plan }: { progress: Progress; plan: Plan }) {
  const open = useOpenPanel() === 'progress';
  const status = planStatus(plan, progress);
  return (
    <Modal open={open} onClose={ui.close} title="How much is left" width={640}>
      <div className="grid grid-cols-3 gap-4">
        <div>
          <div className="label">Done</div>
          <div className="num mt-1.5 text-2xl font-semibold text-ink sm:text-3xl">{pct(progress.doneFraction)}</div>
          <div className="num mt-0.5 text-sm text-ink-3">
            {formatLeft(progress.doneMin)} of {formatLeft(progress.totalMin)}
          </div>
        </div>
        <div>
          <div className="label">Left</div>
          <div className="num mt-1.5 text-2xl font-semibold text-ink sm:text-3xl">{formatLeft(progress.planLeftMin)}</div>
          <div className="num mt-0.5 text-sm text-ink-3">
            {plural(progress.lecturesLeft, 'lecture')}<span className="hidden sm:inline"> · {plural(progress.sheetsLeft, 'sheet')}</span>
          </div>
        </div>
        <div>
          <div className="label">Finish</div>
          <div className="num mt-1.5 text-2xl font-semibold text-ink sm:text-3xl">
            {plan.finishDate ? formatDate(plan.finishDate, 'short').replace(/^\w+ /, '') : progress.allDone ? 'Done' : '—'}
          </div>
          <div className="num mt-0.5 text-sm text-ink-3">Target {formatDate(plan.targetDate, 'short').replace(/^\w+ /, '')}</div>
        </div>
      </div>

      <div className="mt-5">
        <SegmentedProgress progress={progress} height={8} />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-ink-2">
        <StatusPill status={status} />
        {!plan.feasible && plan.shortfallMin > 0 && (
          <span className="num text-ink-3">{formatMin(plan.shortfallMin)} does not fit before the target</span>
        )}
        {plan.feasible && plan.finishDate && !progress.allDone && (
          <span className="num text-ink-3">
            Finishing {formatDate(plan.finishDate, 'long')}
          </span>
        )}
      </div>

      {progress.modules.length > 0 ? (
        <div className="mt-5 border-t border-line">
          <div className="hidden grid-cols-[minmax(0,1fr)_88px_64px_92px] gap-3 py-2.5 sm:grid">
            <span className="label">Module</span>
            <span className="label text-right">Lectures</span>
            <span className="label text-right">Left</span>
            <span className="label text-right">Finish</span>
          </div>
          {progress.modules.map((m) => {
            const f = m.forecast;
            const empty = m.totalLectures + m.totalSheets === 0;
            const done = !empty && m.lecturesLeft === 0 && m.sheetsLeft === 0;
            const left = f ? f.remainingLectureMin + f.remainingSheetMin : m.leftMin;
            return (
              <div key={m.id} className="border-t border-line py-3 first:border-t-0 sm:first:border-t">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,1fr)_88px_64px_92px]">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ModuleDot color={m.color} />
                    <span className="truncate text-sm font-medium text-ink">{m.name}</span>
                    <span className="num text-xs text-ink-3">{pct(m.doneFraction)}</span>
                  </div>
                  <span className="num text-right text-sm text-ink-2 sm:hidden">
                    {empty ? 'Empty' : done ? 'Done' : `${m.lecturesLeft} left · ${formatHours(left)}`}
                  </span>
                  <span className="num hidden text-right text-sm text-ink-2 sm:block">
                    {m.lecturesLeft}
                    <span className="text-ink-4"> / {m.totalLectures}</span>
                  </span>
                  <span className="num hidden text-right text-sm text-ink-2 sm:block">{formatHours(left)}</span>
                  <span className={`num hidden text-right text-sm sm:block ${f && !f.onTrack ? 'text-warn' : 'text-ink-2'}`}>
                    {empty ? 'Empty' : done ? 'Done' : f?.finishDate ? formatDate(f.finishDate, 'short') : '—'}
                  </span>
                </div>
                <ProgressBar value={m.doneFraction} color={m.color} height={4} className="mt-2" label={`${m.name} progress`} />
                <div className="num mt-1.5 text-xs text-ink-3 sm:hidden">
                  {empty ? 'Empty' : done ? 'Done' : f?.finishDate ? `Finish ${formatDate(f.finishDate, 'short')}` : ''}
                  {m.sheetsLeft > 0 && `${f?.finishDate ? ' · ' : ''}${plural(m.sheetsLeft, 'sheet')} left`}
                </div>
                {m.sheetsLeft > 0 && (
                  <div className="num mt-1.5 hidden text-xs text-ink-3 sm:block">
                    {m.sheetsLeft} of {plural(m.totalSheets, 'sheet')} left
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-5 border-t border-line pt-5 text-sm text-ink-3">No modules yet. Add one to see a breakdown.</div>
      )}

      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          className="btn"
          onClick={() => {
            ui.close();
            navigate(progress.modules.length ? 'plan' : 'backlog');
          }}
        >
          {progress.modules.length ? 'Open plan' : 'Go to Modules'}
          <ArrowRight size={14} strokeWidth={1.75} />
        </button>
      </div>
    </Modal>
  );
}
