/** Sunsama-style board: one column per day from today, task cards, capacity bars, week and target dividers. */
import { forwardRef, Fragment, useMemo } from 'react';
import { Check, Moon, RotateCcw } from 'lucide-react';
import { diffDays, type AppState, type ISODate, type Module, type Plan, type PlanDay, type PlanTask } from '@core';
import { ModuleDot, ProgressBar, Tooltip } from '../../components/ui';
import { hue } from '../../components/ui/hue';
import { formatDate, formatMin, pct, relativeDay } from '../../lib/format';
import { Pill } from './controls';
import { partNumbers, plural, TOKENS, type PartInfo } from './simulate';

export const COLUMN_W = 260;
export const COLUMN_GAP = 8;

interface BoardProps {
  plan: Plan;
  state: AppState;
  today: ISODate;
  preview: boolean;
  /** Ids of today's tasks that are already finished. */
  done?: ReadonlySet<string>;
  onOpenTask: (t: PlanTask) => void;
  /** The round tick on a card: marks it done, or not done if it already was. */
  onQuickDone: (t: PlanTask) => void;
  onToggleDayOff: (date: ISODate, off: boolean) => void;
}

const HATCH = 'repeating-linear-gradient(135deg, var(--hatch) 0 1px, transparent 1px 9px)';

export const Board = forwardRef<HTMLDivElement, BoardProps>(function Board(
  { plan, state, today, preview, done, onOpenTask, onQuickDone, onToggleDayOff },
  ref,
) {
  const modules = useMemo(() => new Map(state.modules.map((m) => [m.id, m])), [state.modules]);
  const parts = useMemo(() => partNumbers(plan), [plan]);
  const start = state.settings.startDate;
  const totalWeeks = Math.max(1, Math.ceil(Math.round(state.settings.targetWeeks * 7) / 7));
  const spare = plan.finishDate ? diffDays(plan.finishDate, plan.targetDate) : 0;
  const lastDay = plan.days[plan.days.length - 1]?.date;
  const showTargetAfterLast = lastDay && lastDay < plan.targetDate;

  return (
    <div
      ref={ref}
      className="relative -mx-4 overflow-x-auto overscroll-x-contain px-4 pb-4 md:-mx-8 md:px-8"
      style={{ scrollPaddingLeft: 32, scrollbarWidth: 'thin' }}
      aria-label={preview ? 'Board (preview)' : 'Board'}
    >
      <div className="flex w-max items-stretch" style={{ gap: COLUMN_GAP }}>
        {plan.days.map((day, i) => {
          const offset = diffDays(start, day.date);
          const weekStart = i > 0 && offset > 0 && offset % 7 === 0;
          const prev = plan.days[i - 1];
          const crossesTarget = prev && prev.date <= plan.targetDate && day.date > plan.targetDate;
          return (
            <Fragment key={day.date}>
              {crossesTarget ? (
                <TargetDivider date={plan.targetDate} />
              ) : weekStart ? (
                <div aria-hidden className="w-px shrink-0 self-stretch bg-line" style={{ margin: `0 ${COLUMN_GAP / 2}px` }} />
              ) : null}
              <DayColumn
                day={day}
                today={today}
                weekLabel={
                  i === 0 || weekStart
                    ? offset < 0
                      ? null
                      : day.overTarget
                        ? `Week ${Math.floor(offset / 7) + 1}`
                        : `Week ${Math.floor(offset / 7) + 1} of ${totalWeeks}`
                    : null
                }
                modules={modules}
                parts={parts}
                done={done}
                onOpenTask={onOpenTask}
                onQuickDone={onQuickDone}
                onToggleDayOff={onToggleDayOff}
                override={state.availability.overrides[day.date]}
              />
            </Fragment>
          );
        })}
        {plan.days.length > 0 && plan.finishDate && (
          <FinishColumn finish={plan.finishDate} spare={spare} target={plan.targetDate} showTarget={!!showTargetAfterLast} />
        )}
      </div>
    </div>
  );
});

function TargetDivider({ date }: { date: ISODate }) {
  return (
    <div className="relative flex w-6 shrink-0 justify-center self-stretch" aria-label={`Target ${formatDate(date, 'short')}`}>
      <div aria-hidden className="absolute inset-y-0 border-l border-dashed border-warn/50" />
      <div
        className="relative mt-1 whitespace-nowrap bg-canvas py-1.5 text-2xs font-medium text-warn"
        style={{ writingMode: 'vertical-rl' }}
      >
        Target · {formatDate(date, 'short')}
      </div>
    </div>
  );
}

