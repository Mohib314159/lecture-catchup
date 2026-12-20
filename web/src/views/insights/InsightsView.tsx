import { useMemo } from 'react';
import { computeVelocity, today as todayFn } from '@core';
import { useAppState, useExtensionData, usePlan } from '../../state/store';
import { formatMin, pct } from '../../lib/format';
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

export default function InsightsView() {
  const state = useAppState((s) => s);
  const ext = useExtensionData();
  const plan = usePlan();
  const today = todayFn();

  const velocity = useMemo(() => computeVelocity(state), [state]);
  const remaining = remainingNow(plan, state, velocity);

  const week = useMemo(() => weekCompare(state.sessions, today), [state.sessions, today]);
  const video = useMemo(() => videoMinutes(ext?.watch, mondayOf(today), today), [ext?.watch, today]);
  const comp = useMemo(() => completionBreakdown(state), [state]);
  const qs = useMemo(() => questionStats(state), [state]);
  const last28 = useMemo(() => dailyTotals(state.sessions, today, 28), [state.sessions, today]);
  const burn = useMemo(() => {
    const now = new Date();
    return buildBurndown(state, plan, today, remaining, (now.getHours() + now.getMinutes() / 60) / 24);
  }, [state, plan, today, remaining]);
  const vrows = useMemo(() => velocityRows(state, velocity), [state, velocity]);
  const modules = state.modules.filter((m) => !m.archived);

  const weekSub =
    week.lastWeekSoFar > 0
      ? `vs ${formatMin(week.lastWeekSoFar)} last week`
      : week.lastWeekFull > 0
        ? `vs ${formatMin(week.lastWeekFull)} all last week`
        : 'Nothing logged last week';

  const compSub = [comp.watched ? `${comp.watched} watched` : '', comp.marked ? `${comp.marked} marked` : '', comp.bulk ? `${comp.bulk} bulk` : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-4 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      {/* Separate measures, never blended: logged study time, measured video time, completion by source, questions. */}
      <section className="card grid grid-cols-2 lg:grid-cols-4">
        <div className="p-4 sm:p-5">
          <Stat label="Studied this week" value={formatMin(week.thisWeek)} sub={weekSub} />
        </div>
        <div className="border-l border-line p-4 sm:p-5">
          <Stat
            label="Video watched this week"
            value={video == null ? 'Not measured' : formatMin(video)}
            sub={video == null ? 'Needs the extension on Echo360' : `Coverage ${pct(comp.coverage)} of all recordings`}
          />
        </div>
        <div className="border-t border-line p-4 sm:p-5 lg:border-l lg:border-t-0">
          <Stat label="Lectures done" value={`${comp.done} of ${comp.total}`} sub={compSub || 'None yet'} />
        </div>
        <div className="border-l border-t border-line p-4 sm:p-5 lg:border-t-0">
          <Stat
            label="Solved on your own"
            value={qs.attempted ? `${qs.solved} of ${qs.attempted}` : '0'}
            sub={qs.attempted ? `${qs.attempted} attempted · ${qs.withHelp} with help` : 'No questions tracked yet'}
          />
        </div>
      </section>

      <BurndownChart data={burn} today={today} />
      {/* No "goal met" line: the plan's band is not a daily quota. */}
      <DailyBars days={last28} modules={modules} goalMin={0} today={today} />

      <div className="grid gap-4 xl:grid-cols-12 [&>div>.card]:h-full">
        <div className="min-w-0 xl:col-span-7">
          <MonthHeatmap state={state} today={today} planDays={plan.days} />
        </div>
        <div className="min-w-0 xl:col-span-5">
          <VelocityChart rows={vrows} />
        </div>
      </div>

      <ModuleTable state={state} plan={plan} />
    </div>
  );
}
