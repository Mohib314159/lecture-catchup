/**
 * Focus timer. Module-level store read with useTimer(); one timer at a time.
 * The running timer is persisted to localStorage ('lc:timer') as a start timestamp,
 * so a reload (or another tab) picks it up with the right elapsed time.
 *
 * ONE TIMER: the sheet lap timer (state/questions.ts) registers a delegate. Before the focus timer
 * starts, the delegate either takes a sheet task over (the lap timer times it and this timer stays
 * off) or pauses its own lap. The lap timer in turn stops or absorbs this timer when a lap starts.
 * So sheet time is logged once, by whichever of the two was running.
 */
import { useSyncExternalStore } from 'react';
import { actions } from './store';

export interface TimerTask {
  kind: 'lecture' | 'sheet';
  refId: string;
  title: string;
  moduleId: string;
}

export interface TimerSnapshot {
  running: boolean;
  task: TimerTask | null;
  elapsedSec: number;
}

interface Persisted {
  task: TimerTask;
  /** epoch ms */
  startedAt: number;
}

const KEY = 'lc:timer';
const listeners = new Set<() => void>();

let current: Persisted | null = load();
let snapshot: TimerSnapshot = makeSnapshot();
let interval: ReturnType<typeof setInterval> | null = null;

function load(): Persisted | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Persisted;
    return p && p.task && typeof p.startedAt === 'number' ? p : null;
  } catch {
    return null;
  }
}

function save() {
  try {
    if (current) localStorage.setItem(KEY, JSON.stringify(current));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: keep in memory */
  }
}

function elapsed(): number {
  return current ? Math.max(0, Math.floor((Date.now() - current.startedAt) / 1000)) : 0;
}

function makeSnapshot(): TimerSnapshot {
  return { running: !!current, task: current?.task ?? null, elapsedSec: elapsed() };
}

function refresh() {
  const next = makeSnapshot();
  if (next.running !== snapshot.running || next.task !== snapshot.task || next.elapsedSec !== snapshot.elapsedSec) {
    snapshot = next;
    listeners.forEach((l) => l());
  }
  syncInterval();
}

function syncInterval() {
  const want = !!current && listeners.size > 0;
  if (want && !interval) interval = setInterval(refresh, 1000);
  if (!want && interval) {
    clearInterval(interval);
    interval = null;
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  refresh(); // elapsed may be stale if nobody was listening
  return () => {
    listeners.delete(l);
    syncInterval();
  };
}

// Keep tabs in sync: starting or stopping in one tab updates the others.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    current = load();
    refresh();
  });
}

export interface FocusTimerDelegate {
  /** Called before the focus timer starts. Return true when the delegate times the task itself. */
  beforeStart(task: TimerTask): boolean;
}

let delegate: FocusTimerDelegate | null = null;

/** Registered by the sheet lap timer. */
export function setFocusTimerDelegate(d: FocusTimerDelegate | null) {
  delegate = d;
}

/** The running focus timer, read synchronously (null when off). */
export function focusTimerState(): { task: TimerTask; startedAt: number } | null {
  return current ? { task: current.task, startedAt: current.startedAt } : null;
}

export const timer = {
  /**
   * Start timing a task. A timer already running on another task is stopped and logged first.
   * A sheet task the lap timer can time is handed to it instead.
   */
  start(task: TimerTask) {
    if (delegate?.beforeStart(task)) return;
    if (current && (current.task.refId !== task.refId || current.task.kind !== task.kind)) timer.stop();
    if (current) return;
    current = { task: { ...task }, startedAt: Date.now() };
    save();
    refresh();
  },
  /** Stop the timer and log the time against the task. Returns the whole minutes logged (0 if under a minute). */
  stop(): number {
    if (!current) return 0;
    const { task } = current;
    const minutes = Math.floor(elapsed() / 60);
    current = null;
    save();
    refresh();
    if (minutes >= 1) actions.logSession(task.kind, task.refId, minutes, 'timer');
    return minutes >= 1 ? minutes : 0;
  },
  /** Stop without logging anything. */
  discard() {
    if (!current) return;
    current = null;
    save();
    refresh();
  },
};

export function useTimer(): TimerSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

