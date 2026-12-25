/**
 * Plan view: forecast, a Sunsama-style multi-day board, and a what-if simulator.
 * Keyboard: ←/→ scroll the board by a day, W toggles the what-if panel.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { CalendarPlus, CalendarX2, ChevronDown, ChevronLeft, ChevronRight, Moon, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { diffDays, targetDateOf, today as todayFn, type ISODate, type PlanTask } from '@core';
import { actions, useAppState, useExtensionData, usePlan } from '../../state/store';
import { FindingModules } from '../../components/status/FindingModules';
import { Disclosure, EmptyState, Menu, Modal } from '../../components/ui';
import { formatDate, formatMin } from '../../lib/format';
import { toast } from '../../lib/toast';
import { Board } from './Board';
import { FixCallout } from './FixCallout';
import { PlanNotes } from './PlanNotes';
import { ForecastSummary, ModuleForecastTable, PlanHeadline } from './Forecast';
import { TaskModal } from './TaskModal';
import { toggleRow, undoLecturePartial } from '../today/complete';
import { ledger, useLedger } from '../today/ledger';
import { buildTodayModel } from '../today/model';
import { WhatIfPanel } from './WhatIfPanel';
import {
  computeFixes,
  diffDraft,
  draftOptions,
  effectiveDraft,
  formatWeeks,
  partNumbers,
  plural,
  withDoneToday,
  type DraftEdits,
} from './simulate';

function useMediaQuery(q: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(q);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(q).matches,
    () => false,
  );
}

/** Keep a sticky side panel exactly as tall as the visible area below the app header. */
function useFillHeight(ref: RefObject<HTMLElement>, active: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const headerPx = parseFloat(getComputedStyle(el).top) || 56;
    const fit = () => {
      const top = Math.max(headerPx, el.getBoundingClientRect().top);
      el.style.height = `${Math.max(240, window.innerHeight - top)}px`;
    };
    fit();
    window.addEventListener('scroll', fit, { passive: true });
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
    };
  }, [ref, active]);
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.getAttribute('role') === 'slider';
}

