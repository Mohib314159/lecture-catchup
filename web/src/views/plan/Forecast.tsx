/** Forecast summary (finish vs target, workload, what's left) and the per-module forecast table. */
import { useMemo } from 'react';
import type { AppState, ModuleForecast, Plan } from '@core';
import { ModuleDot, ProgressBar } from '../../components/ui';
import { formatDate, formatHours, formatMin, pct } from '../../lib/format';
import { extraADay } from '../../lib/moreTime';
import { toast } from '../../lib/toast';
import { actions } from '../../state/store';
import { Pill } from './controls';
import { activeModules, finishText, loadText, plural, slackDays, TOKENS } from './simulate';

function slackCopy(plan: Plan): { text: string; tone: 'good' | 'warn' | 'bad' | 'neutral' } {
  const s = slackDays(plan);
  if (s === null) {
    if (plan.totals.remainingMin <= 0) return { text: 'Nothing left to plan', tone: 'neutral' };
    return { text: extraADay(plan) > 0 ? `Needs ${formatMin(extraADay(plan))} more a day` : 'Needs more time', tone: 'bad' };
  }
  if (s > 0) return { text: `${plural(s, 'day')} spare`, tone: 'good' };
  if (s === 0) return { text: 'Finishes on the target day', tone: 'warn' };
  return { text: `${plural(-s, 'day')} after target`, tone: 'bad' };
}

/** One line at the top of Plan: forecast finish against the target. The details sit in a disclosure below. */
export function PlanHeadline({ plan, preview, dayLabel }: { plan: Plan; preview: boolean; dayLabel: string }) {
  const slack = slackCopy(plan);
  const toneClass = { good: 'text-good', warn: 'text-warn', bad: 'text-bad', neutral: 'text-ink-3' }[slack.tone];
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="num font-display text-2xl font-semibold text-ink">
          {finishText(plan)}
        </h2>
        {(plan.finishDate || plan.totals.remainingMin > 0) && <span className={`text-sm font-medium ${toneClass}`}>{slack.text}</span>}
        {preview && <Pill tone="accent">Preview</Pill>}
      </div>
      <div className="num mt-1 text-sm text-ink-3">
        Target {formatDate(plan.targetDate, 'short')} · {dayLabel} · {loadText(plan) === 'No time' ? 'No study time before it' : `${loadText(plan)} of your available time`}
      </div>
    </div>
  );
}

export function loadTone(load: number): string {
  if (load > 1) return TOKENS.bad;
  if (load > 0.92) return TOKENS.warn;
  return TOKENS.ink2;
}

export function ForecastSummary({ plan, preview }: { plan: Plan; preview: boolean }) {
  const slack = slackCopy(plan);
  // From the plan, so archived modules are left out here as everywhere else.
  const lecturesLeft = plan.modules.reduce((a, m) => a + m.remainingLectures, 0);
  const sheetsLeft = plan.modules.reduce((a, m) => a + m.totalSheets - m.doneSheets, 0);
  const load = plan.loadFactor;
  const toneClass = { good: 'text-good', warn: 'text-warn', bad: 'text-bad', neutral: 'text-ink-3' }[slack.tone];

  return (
    <section className="rounded-lg bg-raised/40 p-5" aria-label="Forecast">
      <div className="flex items-center justify-between gap-3">
        <div className="label">Forecast finish</div>
        {preview && <Pill tone="accent">Preview</Pill>}
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <div className="num text-3xl font-semibold text-ink">{plan.finishDate ? formatDate(plan.finishDate, 'short') : plan.totals.remainingMin > 0 ? 'Not in reach' : 'Done'}</div>
        <div className={`text-sm font-medium ${toneClass}`}>{slack.text}</div>
      </div>
      <div className="mt-1 text-sm text-ink-3">
        Target <span className="num text-ink-2">{formatDate(plan.targetDate, 'short')}</span>
      </div>

      <div className="mt-5">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-ink-2">Workload</span>
          <span className="num text-ink-3">
            <span className="text-ink" style={{ color: load > 1 ? TOKENS.bad : undefined }}>
              {loadText(plan)}
            </span>{' '}
            {loadText(plan) === 'No time' ? 'before the target' : 'of available time'}
          </span>
        </div>
        <div className="relative mt-2">
          <ProgressBar value={Math.min(1, load)} color={loadTone(load)} height={6} label="Workload" />
          <div aria-hidden className="absolute -top-1 bottom-[-4px] w-px bg-line-strong" style={{ left: 'calc(100% - 1px)' }} />
        </div>
        <div className="mt-1.5 text-xs text-ink-3">
          {load > 1
            ? `${formatHours(plan.shortfallMin)} doesn't fit before the target.`
            : load > 0
              ? `${formatHours(Math.max(0, plan.totals.capacityToTargetMin - plan.totals.remainingMin))} of slack before the target.`
              : 'No work left before the target.'}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-3 gap-3">
        <MiniStat label="Lectures" value={String(lecturesLeft)} sub={`${plural(sheetsLeft, 'sheet')} left`} />
        <MiniStat label="Lecture time" value={formatHours(plan.totals.remainingLectureMin)} sub="at your speeds" />
        <MiniStat label="Sheet time" value={formatHours(plan.totals.remainingSheetMin)} sub="estimated" />
      </div>
    </section>
  );
}

function MiniStat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0">
      <div className="label leading-tight">{label}</div>
      <div className="num mt-1 truncate text-xl font-semibold text-ink">{value}</div>
      <div className="truncate text-xs text-ink-3">{sub}</div>
    </div>
  );
}