function FinishColumn({ finish, spare, target, showTarget }: { finish: ISODate; spare: number; target: ISODate; showTarget: boolean }) {
  return (
    <div className="flex shrink-0 flex-col justify-start pl-2 pt-1" style={{ width: 200 }}>
      <div className="flex items-center gap-2 text-sm text-ink-2">
        <span className="flex h-5 w-5 items-center justify-center rounded-full border border-line-strong text-ink-3">
          <Check size={12} strokeWidth={2} />
        </span>
        All caught up
      </div>
      <div className="mt-1 pl-7 text-xs text-ink-3">
        Last task {formatDate(finish, 'short')}
        {showTarget && spare > 0 && (
          <>
            <br />
            {plural(spare, 'day')} before the target ({formatDate(target, 'short')})
          </>
        )}
      </div>
    </div>
  );
}

interface DayColumnProps {
  day: PlanDay;
  today: ISODate;
  weekLabel: string | null;
  modules: Map<string, Module>;
  parts: Map<string, PartInfo>;
  done?: ReadonlySet<string>;
  override: number | undefined;
  onOpenTask: (t: PlanTask) => void;
  onQuickDone: (t: PlanTask) => void;
  onToggleDayOff: (date: ISODate, off: boolean) => void;
}

function DayColumn({ day, today, weekLabel, modules, parts, done, override, onOpenTask, onQuickDone, onToggleDayOff }: DayColumnProps) {
  const isToday = day.date === today;
  const rel = relativeDay(day.date, today);
  const planned = day.lectureMin + day.sheetMin;
  const cap = day.capacityMin;
  const off = cap <= 0;
  const over = planned > cap + 1;
  const free = Math.max(0, cap - planned);
  const scale = Math.max(cap, planned, 1);
  const markedOff = override === 0;

  return (
    <section
      data-day={day.date}
      aria-label={formatDate(day.date, 'long')}
      className={`group/day relative flex shrink-0 snap-start flex-col rounded-lg ${isToday ? 'bg-raised/40' : ''} ${
        day.overTarget ? 'bg-raised/20' : ''
      }`}
      style={{ width: COLUMN_W, backgroundImage: day.overTarget ? HATCH : undefined }}
    >
      {isToday && <div aria-hidden className="absolute inset-x-3 top-0 h-0.5 rounded-b-full bg-accent" />}
      <header className="px-3 pb-2.5 pt-3">
        <div className="flex h-4 items-center justify-between gap-2">
          <span className={`text-2xs font-medium ${isToday ? 'text-accent' : 'text-ink-3'}`}>
            {rel === 'Today' || rel === 'Tomorrow' ? rel : ''}
          </span>
          {weekLabel && <span className={`text-2xs ${day.overTarget ? 'text-warn/80' : 'text-ink-3'}`}>{weekLabel}</span>}
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <h3 className={`num text-base font-semibold ${day.overTarget ? 'text-ink-2' : 'text-ink'}`}>
            <span className={day.overTarget ? 'text-ink-3' : 'text-ink-2'}>{formatDate(day.date, 'weekday')}</span>{' '}
            {formatDate(day.date, 'short').slice(4)}
          </h3>
          <div className="flex items-center gap-1">
            <span className={`num text-xs ${over && !off ? 'text-bad' : 'text-ink-3'}`}>
              {off ? (planned > 0 ? formatMin(planned) : '') : `${formatMin(planned)} / ${formatMin(cap)}`}
            </span>
            <Tooltip content={markedOff ? 'Restore this day' : 'Make this a day off'} side="bottom">
              <button
                type="button"
                onClick={() => onToggleDayOff(day.date, !markedOff)}
                aria-label={markedOff ? `Restore ${formatDate(day.date, 'short')}` : `Make ${formatDate(day.date, 'short')} a day off`}
                className="flex h-6 w-6 items-center justify-center rounded-sm text-ink-3 opacity-0 transition-opacity duration-150 hover:bg-raised hover:text-ink focus-visible:opacity-100 group-hover/day:opacity-100 [@media(hover:none)]:opacity-100"
              >
                {markedOff ? <RotateCcw size={13} strokeWidth={1.75} /> : <Moon size={13} strokeWidth={1.75} />}
              </button>
            </Tooltip>
          </div>
        </div>
        {!off && (
          <ProgressBar
            className="mt-2"
            height={4}
            label={`${formatDate(day.date, 'short')} planned ${formatMin(planned)} of ${formatMin(cap)}`}
            segments={[
              { value: Math.min(day.lectureMin, scale) / scale, color: over ? TOKENS.bad : TOKENS.ink2 },
              { value: Math.min(day.sheetMin, Math.max(0, scale - day.lectureMin)) / scale, color: over ? TOKENS.bad : TOKENS.ink4 },
            ]}
          />
        )}
        {day.busyMin ? (
          <div className="num mt-1.5 text-2xs text-ink-3" title="Busy time from your imported calendar, already taken out of this day">
            {formatMin(day.busyMin)} in your calendar
          </div>
        ) : null}
        {day.revisitMin ? (
          <a href="#/revisit" className="num mt-1.5 block text-2xs text-ink-3 hover:text-ink" title="Questions due for another look, already taken out of this day">
            {formatMin(day.revisitMin)} to revisit
          </a>
        ) : null}
      </header>

      <div className="flex flex-1 flex-col gap-1.5 px-2 pb-2">
        {off ? (
          <div className={`mx-1 flex flex-col items-center justify-center rounded-md border border-dashed border-line/80 text-center ${day.tasks.length ? 'py-4' : 'flex-1 py-8'}`}>
            <Moon size={15} strokeWidth={1.75} className="text-ink-4" />
            <div className="mt-2 text-sm text-ink-2">{day.busyMin && !markedOff ? 'Calendar is full' : 'Day off'}</div>
            {markedOff && (
              <button type="button" onClick={() => onToggleDayOff(day.date, false)} className="mt-1 text-xs text-ink-3 underline-offset-2 hover:text-ink hover:underline">
                Restore
              </button>
            )}
          </div>
        ) : day.tasks.length === 0 ? (
          <div className="mx-1 rounded-md border border-dashed border-line/80 py-6 text-center text-sm text-ink-3">Nothing planned</div>
        ) : null}
        {/* A day off keeps what was finished on it. */}
        {day.tasks.map((t) => (
          <TaskCard key={t.id} task={t} module={modules.get(t.moduleId)} part={parts.get(t.id)} done={done?.has(t.id)} onOpen={onOpenTask} onQuickDone={onQuickDone} />
        ))}
        {!off && day.tasks.length > 0 && free >= 15 && (
          <div className="num px-1 pt-0.5 text-xs text-ink-3">{formatMin(free)} free</div>
        )}
      </div>
    </section>
  );
}

