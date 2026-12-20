import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { deadlineRisks, type DeadlineRisk } from '@core';
import { formatHours, formatMin } from '../../lib/format';
import { EmptyState } from '../../components/ui';
import { QueuePanel, StartStudyingButton } from '../../components/session';
import { useAppState, useExtensionData, usePlan } from '../../state/store';
import { useSession } from '../../state/session';
import { timer, useTimer } from '../../state/timer';
import { toggleRow } from './complete';
import { useLedger } from './ledger';
import { buildTodayModel, type Row } from './model';
import { DayDoneCard, NextUpCard, openRow, startTimerFor } from './NextUpCard';
import { ProgressCard } from './ProgressCard';
import { StatTiles } from './StatTiles';
import { MonthCard, RecentActivity } from './ActivityCards';
import { RiskBanner } from './RiskBanner';
import { MvdModal, clearShortDay } from './MvdModal';
import { SummaryCard, dueSummaryDate, rememberPlanned } from './SummaryCard';
import { ReviewsCard } from './ReviewsCard';
import { todayStats } from './stats';
import { TaskGroup } from './TaskList';
import { TomorrowCard } from './RightRail';
import { TodaySkeleton } from './TodaySkeleton';

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function goTo(hash: string) {
  window.location.hash = hash;
}

export default function TodayView() {
  const state = useAppState((s) => s);
  const plan = usePlan();
  const ext = useExtensionData();
  const t = useTimer();
  const sessionActive = useSession().phase !== 'idle';
  const entries = useLedger(plan.generatedFor);
  const timerKind = t.task?.kind;
  const timerRefId = t.task?.refId;
  const timerRef = useMemo(() => (timerKind && timerRefId ? { kind: timerKind, refId: timerRefId } : null), [timerKind, timerRefId]);

  const model = useMemo(() => buildTodayModel(state, plan, entries, ext, timerRef), [state, plan, entries, ext, timerRef]);
  const modules = useMemo(() => new Map(state.modules.map((m) => [m.id, m])), [state.modules]);
  const flat = useMemo(() => [...model.lectures, ...model.sheets], [model]);
  const events = ext?.moodle?.events;
  // Same call as the Inbox, so the result is shared from the risk cache.
  const risks = useMemo<DeadlineRisk[]>(() => {
    try {
      return deadlineRisks(state, model.today, events);
    } catch {
      return [];
    }
  }, [state, model.today, events]);
  const stats = useMemo(() => todayStats(state, plan, model.today, ext), [state, plan, model.today, ext]);
  const moduleInfo = useCallback(
    (id: string) => ({ name: modules.get(id)?.name ?? 'Unknown module', color: modules.get(id)?.color ?? '#8189A0' }),
    [modules],
  );
  const [mvdOpen, setMvdOpen] = useState(false);
  const [summaryHidden, setSummaryHidden] = useState<string | null>(null);

  useEffect(() => {
    if (model.status === 'ready') rememberPlanned(model.today, model.totals.plannedMin);
  }, [model.status, model.today, model.totals.plannedMin]);
  const dayDone = model.status === 'ready' && model.rows.length > 0 && !model.next;
  const summaryDate = dueSummaryDate(state, dayDone);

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

  // keyboard: j/k move, x toggle, Enter open, t timer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = flat[selected] ?? model.next;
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
  }, [flat, selected, model.next, select, toggle, toggleTimer]);

  // scroll the selected row into view
  useEffect(() => {
    if (selected < 0) return;
    document.querySelector('[data-row-selected]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const wrap = (body: ReactNode) => <div className="mx-auto w-full max-w-[1400px] px-4 py-6 md:px-8 md:py-8">{body}</div>;

  if (model.status === 'skeleton') return wrap(<TodaySkeleton />);

  if (model.status === 'no-modules') {
    return wrap(
      <div className="card">
        <EmptyState
          title="No modules yet"
          body="Add your modules and how many lectures are left in each. Today's plan builds itself from that."
          action={
            <button type="button" className="btn-primary" onClick={() => goTo('#/backlog')}>
              Set up backlog
            </button>
          }
        />
      </div>,
    );
  }

  if (model.status === 'caught-up') {
    return wrap(
      <div className="card">
        <EmptyState
          title="All caught up"
          body={`Every lecture and sheet is done. ${formatHours(model.totals.totalStudiedMin)} studied in total.`}
          action={
            <button type="button" className="btn" onClick={() => goTo('#/insights')}>
              See insights
            </button>
          }
        />
      </div>,
    );
  }

  const nextCard = model.next ? (
    <NextUpCard
      row={model.next}
      t={t}
      lectureCount={state.lectures.filter((l) => l.moduleId === model.next!.moduleId).length}
      flash={flash}
      onToggle={toggle}
      onStop={stop}
    />
  ) : (
    <DayDoneCard
      doneMin={model.totals.doneMin}
      count={model.rows.length}
      tomorrow={model.tomorrow}
      flash={flash}
    />
  );

  const shortDayMin = state.mvd?.date === model.today ? state.mvd.minutes : undefined;
  const summary =
    summaryDate && summaryHidden !== summaryDate ? (
      <SummaryCard state={state} date={summaryDate} today={model.today} watch={ext?.watch} onClose={() => setSummaryHidden(summaryDate)} />
    ) : null;

  return wrap(
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col gap-5">
        <StartStudyingButton />
        <RiskBanner risks={risks} today={model.today} moduleName={(id) => (id ? modules.get(id)?.name : undefined)} />
        {summary}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
          {nextCard}
          <ProgressCard
            model={model}
            shortDayMin={shortDayMin}
            onShortDay={() => setMvdOpen(true)}
            onUndoShortDay={() => clearShortDay(model.today)}
          />
        </div>

        <StatTiles s={stats} />

        {flat.length > 0 ? (
          <div className="flex flex-col gap-5">
            <TaskGroup
              title="Lectures"
              rows={model.lectures}
              offset={0}
              selected={selected}
              t={t}
              onSelect={select}
              onToggle={toggle}
              onStop={stop}
            />
            <TaskGroup
              title="Problem sheets"
              rows={model.sheets}
              offset={model.lectures.length}
              selected={selected}
              t={t}
              onSelect={select}
              onToggle={toggle}
              onStop={stop}
            />
          </div>
        ) : null}

        <RecentActivity state={state} today={model.today} />
      </div>

      <aside className="grid min-w-0 content-start gap-4 md:grid-cols-2 xl:grid-cols-1" aria-label="Queue and calendar">
        {sessionActive && <QueuePanel />}
        <ReviewsCard state={state} today={model.today} />
        <MonthCard state={state} today={model.today} />
        <TomorrowCard day={model.tomorrow} today={model.today} modules={modules} />
      </aside>

      {mvdOpen && (
        <MvdModal
          open
          onClose={() => setMvdOpen(false)}
          state={state}
          today={model.today}
          events={events}
          activeRef={timerRef}
          moduleOf={moduleInfo}
        />
      )}
    </div>,
  );
}
