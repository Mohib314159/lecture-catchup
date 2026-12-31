import { useMemo } from 'react';
import { computeVelocity, weekday } from '@core';
import { savedMinutes } from '@core/saved';
import { isExtension, useAppState, useExtensionData, usePlan, useToday } from '../../state/store';
import { formatDate, formatMin, pct } from '../../lib/format';
import { Stat } from '../../components/ui';
import { BurndownChart } from './BurndownChart';
import { DailyBars } from './DailyBars';
import { MonthHeatmap } from './MonthHeatmap';
import { VelocityChart } from './VelocityChart';
import { ModuleTable } from './ModuleTable';
import {
  buildBurndown,
  completionBreakdown,
  dailyTotals,
  mondayOf,
  questionStats,
  remainingNow,
  velocityRows,
  videoMinutes,
  weekCompare,
} from './data';

const LINK = 'inline-block font-medium text-ink-2 underline decoration-ink-4 underline-offset-4 hover:text-ink';

export default function InsightsView() {
  const state = useAppState((s) => s);
  const ext = useExtensionData();
  const plan = usePlan();
  const today = useToday();

  const velocity = useMemo(() => computeVelocity(state), [state]);
  const remaining = remainingNow(plan, state, velocity);

  const week = useMemo(() => weekCompare(state.sessions, today), [state.sessions, today]);
  const video = useMemo(() => videoMinutes(ext?.watch, mondayOf(today), today), [ext?.watch, today]);
  const saved = useMemo(() => savedMinutes(ext?.watch) ?? 0, [ext?.watch]);
  const comp = useMemo(() => completionBreakdown(state), [state]);
  const qs = useMemo(() => questionStats(state), [state]);
  const last28 = useMemo(() => dailyTotals(state.sessions, today, 28), [state.sessions, today]);
  const burn = useMemo(() => {
    const now = new Date();
    return buildBurndown(state, plan, today, remaining, (now.getHours() + now.getMinutes() / 60) / 24);
  }, [state, plan, today, remaining]);
  const vrows = useMemo(() => velocityRows(state, velocity), [state, velocity]);
  const modules = state.modules.filter((m) => !m.archived);

  // The same days of last week, so that a Tuesday is not held against a whole week. On a Sunday that is all of it.
  const weekSub =
    week.lastWeekSoFar > 0
      ? `vs ${formatMin(week.lastWeekSoFar)} ${weekday(today) === 0 ? '' : `by ${formatDate(today, 'short').slice(0, 3)} `}last week`
      : week.lastWeekFull > 0
        ? `vs ${formatMin(week.lastWeekFull)} all last week`
        : 'Nothing logged last week';

  const compSub = [comp.watched ? `${comp.watched} watched` : '', comp.marked ? `${comp.marked} marked` : '', comp.bulk ? `${comp.bulk} bulk` : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-6 px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
      {/* Separate measures, never blended: logged study time, measured video time, completion by source, questions.
          Plain figures, no boxes: the charts below carry the detail. */}
      <section aria-label="This week" className="grid grid-cols-2 gap-x-8 gap-y-6 pb-2 lg:grid-cols-4">
        <Stat label="Studied this week" value={formatMin(week.thisWeek)} sub={weekSub} />
        <Stat
          label="Video watched this week"
          value={video == null ? 'Not measured' : formatMin(video)}
          sub={video == null ? isExtension ? 'Counts once you watch on Echo360' : 'Needs the extension on Echo360' : `Coverage ${pct(comp.coverage)} of all recordings`}
        />
        <Stat label="Lectures done" value={`${comp.done} of ${comp.total}`} sub={compSub || 'None yet'} />
        <Stat
          label="Solved on your own"
          value={qs.attempted ? `${qs.solved} of ${qs.attempted}` : '0'}
          sub={qs.attempted ? `${qs.attempted} attempted · ${qs.withHelp} with help` : 'No questions tracked yet'}
        />
      </section>

      {modules.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 text-sm">
          <a href="#/recap" className={LINK}>
            Recap: your week, month or term
          </a>
          <a href="#/damage" className={LINK}>
            Damage report: how far behind, in plain numbers
          </a>
          {saved >= 1 && <p className="text-ink-3">About {formatMin(saved)} saved so far by playing faster than normal speed.</p>}
        </div>
      )}

      <BurndownChart data={burn} today={today} />
      {/* No "goal met" line: the plan's band is not a daily quota. */}
      <DailyBars days={last28} modules={modules} goalMin={0} today={today} />

      <div className="grid gap-6 xl:grid-cols-12 [&>div>.card]:h-full">
        <div className="min-w-0 xl:col-span-7">
          <MonthHeatmap key={today} state={state} today={today} planDays={plan.days} />
        </div>
        <div className="min-w-0 xl:col-span-5">
          <VelocityChart rows={vrows} />
        </div>
      </div>

      <ModuleTable state={state} plan={plan} />
    </div>
  );
}