export default function PlanView() {
  const state = useAppState((s) => s);
  const today = todayFn();
  const current = usePlan();

  const [panelOpen, setPanelOpen] = useState(false);
  const [edits, setEdits] = useState<DraftEdits>({});
  const draft = useMemo(() => effectiveDraft(state, edits), [state, edits]);
  const diff = useMemo(() => diffDraft(state, draft), [state, draft]);
  const simOpts = panelOpen ? draftOptions(draft, diff) : undefined;
  const sim = usePlan(simOpts);
  const preview = !!simOpts;
  const shown = preview ? sim : current;

  const fixes = useMemo(() => computeFixes(state, today, current), [state, today, current]);
  // Today's column shows the same finished work, with the same minutes, as the Today page.
  const entries = useLedger(today);
  const ext = useExtensionData();
  const board = useMemo(() => withDoneToday(shown, buildTodayModel(state, shown, entries, ext).rows, today), [shown, state, entries, ext, today]);
  const doneIds = useMemo(() => new Set(board.done.keys()), [board]);
  const parts = useMemo(() => partNumbers(board.plan), [board]);

  const [openTask, setOpenTask] = useState<PlanTask | null>(null);
  const [dayOffOpen, setDayOffOpen] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery('(min-width: 1024px)');
  const asideRef = useRef<HTMLElement>(null);
  useFillHeight(asideRef, panelOpen && wide);

  const notify = useCallback((text: string, undo?: () => void) => toast(text, undo ? { label: 'Undo', run: undo } : undefined, 6000), []);

  const closePanel = useCallback(() => {
    setPanelOpen(false);
    setEdits({});
  }, []);
  const togglePanel = useCallback(() => {
    setPanelOpen((o) => {
      if (o) setEdits({});
      return !o;
    });
  }, []);

  /* ---------------- board scrolling ---------------- */
  const scrollByDay = useCallback((dir: 1 | -1) => {
    const el = boardRef.current;
    if (!el) return;
    const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    const cols = Array.from(el.querySelectorAll<HTMLElement>('[data-day]')).map((c) => c.offsetLeft - pad);
    const x = el.scrollLeft;
    const next = dir > 0 ? cols.find((c) => c > x + 2) : [...cols].reverse().find((c) => c < x - 2);
    el.scrollTo({ left: next ?? (dir > 0 ? el.scrollWidth : 0), behavior: 'smooth' });
  }, []);
  const scrollToToday = useCallback(() => boardRef.current?.scrollTo({ left: 0, behavior: 'smooth' }), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        scrollByDay(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        scrollByDay(-1);
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        togglePanel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scrollByDay, togglePanel]);

  /* ---------------- actions ---------------- */
  const applyDraft = () => {
    const prev = {
      weekly: state.availability.weekly,
      settings: { targetWeeks: state.settings.targetWeeks, lectureBand: state.settings.lectureBand, sheetBand: state.settings.sheetBand },
      speeds: Object.fromEntries(state.modules.map((m) => [m.id, m.playbackSpeed])),
    };
    if (diff.weekly) actions.setWeekly(draft.weekly);
    if (diff.targetWeeks || diff.lectureBand || diff.sheetBand) {
      actions.setSettings({
        ...(diff.targetWeeks ? { targetWeeks: draft.targetWeeks } : {}),
        ...(diff.lectureBand ? { lectureBand: draft.lectureBand } : {}),
        ...(diff.sheetBand ? { sheetBand: draft.sheetBand } : {}),
      });
    }
    for (const id of diff.speeds) actions.updateModule(id, { playbackSpeed: draft.speeds[id] });
    const speeds = diff.speeds;
    setEdits({});
    notify('Plan updated', () => {
      actions.setWeekly(prev.weekly);
      actions.setSettings(prev.settings);
      for (const id of speeds) actions.updateModule(id, { playbackSpeed: prev.speeds[id] });
    });
  };

  const todayDay = current.days.find((d) => d.date === today);
  const todayOff = todayDay ? todayDay.capacityMin <= 0 : state.availability.overrides[today] === 0;
  /** Undo puts the plan back as it was, not only the setting. */
  const andPlan = (undo: () => void) => {
    const before = state.kept;
    return () => {
      undo();
      actions.setKeptPlan(before);
    };
  };
  const missedToday = () => {
    const prev = state.availability.overrides[today];
    actions.setOverride(today, 0);
    notify("Today cleared. Its work moved to the coming days.", andPlan(() => actions.setOverride(today, prev ?? null)));
  };
  const planAfresh = () => {
    actions.setKeptPlan(undefined);
    notify('New plan made from what is left', andPlan(() => undefined));
  };

  const extendTarget = () => {
    const prev = state.settings.targetWeeks;
    actions.setSettings({ targetWeeks: prev + 1 });
    notify(`Target moved to ${formatDate(targetDateOf(state.settings.startDate, prev + 1), 'short')}`, andPlan(() => actions.setSettings({ targetWeeks: prev })));
  };

  const toggleDayOff = (date: ISODate, off: boolean) => {
    const prev = state.availability.overrides[date];
    actions.setOverride(date, off ? 0 : null);
    notify(off ? `${formatDate(date, 'short')} is now a day off` : `${formatDate(date, 'short')} restored`, andPlan(() => actions.setOverride(date, prev ?? null)));
  };

  /** Remember what was ticked and how long it had left, as Today does. Returns how to take it back. */
  const record = (t: PlanTask, whole: boolean, completedItem: boolean, prev: number) => {
    const at = Date.now();
    const blocks = whole && t.isPartial ? shown.days.flatMap((d) => d.tasks).filter((x) => x.kind === t.kind && x.refId === t.refId) : [t];
    ledger.add(today, {
      kind: t.kind,
      refId: t.refId,
      moduleId: t.moduleId,
      title: t.title,
      minutes: blocks.reduce((a, x) => a + x.minutes, 0),
      fraction: whole ? 1 : t.fraction,
      isPartial: !whole && t.isPartial,
      completedItem,
      prev,
      late: t.late,
      url: t.url,
      at,
    });
    return () => ledger.remove(today, at);
  };
  const markNotDone = (t: PlanTask) => {
    setOpenTask(null);
    const row = board.done.get(t.id);
    if (!row) return;
    toggleRow(row, today);
    notify(`${t.title} is back on the list`);
  };

  const markDone = (t: PlanTask, whole: boolean) => {
    setOpenTask(null);
    if (t.kind === 'lecture') {
      const l = state.lectures.find((x) => x.id === t.refId);
      if (!l) return;
      const next = whole ? 1 : Math.min(1, (l.manualFraction ?? 0) + t.fraction);
      if (next >= 0.995) {
        // Completion rules (provenance, completionChangedAt); measured coverage is never written on tick or undo.
        const wasDone = l.done;
        const forget = record(t, whole, true, l.manualFraction ?? 0);
        actions.setLectureDone(l.id, true);
        notify(`${t.title} done`, () => {
          forget();
          if (!wasDone) actions.setLectureDone(l.id, false);
        });
      } else {
        const before = l.manualFraction ?? 0;
        const forget = record(t, whole, false, before);
        actions.updateLecture(l.id, { manualFraction: next });
        notify(`${t.title}: part done`, () => {
          forget();
          undoLecturePartial(l.id, next, before);
        });
      }
    } else {
      const s = state.sheets.find((x) => x.id === t.refId);
      if (!s) return;
      const prev = { done: s.done, progress: s.progress, doneAt: s.doneAt };
      const next = whole ? 1 : Math.min(1, s.progress + t.fraction);
      const forget = record(t, whole, next >= 0.995, s.progress);
      if (next >= 0.995) actions.setSheetDone(s.id, true);
      else actions.updateSheet(s.id, { progress: next });
      notify(next >= 0.995 ? `${t.title} done` : `${t.title}: part done`, () => {
        forget();
        actions.updateSheet(s.id, prev);
      });
    }
  };
  const quickDone = (t: PlanTask) => (board.done.has(t.id) ? markNotDone(t) : markDone(t, !t.isPartial));

  const applyMoreTime = () => {
    const f = fixes.moreTime;
    if (!f) return;
    const prev = { weekly: state.availability.weekly, lectureBand: state.settings.lectureBand, sheetBand: state.settings.sheetBand };
    actions.setWeekly(f.weekly);
    if (f.lectureBand && f.sheetBand) actions.setSettings({ lectureBand: f.lectureBand, sheetBand: f.sheetBand });
    notify(`Added ${formatMin(f.extraMin)} a day`, () => {
      actions.setWeekly(prev.weekly);
      actions.setSettings({ lectureBand: prev.lectureBand, sheetBand: prev.sheetBand });
    });
  };
  const applyTargetFix = () => {
    const f = fixes.moveTarget;
    if (!f) return;
    const prev = state.settings.targetWeeks;
    actions.setSettings({ targetWeeks: f.targetWeeks });
    notify(`Target moved to ${formatDate(f.targetDate, 'short')}`, () => actions.setSettings({ targetWeeks: prev }));
  };

  /* ---------------- layout ---------------- */
  const totalDays = Math.max(1, Math.round(state.settings.targetWeeks * 7));
  const dayN = diffDays(state.settings.startDate, today) + 1;
  const hasModules = state.modules.some((m) => !m.archived);
  const undone = state.lectures.some((l) => !l.done) || state.sheets.some((x) => !x.done);

  const panel = panelOpen ? (
    <WhatIfPanel
      state={state}
      edits={edits}
      draft={draft}
      diff={diff}
      current={current}
      sim={sim}
      onEdit={(p) => setEdits((e) => ({ ...e, ...p }))}
      onApply={applyDraft}
      onReset={() => setEdits({})}
      onClose={closePanel}
    />
  ) : null;

  return (
    <div className="flex min-h-full">
      <div className={`min-w-0 flex-1 px-4 py-6 md:px-[var(--lc-edge,2rem)] md:py-8 ${panelOpen && !wide ? 'pb-[72vh]' : ''}`}>
        {/* Forecast headline + actions: What if stays visible, the occasional fixes sit in one menu. */}
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          {hasModules ? (
            <PlanHeadline
              plan={shown}
              preview={preview}
              dayLabel={dayN >= 1 && dayN <= totalDays ? `day ${dayN} of ${totalDays}` : formatWeeks(state.settings.targetWeeks)}
            />
          ) : (
            <div className="num text-sm text-ink-3">Target {formatDate(current.targetDate, 'short')}</div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Menu
              label="Adjust the plan"
              trigger={
                <>
                  Adjust
                  <ChevronDown size={16} strokeWidth={1.75} className="text-ink-3" />
                </>
              }
              items={[
                {
                  label: 'I missed today',
                  icon: <CalendarX2 size={16} strokeWidth={1.75} />,
                  onSelect: missedToday,
                  disabled: todayOff,
                  title: todayOff ? 'Today is already a day off' : 'Clear today and move its work forward',
                },
                { label: 'Take a day off…', icon: <Moon size={16} strokeWidth={1.75} />, onSelect: () => setDayOffOpen(true) },
                { label: 'Push the target back a week', icon: <CalendarPlus size={16} strokeWidth={1.75} />, onSelect: extendTarget },
                { label: 'Make a new plan', icon: <RefreshCw size={16} strokeWidth={1.75} />, onSelect: planAfresh, title: 'Start again from what is left. Most work will change day.' },
              ]}
            />
            <button
              type="button"
              className={`btn ${panelOpen ? 'border-line-strong bg-overlay' : ''}`}
              onClick={togglePanel}
              aria-pressed={panelOpen}
              title="Try changes without saving them (W)"
            >
              <SlidersHorizontal size={16} strokeWidth={1.75} className={panelOpen ? 'text-accent' : 'text-ink-3'} />
              What if
            </button>
          </div>
        </div>

        {!hasModules ? (
          <div className="mt-6">
            <FindingModules />
          </div>
        ) : (
          <>
            {!current.feasible && (
              <div className="mt-5">
                <FixCallout
                  plan={current}
                  fixes={fixes}
                  onApplyMoreTime={applyMoreTime}
                  onApplyTarget={applyTargetFix}
                  onOpenWhatIf={() => setPanelOpen(true)}
                />
              </div>
            )}

            <div className="mt-5 empty:hidden">
              <PlanNotes plan={shown} state={state} />
            </div>

            {/* Forecast details and module priorities: one quiet disclosure instead of two always-open cards. */}
            <Disclosure className="mt-5" label="Forecast and priorities" hint="Workload, time left and the order modules are worked in" storageKey="lc:plan-forecast">
              <div className={`grid gap-4 ${panelOpen && wide ? 'min-[1640px]:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]' : 'lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]'}`}>
                <ForecastSummary plan={shown} state={state} preview={preview} />
                <ModuleForecastTable plan={shown} state={state} />
              </div>
            </Disclosure>

            {/* Board */}
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 className="text-base font-semibold text-ink">Board</h2>
                {preview && (
                  <span className="inline-flex h-5 items-center rounded-sm border border-accent/30 bg-accent/10 px-1.5 text-2xs font-medium text-accent">
                    Preview · not saved
                  </span>
                )}
                <div className="hidden items-center gap-3 text-sm text-ink-3 sm:flex">
                  <span className="flex items-center gap-1.5">
                    <span className="h-1 w-3 rounded-full bg-ink-2" /> Lectures
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1 w-3 rounded-full bg-ink-4" /> Sheets
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <span className="mr-1 hidden text-sm text-ink-3 md:inline">{plural(shown.days.length, 'day')}</span>
                <button type="button" className="btn-ghost h-9 text-sm" onClick={scrollToToday}>
                  Today
                </button>
                <button type="button" className="btn-ghost h-9 w-9 justify-center px-0" onClick={() => scrollByDay(-1)} aria-label="Previous day" title="Previous day (←)">
                  <ChevronLeft size={18} strokeWidth={1.75} />
                </button>
                <button type="button" className="btn-ghost h-9 w-9 justify-center px-0" onClick={() => scrollByDay(1)} aria-label="Next day" title="Next day (→)">
                  <ChevronRight size={18} strokeWidth={1.75} />
                </button>
              </div>
            </div>

            <div className="mt-3">
              {shown.days.length === 0 ? (
                <div className="rounded-lg bg-raised/40">
                  {undone ? (
                    <EmptyState
                      title="No days to plan into"
                      body="There is work left but no study time scheduled. Check your weekly hours in the what-if panel or Settings."
                      action={
                        <button type="button" className="btn" onClick={() => setPanelOpen(true)}>
                          Open what-if
                        </button>
                      }
                    />
                  ) : (
                    <EmptyState title="All caught up" body="Every lecture and sheet is done." />
                  )}
                </div>
              ) : (
                <Board
                  ref={boardRef}
                  plan={board.plan}
                  state={state}
                  today={today}
                  preview={preview}
                  done={doneIds}
                  onOpenTask={setOpenTask}
                  onQuickDone={quickDone}
                  onToggleDayOff={toggleDayOff}
                />
              )}
            </div>
          </>
        )}
      </div>

      {panelOpen && wide && (
        <aside
          ref={asideRef}
          aria-label="What if"
          className="sticky top-[var(--lc-head,3.5rem)] flex h-[calc(100vh-var(--lc-head,3.5rem))] w-[340px] shrink-0 flex-col self-start border-l border-line bg-surface"
        >
          {panel}
        </aside>
      )}
      {panelOpen && !wide && (
        <aside
          aria-label="What if"
          className="fixed inset-x-0 bottom-14 z-40 flex max-h-[62vh] md:bottom-0 md:max-h-[70vh] flex-col rounded-t-lg border-t border-line-strong bg-surface shadow-pop"
          style={{ animation: 'lc-sheet 150ms cubic-bezier(0.2, 0.8, 0.2, 1)' }}
        >
          <style>{`@keyframes lc-sheet{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}`}</style>
          {panel}
        </aside>
      )}

      <TaskModal
        task={openTask}
        part={openTask ? parts.get(openTask.id) : undefined}
        state={state}
        today={today}
        done={!!openTask && doneIds.has(openTask.id)}
        onClose={() => setOpenTask(null)}
        onDone={markDone}
        onUndo={markNotDone}
      />

      <DayOffModal open={dayOffOpen} onClose={() => setDayOffOpen(false)} today={today} overrides={state.availability.overrides} onAdd={(d) => toggleDayOff(d, true)} />

    </div>
  );
}

function DayOffModal({
  open,
  onClose,
  today,
  overrides,
  onAdd,
}: {
  open: boolean;
  onClose: () => void;
  today: ISODate;
  overrides: Record<ISODate, number>;
  onAdd: (d: ISODate) => void;
}) {
  const [date, setDate] = useState('');
  const upcoming = Object.entries(overrides)
    .filter(([d, m]) => m === 0 && d >= today)
    .map(([d]) => d)
    .sort();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today && overrides[date] !== 0;
  return (
    <Modal open={open} onClose={onClose} title="Take a day off" width={380}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          onAdd(date);
          setDate('');
          onClose();
        }}
      >
        <label className="text-sm text-ink-2" htmlFor="plan-dayoff">
          Date
        </label>
        <div className="mt-1.5 flex gap-2">
          <input
            id="plan-dayoff"
            type="date"
            className="input flex-1"
            min={today}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <button type="submit" className="btn-primary" disabled={!valid} style={valid ? undefined : { opacity: 0.5, cursor: 'not-allowed' }}>
            Add
          </button>
        </div>
        <p className="mt-2 text-xs text-ink-3">That day's work moves to the days after it.</p>
      </form>
      {upcoming.length > 0 && (
        <div className="mt-5">
          <div className="label">Upcoming days off</div>
          <ul className="mt-2 divide-y divide-line rounded-md border border-line">
            {upcoming.map((d) => (
              <li key={d} className="flex items-center justify-between px-3 py-1.5">
                <span className="num text-sm text-ink">{formatDate(d, 'long')}</span>
                <button type="button" className="btn-ghost h-7 text-xs" onClick={() => actions.setOverride(d, null)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
