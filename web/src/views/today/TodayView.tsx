import { lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { deadlineRisks, type DeadlineRisk } from '@core';
import { formatHours, formatMin } from '../../lib/format';
import { sheetsHeading } from '../../lib/sheetWord';
import { NothingYet } from '../../components/status/NothingYet';
import { Disclosure, EmptyState } from '../../components/ui';
import { QueuePanel } from '../../components/session';
import { useModuleInfo, useTodayQueue } from '../../components/session/shared';
import { useAppState, useExtensionData, usePlan } from '../../state/store';
import { useSession } from '../../state/session';
import { dueReviews } from '@core/captures';
import { timer, useTimer } from '../../state/timer';
import { toggleRow } from './complete';
import { useLedger } from './ledger';
import { buildTodayModel, type DayDone, type Row } from './model';
import { DayDoneCard, NextUpCard, SessionHero, openRow, startTimerFor } from './NextUpCard';
import { TodayProgress } from './ProgressCard';
import { Overview } from './StatTiles';
import { RecentActivity } from './ActivityCards';
import { needAttention, RiskBanner } from './RiskBanner';
import { MvdModal, clearShortDay } from './MvdModal';
import { SummaryCard, dueSummaryDate, rememberPlanned } from './SummaryCard';
import { ReviewsCard } from './ReviewsCard';
import { ClassesCard } from './ClassesCard';
import { RevisitCard } from './RevisitCard';
import { ResumeCard } from './ResumeCard';
import { todayStats } from './stats';
import { TaskGroup } from './TaskList';
import { TomorrowCard } from './RightRail';
import { DiscoveryStatus } from '../../components/DiscoveryStatus';
import { LookSkeleton, TodaySkeleton } from './TodaySkeleton';
import { useLook, type Look } from '../../components/shell/appearance';
import { caughtUpHero, dayDoneHero, sessionHero, taskHero, type Hero } from './looks/hero';
import type { TodayLookProps } from './looks/types';
import { BandToday } from './looks/Band';

// Lazy, so its fonts and styles stay out of the first load.
const PadToday = lazy(() => import('./looks/Pad'));
const ProofToday = lazy(() => import('./looks/Proof'));

/** The looks other than the original, which is drawn below. All of them get the same data and actions. */
const LOOK_VIEWS: Record<Exclude<Look, 'classic'>, ComponentType<TodayLookProps>> = { band: BandToday, pad: PadToday, proof: ProofToday };
/** Looks that draw finished tasks after the others, so the keyboard walks the list in the order it is seen. */
const DONE_LAST: Look[] = ['pad'];

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function goTo(hash: string) {
  window.location.hash = hash;
}

const cooked = () => goTo('#/cooked');

export default function TodayView() {
  const state = useAppState((s) => s);
  const plan = usePlan();
  const ext = useExtensionData();
  const t = useTimer();
  const snap = useSession();
  const sessionActive = snap.phase !== 'idle';
  const { queue } = useTodayQueue();
  const modInfo = useModuleInfo();
  const entries = useLedger(plan.generatedFor);
  const timerKind = t.task?.kind;
  const timerRefId = t.task?.refId;
  const timerRef = useMemo(() => (timerKind && timerRefId ? { kind: timerKind, refId: timerRefId } : null), [timerKind, timerRefId]);

  const model = useMemo(() => buildTodayModel(state, plan, entries, ext, timerRef), [state, plan, entries, ext, timerRef]);
  const modules = useMemo(() => new Map(state.modules.map((m) => [m.id, m])), [state.modules]);
  const all = useMemo(() => [...model.lectures, ...model.sheets], [model]);
  const events = ext?.moodle?.events;
  // Same call as the Inbox, so the result is shared from the risk cache.
  const risks = useMemo<DeadlineRisk[]>(() => {
    try {
      return needAttention(deadlineRisks(state, model.today, events));
    } catch {
      return [];
    }
  }, [state, model.today, events]);
  const stats = useMemo(() => todayStats(state, plan, model.today, ext), [state, plan, model.today, ext]);
  const moduleInfo = useCallback(
    (id: string) => ({ name: modules.get(id)?.name ?? 'Unknown module', color: modules.get(id)?.color ?? '' }),
    [modules],
  );
  const [mvdOpen, setMvdOpen] = useState(false);
  const [summaryHidden, setSummaryHidden] = useState<string | null>(null);

  useEffect(() => {
    if (model.status === 'ready') rememberPlanned(model.today, model.totals.plannedMin);
  }, [model.status, model.today, model.totals.plannedMin]);
  const doneDay: DayDone = {
    doneMin: model.totals.doneMin,
    count: model.rows.length,
    tomorrow: model.tomorrow,
    empty: model.totals.capacityMin > 0 ? 'free' : plan.days.some((d) => d.capacityMin > 0) ? 'off' : 'no-hours',
  };
  const dayDone = model.status === 'ready' && model.rows.length > 0 && !model.next;
  const summaryDate = dueSummaryDate(state, dayDone);

  // "Start studying" opens the first item of today's queue; the hero shows that item when it is on the list.
  const first = queue.items[0];
  const queueRow = first ? all.find((r) => !r.done && r.kind === first.kind && r.refId === first.refId) : undefined;
  const timerRow = t.running && model.next && t.task?.refId === model.next.refId && t.task?.kind === model.next.kind ? model.next : undefined;
  const heroRow = timerRow ?? queueRow ?? model.next;


  const look = useLook();
  const sessionLive = snap.active && snap.phase !== 'finished';
  const sessionRow = sessionLive && snap.current ? all.find((r) => !r.done && r.kind === snap.current!.kind && r.refId === snap.current!.refId) : undefined;
  /** The task shown big at the top; the newer looks leave it out of the list below. */
  const topKey = look === 'classic' ? undefined : (sessionLive ? sessionRow : heroRow)?.key;
  const flat = useMemo(() => {
    const rest = topKey ? all.filter((r) => r.key !== topKey) : all;
    return DONE_LAST.includes(look) ? [...rest.filter((r) => !r.done), ...rest.filter((r) => r.done)] : rest;
  }, [all, topKey, look]);

  const [selected, setSelected] = useState(-1);
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>();

  // keep the selection on the same row when the list changes underneath it
  const selectedKey = useRef<string | null>(null);
  useEffect(() => {
    if (selectedKey.current == null) return;
    const i = flat.findIndex((r) => r.key === selectedKey.current);
    if (i >= 0) setSelected(i);
    else setSelected((s) => Math.min(s, flat.length - 1));
  }, [flat]);
  const select = useCallback(
    (i: number) => {
      setSelected(i);
      selectedKey.current = flat[i]?.key ?? null;
    },
    [flat],
  );

  const say = useCallback((msg: string) => {
    setFlash(msg);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 4000);
  }, []);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const stop = useCallback(() => {
    const title = t.task?.title;
    const min = timer.stop();
    say(min > 0 ? `Logged ${formatMin(min)}${title ? ` on ${title}` : ''}` : 'Under a minute, nothing logged');
  }, [t.task?.title, say]);

  const toggle = useCallback(
    (row: Row) => {
      // finishing the task the timer is running on logs the time too
      if (!row.done && t.running && t.task?.refId === row.refId && t.task?.kind === row.kind) stop();
      toggleRow(row, model.today);
    },
    [model.today, t.running, t.task, stop],
  );

  const toggleTimer = useCallback(
    (row: Row) => {
      if (t.running && t.task?.refId === row.refId && t.task?.kind === row.kind) stop();
      else if (!row.done) startTimerFor(row);
    },
    [t.running, t.task, stop],
  );

  // keyboard: j/k move, x toggle, Enter open, t timer (on the selected row, else the hero's task)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = flat[selected] ?? heroRow;
      switch (e.key) {
        case 'j':
        case 'ArrowDown':
          if (!flat.length) return;
          e.preventDefault();
          select(selected < 0 ? 0 : Math.min(flat.length - 1, selected + 1));
          break;
        case 'k':
        case 'ArrowUp':
          if (!flat.length) return;
          e.preventDefault();
          select(selected < 0 ? 0 : Math.max(0, selected - 1));
          break;
        case 'x':
          if (!target) return;
          e.preventDefault();
          toggle(target);
          break;
        case 'Enter':
          if (!target || (target.kind === 'lecture' && !target.url)) return;
          if ((e.target as HTMLElement)?.tagName === 'BUTTON' || (e.target as HTMLElement)?.tagName === 'A') return;
          e.preventDefault();
          openRow(target);
          break;
        case 't':
          if (!target) return;
          e.preventDefault();
          toggleTimer(target);
          break;
        case 'Escape':
          if (selected >= 0) {
            select(-1);
          }
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flat, selected, heroRow, select, toggle, toggleTimer]);

  // scroll the selected row into view
  useEffect(() => {
    if (selected < 0) return;
    document.querySelector('[data-row-selected]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  // Calm single column: the hero, today's short list, and everything else behind "More".
  const wrap = (body: ReactNode) => (
    <div className="mx-auto w-full max-w-[1400px] px-4 pb-20 pt-8 md:px-8 md:pt-12">
      <div className="mx-auto w-full max-w-[880px]">{body}</div>
    </div>
  );

  if (model.status === 'skeleton') return look === 'classic' ? wrap(<TodaySkeleton />) : <LookSkeleton />;

  if (model.status === 'no-modules') {
    return look === 'classic' ? wrap(<NothingYet state={state} />) : <div className="px-[var(--lc-edge)] pb-20"><NothingYet state={state} /></div>;
  }

  const shortDayMin = state.mvd?.date === model.today ? state.mvd.minutes : undefined;
  const mvd = mvdOpen && (
    <MvdModal
      open
      onClose={() => setMvdOpen(false)}
      state={state}
      today={model.today}
      events={events}
      activeRef={timerRef}
      moduleOf={moduleInfo}
    />
  );

  if (look !== 'classic') {
    const lectureCount = heroRow ? state.lectures.filter((l) => l.moduleId === heroRow.moduleId).length : 0;
    const topHero: Hero =
      model.status === 'caught-up'
        ? caughtUpHero(formatHours(model.totals.totalStudiedMin))
        : sessionLive
          ? sessionHero(snap, snap.current ? moduleInfo(snap.current.moduleId).name : '', snap.current ? moduleInfo(snap.current.moduleId).color : '')
          : heroRow
            ? taskHero(heroRow, { t, lectureCount, canStartSession: !!queueRow && queueRow.key === heroRow.key, onToggle: toggle, onStop: stop })
            : dayDoneHero(doneDay);
    const view: TodayLookProps = {
      state,
      plan,
      model,
      modules,
      hero: topHero,
      heroRef: sessionLive ? snap.current && { kind: snap.current.kind, refId: snap.current.refId } : heroRow,
      rows: flat,
      selected,
      timer: t,
      flash,
      watch: ext?.watch,
      risks,
      stats,
      summaryDate: summaryDate && summaryHidden !== summaryDate ? summaryDate : null,
      sessionActive,
      shortDayMin,
      onSelect: select,
      onToggle: toggle,
      onStop: stop,
      onShortDay: () => setMvdOpen(true),
      onCooked: cooked,
      onUndoShortDay: () => clearShortDay(model.today),
      onCloseSummary: () => setSummaryHidden(summaryDate),
    };
    const LookView = LOOK_VIEWS[look];
    return (
      <>
        <LookView {...view} />
        {mvd}
      </>
    );
  }

  if (model.status === 'caught-up') {
    return wrap(
      <>
      <ResumeCard />
      <ClassesCard className="mt-8" state={state} today={model.today} />
      <RevisitCard state={state} today={model.today} />
      <EmptyState
        className="py-24"
        title="All caught up"
        body={`Every lecture and sheet is done. ${formatHours(model.totals.totalStudiedMin)} studied in total.`}
        action={
          <button type="button" className="btn" onClick={() => goTo('#/insights')}>
            See insights
          </button>
        }
      />
      </>,
    );
  }

  const hero = sessionLive ? (
    <SessionHero
      snap={snap}
      moduleName={snap.current ? moduleInfo(snap.current.moduleId).name : ''}
      color={snap.current ? modInfo(snap.current.moduleId).color : ''}
      flash={flash}
    />
  ) : heroRow ? (
    <NextUpCard
      row={heroRow}
      t={t}
      lectureCount={state.lectures.filter((l) => l.moduleId === heroRow.moduleId).length}
      flash={flash}
      canStartSession={!!queueRow && queueRow.key === heroRow.key}
      onToggle={toggle}
      onStop={stop}
    />
  ) : (
    <DayDoneCard {...doneDay} flash={flash} />
  );

  const summary =
    summaryDate && summaryHidden !== summaryDate ? (
      <SummaryCard state={state} date={summaryDate} today={model.today} watch={ext?.watch} onClose={() => setSummaryHidden(summaryDate)} />
    ) : null;
  const reviews = dueReviews(state, model.today).length;

  return wrap(
    <div className="flex min-w-0 flex-col">
      <ResumeCard className="mb-10" />
      {summary && <div className="mb-10">{summary}</div>}

      {hero}

      <div className="mt-8 empty:hidden">
        <RiskBanner risks={risks} today={model.today} moduleName={(id) => (id ? modules.get(id)?.name : undefined)} />
      </div>

      <ClassesCard className="mt-8" state={state} today={model.today} />
      <RevisitCard state={state} today={model.today} />

      {sessionActive && (
        <div className="mt-8">
          <QueuePanel />
        </div>
      )}

      {model.rows.length > 0 && (
        <section className="mt-14" aria-label="Today's list">
          <TodayProgress
            model={model}
            shortDayMin={shortDayMin}
            onShortDay={() => setMvdOpen(true)}
            onCooked={cooked}
            onUndoShortDay={() => clearShortDay(model.today)}
          />
          <div className="-mx-3 mt-5 flex flex-col gap-6">
            <TaskGroup title="Lectures" rows={model.lectures} offset={0} selected={selected} t={t} onSelect={select} onToggle={toggle} onStop={stop} />
            <TaskGroup
              title={sheetsHeading(model.sheets)}
              rows={model.sheets}
              offset={model.lectures.length}
              selected={selected}
              t={t}
              onSelect={select}
              onToggle={toggle}
              onStop={stop}
            />
          </div>
        </section>
      )}

      <DiscoveryStatus className="mt-10" />

      <Disclosure
        className="mt-4"
        label="More"
        hint={reviews > 0 ? `${reviews} to review` : 'Overview, tomorrow, recent activity'}
        storageKey="lc:today-more"
      >
        <div className="space-y-10 pb-2 pt-3">
          <Overview s={stats} loggedTodayMin={model.totals.loggedTodayMin} />
          <div className="grid gap-10 md:grid-cols-2">
            <ReviewsCard state={state} today={model.today} />
            <TomorrowCard day={model.tomorrow} today={model.today} modules={modules} />
            <RecentActivity state={state} today={model.today} />
          </div>
          <a href="#/insights" className="inline-block text-sm text-ink-3 underline-offset-4 hover:text-ink hover:underline">
            Calendar, daily minutes and pace are in Insights
          </a>
        </div>
      </Disclosure>

      {mvd}
    </div>,
  );
}
