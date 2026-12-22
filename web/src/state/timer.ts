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
import { toast } from '../lib/toast';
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
  /** Stretches [from, to] with no heartbeat (computer asleep, page gone): not counted. */
  gaps?: [number, number][];
}

const KEY = 'lc:timer';
const HB_KEY = 'lc:timer:hb';
/** Same rule as the lap timer (questions.ts SLEEP_GAP_MS). */
const SLEEP_GAP_MS = 30 * 60_000;

/** Counted milliseconds of a timer up to `end`: wall time minus the gaps before it. */
export function countedMs(p: { startedAt: number; gaps?: [number, number][] }, end: number): number {
  const gap = (p.gaps ?? []).reduce((a, [from, to]) => a + Math.max(0, Math.min(to, end) - from), 0);
  return Math.max(0, end - p.startedAt - gap);
}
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

/** Heartbeat of a running timer; a silence longer than SLEEP_GAP_MS is left out. */
function beat() {
  if (!current) return;
  const now = Date.now();
  try {
    // Another window may already have recorded this gap.
    current = load() ?? current;
    const hb = Number(localStorage.getItem(HB_KEY));
    if (hb >= current.startedAt && now - hb > SLEEP_GAP_MS) {
      current = { ...current, gaps: [...(current.gaps ?? []), [hb, now]] };
      save();
      toast(`Left ${Math.round((now - hb) / 60_000)} min out of the timer: the computer was asleep or Catch-up was closed`);
    }
    localStorage.setItem(HB_KEY, String(now));
  } catch {
    /* private mode: no sleep detection */
  }
}

function elapsed(): number {
  return current ? Math.floor(countedMs(current, Date.now()) / 1000) : 0;
}

function makeSnapshot(): TimerSnapshot {
  return { running: !!current, task: current?.task ?? null, elapsedSec: elapsed() };
}

function refresh() {
  beat();
  const next = makeSnapshot();
  if (next.running !== snapshot.running || next.task !== snapshot.task || next.elapsedSec !== snapshot.elapsedSec) {
    snapshot = next;
    listeners.forEach((l) => l());
  }
  syncInterval();
}

function syncInterval() {
  const want = !!current; // the heartbeat runs with or without a subscriber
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

// A timer restored from storage: apply the sleep rule to the time away, then keep it beating.
if (current) refresh();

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
  beat();
  // The start as if there had been no gaps, so callers can subtract it from now.
  return current ? { task: current.task, startedAt: Date.now() - countedMs(current, Date.now()) } : null;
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
    try {
      localStorage.setItem(HB_KEY, String(current.startedAt));
    } catch {
      /* ignore */
    }
    save();
    refresh();
  },
  /** Stop the timer and log the time against the task. Returns the whole minutes logged (0 if under a minute). */
  stop(): number {
    beat(); // a click straight after waking, before the next tick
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