interface TaskCardProps {
  task: PlanTask;
  module?: Module;
  part?: PartInfo;
  done?: boolean;
  onOpen: (t: PlanTask) => void;
  onQuickDone: (t: PlanTask) => void;
}

export function partLabel(task: PlanTask, part?: PartInfo): string | null {
  if (part) return `Part ${part.part}/${part.total}`;
  if (task.isPartial) return `${pct(task.fraction)} of it`;
  return null;
}

function TaskCard({ task, module, part, done, onOpen, onQuickDone }: TaskCardProps) {
  const color = module?.color ?? TOKENS.ink3;
  const pl = partLabel(task, part);
  const what = task.isPartial ? `this part of ${task.title}` : task.title;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(task)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(task);
        }
      }}
      data-done={done || undefined}
      className={`group/card relative cursor-pointer rounded-md px-3 py-2.5 transition-colors duration-150 hover:bg-raised ${done ? 'bg-raised/25' : 'bg-raised/60'}`}
    >
      <div className="flex items-start gap-2">
        <div className={`min-w-0 flex-1 truncate text-sm font-medium ${done ? 'text-ink-3 line-through' : 'text-ink'}`}>{task.title}</div>
        <button
          type="button"
          aria-label={`Mark ${what} ${done ? 'not done' : 'done'}`}
          title={done ? 'Not done after all' : 'Mark done'}
          onClick={(e) => {
            e.stopPropagation();
            onQuickDone(task);
          }}
          style={done ? { backgroundColor: hue(color), borderColor: hue(color) } : undefined}
          className={`-mr-0.5 mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
            done ? 'text-canvas' : 'border-ink-3/50 text-transparent hover:border-good hover:text-good focus-visible:text-good'
          }`}
        >
          <Check size={11} strokeWidth={done ? 3 : 2.25} />
        </button>
      </div>
      <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-ink-3">
        <ModuleDot color={color} size={6} />
        <span className="min-w-0 truncate">{module?.name ?? 'Unknown module'}</span>
        {pl && <span className="shrink-0">·</span>}
        {pl && <span className="shrink-0">{pl}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-1">
          {task.late && !done && <Pill tone="bad">Late</Pill>}
          <span className={`num ${done ? 'text-ink-3' : 'text-ink-2'}`}>{formatMin(task.minutes)}</span>
        </span>
      </div>
    </div>
  );
}
