import { useMemo } from 'react';
import { computeVelocity, today as todayFn } from '@core';
import { useAppState, usePlan } from '../../state/store';
import { formatDate, formatHours, formatMin } from '../../lib/format';
import { Stat } from '../../components/ui';
import { BurndownChart } from './BurndownChart';
import { DailyBars } from './DailyBars';
import { MonthHeatmap } from './MonthHeatmap';
import { VelocityChart } from './VelocityChart';
import { ModuleTable } from './ModuleTable';
import {
  buildBurndown,
  dailyAverage,
  dailyTotals,
  remainingNow,
  streaks,
  velocityRows,
  weekCompare,
} from './data';

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

export default function InsightsView() {
  const state = useAppState((s) => s);
  const plan = usePlan();
  const today = todayFn();

  const velocity = useMemo(() => computeVelocity(state), [state]);
  const remaining = remainingNow(plan, state, velocity);

  const week = useMemo(() => weekCompare(state.sessions, today), [state.sessions, today]);
  const streak = useMemo(() => streaks(state.sessions, today), [state.sessions, today]);
  const avg = useMemo(() => dailyAverage(state.sessions, today, 14), [state.sessions, today]);
  const last28 = useMemo(() => dailyTotals(state.sessions, today, 28), [state.sessions, today]);
  const burn = useMemo(() => {
    const now = new Date();
    return buildBurndown(state, plan, today, remaining, (now.getHours() + now.getMinutes() / 60) / 24);
  }, [state, plan, today, remaining]);
  const vrows = useMemo(() => velocityRows(state, velocity), [state, velocity]);
  const modules = state.modules.filter((m) => !m.archived);
  const goal = state.settings.lectureBand[0] + state.settings.sheetBand[0];

  const weekSub =
    week.lastWeekSoFar > 0
      ? `vs ${formatMin(week.lastWeekSoFar)} last week`
      : week.lastWeekFull > 0
        ? `vs ${formatMin(week.lastWeekFull)} all last week`
        : 'Nothing logged last week';

  const streakSub =
    streak.current > 0 && !streak.todayCounts
      ? '30 min today extends it'
      : streak.longest > streak.current
        ? `Longest ${days(streak.longest)}`
        : 'Days with 30 min or more';

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-4 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <section className="card grid grid-cols-2 lg:grid-cols-4">
        <div className="p-4 sm:p-5">
          <Stat label="Studied this week" value={formatMin(week.thisWeek)} sub={weekSub} />
        </div>
        <div className="border-l border-line p-4 sm:p-5">
          <Stat label="Current streak" value={days(streak.current)} sub={streakSub} />
        </div>
        <div className="border-t border-line p-4 sm:p-5 lg:border-l lg:border-t-0">
          <Stat
            label="Daily average"
            value={formatMin(avg.activeAvg)}
            sub={`${formatMin(avg.allAvg)} incl. days off`}
          />
        </div>
        <div className="border-l border-t border-line p-4 sm:p-5 lg:border-t-0">
          <Stat
            label="Remaining"
            value={formatHours(remaining)}
            sub={
              remaining <= 0
                ? 'All caught up'
                : plan.finishDate
                  ? `Finish ${formatDate(plan.finishDate, 'short')}`
                  : `Target ${formatDate(plan.targetDate, 'short')}`
            }
          />
        </div>
      </section>

      <BurndownChart data={burn} today={today} />
      <DailyBars days={last28} modules={modules} goalMin={goal} today={today} />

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
