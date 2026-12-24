/** Pieces of Today that every look shows but none needs to draw its own way. */
import { useMemo } from 'react';
import { unfinishedQuestions, type AppState, type ISODate } from '@core';
import { dueReviews } from '@core/captures';
import { classesOn } from '@core/ics';
import { Disclosure } from '../../../components/ui';
import { QueuePanel } from '../../../components/session';
import { DiscoveryStatus } from '../../../components/DiscoveryStatus';
import { useRevisitSettings } from '../../../state/revisit';
import { RecentActivity } from '../ActivityCards';
import { ClassesCard } from '../ClassesCard';
import { ReviewsCard } from '../ReviewsCard';
import { TomorrowCard } from '../RightRail';
import { RiskBanner } from '../RiskBanner';
import { Overview } from '../StatTiles';
import { SummaryCard } from '../SummaryCard';
import type { TodayLookProps } from './types';

/** Questions due for another go, 0 when Revisit is off. */
export function useRevisitDue(state: AppState, today: ISODate): number {
  const { enabled, afterDays } = useRevisitSettings();
  return useMemo(() => (enabled ? unfinishedQuestions(state, today, { afterDays }).filter((q) => q.due).length : 0), [state, today, enabled, afterDays]);
}

export function useClassCount(state: AppState, today: ISODate): number {
  return useMemo(() => classesOn(state.calendars, today).length, [state.calendars, today]);
}

/** Things that need attention before the list: deadlines at risk, and the queue of a live session. */
export function Urgent({ p, className = '' }: { p: TodayLookProps; className?: string }) {
  return (
    <div className={`flex flex-col gap-6 empty:hidden ${className}`}>
      <RiskBanner risks={p.risks} today={p.model.today} moduleName={(id) => (id ? p.modules.get(id)?.name : undefined)} />
      {p.sessionActive && <QueuePanel />}
    </div>
  );
}

/** Everything after the list: classes, today's summary once the day is done, module discovery and "More". */
export function Rest({ p, className = '' }: { p: TodayLookProps; className?: string }) {
  const { state, model } = p;
  const reviews = dueReviews(state, model.today).length;
  const summary = p.summaryDate && <SummaryCard state={state} date={p.summaryDate} today={model.today} watch={p.watch} onClose={p.onCloseSummary} />;
  // An earlier day's summary waits under More: the looks already say in a line what was done yesterday.
  const now = p.summaryDate === model.today || model.status === 'caught-up';
  return (
    <div className={`flex flex-col gap-8 ${className}`} id="today-rest">
      <ClassesCard state={state} today={model.today} />
      {now && summary}
      <DiscoveryStatus />
      {model.status !== 'caught-up' && (
        <Disclosure label="More" hint={reviews > 0 ? `${reviews} to review` : 'Overview, tomorrow, recent activity'} storageKey="lc:today-more">
          <div className="space-y-10 pb-2 pt-3">
            {!now && summary}
            <Overview s={p.stats} loggedTodayMin={model.totals.loggedTodayMin} />
            <div className="grid gap-10 md:grid-cols-2">
              <ReviewsCard state={state} today={model.today} />
              <TomorrowCard day={model.tomorrow} today={model.today} modules={p.modules} />
              <RecentActivity state={state} today={model.today} />
            </div>
            <a href="#/insights" className="inline-block text-sm text-ink-3 underline-offset-4 hover:text-ink hover:underline">
              Calendar, daily minutes and pace are in Insights
            </a>
          </div>
        </Disclosure>
      )}
    </div>
  );
}