const PRIORITIES = [
  { value: 1, label: 'Low' },
  { value: 2, label: 'Med' },
  { value: 3, label: 'High' },
] as const;

/** Module priority, changed in place. Only the order of work changes: the target stays as it is. */
function PriorityToggle({ id, name, value }: { id: string; name: string; value: 1 | 2 | 3 }) {
  const set = (p: 1 | 2 | 3) => {
    if (p === value) return;
    actions.updateModule(id, { priority: p });
    const label = PRIORITIES.find((x) => x.value === p)!.label.replace('Med', 'normal').toLowerCase();
    toast(`${name}: ${label} priority`, { label: 'Undo', run: () => actions.updateModule(id, { priority: value }) });
  };
  return (
    <div role="radiogroup" aria-label={`${name} priority`} className="inline-flex h-6 items-center rounded-sm border border-line bg-raised p-0.5">
      {PRIORITIES.map((p) => {
        const on = p.value === value;
        return (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => set(p.value)}
            className={`h-full rounded-[4px] px-1.5 text-2xs font-medium transition-colors duration-150 ${on ? 'bg-overlay text-ink' : 'text-ink-3 hover:text-ink-2'}`}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

interface Row {
  id: string;
  name: string;
  color: string;
  priority: 1 | 2 | 3;
  lecturesLeft: number;
  lecturesTotal: number;
  sheetsLeft: number;
  done: number;
  forecast?: ModuleForecast;
}

// The progress column only appears on wide screens so the row fits at 1280 px.
const COLS = 'sm:grid-cols-[minmax(96px,1fr)_88px_76px_112px_72px] 2xl:grid-cols-[minmax(110px,1.2fr)_minmax(70px,1fr)_88px_76px_112px_72px]';

export function ModuleForecastTable({ plan, state }: { plan: Plan; state: AppState }) {
  const rows: Row[] = useMemo(() => {
    const byId = new Map(plan.modules.map((f) => [f.moduleId, f]));
    return activeModules(state).map((m) => {
      const ls = state.lectures.filter((l) => l.moduleId === m.id);
      const ss = state.sheets.filter((x) => x.moduleId === m.id);
      const lecturesLeft = ls.filter((l) => !l.done).length;
      return {
        id: m.id,
        name: m.name,
        color: m.color,
        priority: m.priority ?? 2,
        lecturesLeft,
        lecturesTotal: ls.length,
        sheetsLeft: ss.filter((x) => !x.done).length,
        done: ls.length ? (ls.length - lecturesLeft) / ls.length : 0,
        forecast: byId.get(m.id),
      };
    });
  }, [plan.modules, state]);

  return (
    <section className="flex min-w-0 flex-col rounded-lg bg-raised/40" aria-label="Modules">
      <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-4 px-5 pb-2 pt-4 ${COLS}`}>
        <div className="label">By module</div>
        <div className="label hidden 2xl:block">Lectures</div>
        <div className="label hidden sm:block">Left</div>
        <div className="label hidden sm:block">Finish</div>
        <div className="label hidden sm:block">Priority</div>
        <div className="label hidden text-right sm:block">Status</div>
      </div>
      {rows.length === 0 ? (
        <div className="px-5 pb-5 text-sm text-ink-3">No modules yet. Add them on the Modules page.</div>
      ) : (
        <ul className="flex-1 divide-y divide-line/70">
          {rows.map((r) => {
            const f = r.forecast;
            const finished = r.lecturesLeft === 0 && r.sheetsLeft === 0;
            const late = f && f.finishDate && f.finishDate > plan.targetDate;
            const status = finished ? (
              <Pill tone="neutral">Done</Pill>
            ) : !f || !f.finishDate ? (
              <Pill tone="neutral">Unplanned</Pill>
            ) : f.onTrack ? (
              <Pill tone="good">On track</Pill>
            ) : (
              <Pill tone="bad">{late ? 'Late' : 'At risk'}</Pill>
            );
            return (
              <li key={r.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-5 py-2.5 ${COLS}`}>
                <div className="flex min-w-0 items-center gap-2.5">
                  <ModuleDot color={r.color} />
                  <span className="truncate text-sm text-ink">{r.name}</span>
                </div>
                <div className="order-last col-span-2 flex items-center gap-2.5 sm:hidden 2xl:order-none 2xl:col-span-1 2xl:flex">
                  <ProgressBar value={r.done} color={r.color} height={4} label={`${r.name} lectures watched`} />
                  <span className="num w-9 shrink-0 text-right text-xs text-ink-3">{pct(r.done)}</span>
                </div>
                <div className="num hidden text-sm text-ink-2 sm:block">
                  {r.lecturesLeft}
                  <span className="text-ink-3"> lec</span>
                  {r.sheetsLeft > 0 && (
                    <>
                      <span className="text-ink-4"> · </span>
                      {r.sheetsLeft}
                      <span className="text-ink-3"> sh</span>
                    </>
                  )}
                </div>
                <div className="num hidden text-sm text-ink-2 sm:block">{f?.finishDate ? formatDate(f.finishDate, 'short') : '—'}</div>
                <div className="hidden sm:block">
                  <PriorityToggle id={r.id} name={r.name} value={r.priority} />
                </div>
                <div className="flex items-center justify-end gap-2">
                  <span className="num text-xs text-ink-3 sm:hidden">
                    {r.lecturesLeft} left{f?.finishDate ? ` · ${formatDate(f.finishDate, 'short')}` : ''}
                  </span>
                  {status}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
