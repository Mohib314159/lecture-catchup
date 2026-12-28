import type { AppState, DeadlineRisk, EchoWatchRecord, ISODate, Module, Plan, TaskKind } from '@core';
import type { TimerSnapshot } from '../../../state/timer';
import type { Row, TodayModel } from '../model';
import type { todayStats } from '../stats';
import type { Hero } from './hero';

/**
 * Everything a look needs to draw Today. TodayView works it all out once (plan, timers, sessions, keyboard);
 * a look only lays it out, and calls the actions. It keeps no logic or state of its own beyond open/closed.
 */
export interface TodayLookProps {
  state: AppState;
  plan: Plan;
  model: TodayModel;
  modules: Map<string, Module>;
  hero: Hero;
  /** The task the hero is about, so the page never offers it twice. */
  heroRef?: { kind: TaskKind; refId: string } | null;
  /** Today's other tasks: lectures, then sheets. Finished ones stay, so a tick can be taken back. */
  rows: Row[];
  /** Index into `rows` chosen with the keyboard, or -1. Mark that row with `data-row-selected`. */
  selected: number;
  timer: TimerSnapshot;
  flash: string | null;
  watch?: Record<string, EchoWatchRecord>;
  risks: DeadlineRisk[];
  stats: ReturnType<typeof todayStats>;
  /** The day whose summary is due, or null. */
  summaryDate: ISODate | null;
  /** A study session exists (running, paused, or just finished): show its queue. */
  sessionActive: boolean;
  shortDayMin?: number;
  onSelect: (i: number) => void;
  onToggle: (row: Row) => void;
  onStop: () => void;
  onShortDay: () => void;
  onCooked: () => void;
  onUndoShortDay: () => void;
  onCloseSummary: () => void;
}
