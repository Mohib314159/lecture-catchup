/**
 * Continuous focus session: a small state machine that carries the user through today's queue
 * (lecture -> sheet -> next task, with breaks) without hunting through tabs.
 *
 *   idle -> running(task) -> transition -> running(next) ... -> finished
 *                 |  ^            |
 *              paused/resume   break -> running(next)
 *
 * - Persisted in localStorage ('lc:session'), so it survives reloads and the app window closing.
 * - Time is logged ONLY through the shared focus timer (timer.ts): one timer per task, a stop logs once.
 * - Completion is detected by watching AppState (lecture.done / sheet.done), never by polling the video.
 * - Adjustments (skip, reorder, do-now) are written to AppState.queue through core/queue.ts; the plan is untouched.
 */
import { useSyncExternalStore } from 'react';
import { buildQueue, doNow, skipForToday, taskKey, type QueueItem } from '@core/queue';
import { today as todayFn } from '@core';
import { actions, getState, mutate, subscribe as subscribeState } from './store';
import { lapTimer, type PauseReason } from './questions';
import { countedMs, timer } from './timer';
import { openTask } from './workspace';

export type SessionPhase = 'idle' | 'running' | 'paused' | 'transition' | 'break' | 'finished';

export interface SessionTask {
  key: string;
  kind: 'lecture' | 'sheet';
  refId: string;
  moduleId: string;
  title: string;
  /** Planned minutes for this block (from the queue). */
  estMin: number;
}

export interface TransitionInfo {
  /** The task that just ended. */
  title: string;
  key: string;
  kind: 'lecture' | 'sheet';
  moduleId: string;
  reason: 'done' | 'manual';
  actualMin: number;
  estMin: number;
  /** estMin - actualMin: positive means ahead of the estimate. */
  aheadMin: number;
  nextKey?: string;
  breakDue: boolean;
  /** Epoch ms at which the cancelable countdown fires. */
  autoAt?: number;
}

export interface SessionConfig {
  /** Advance on its own after a cancelable countdown. */
  autoAdvance: boolean;
  autoAdvanceSec: number;
  breaksEnabled: boolean;
  /** Suggest a break after this many minutes of active work. */
  breakEveryMin: number;
  breakMin: number;
}

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  autoAdvance: false,
  autoAdvanceSec: 10,
  breaksEnabled: true,
  breakEveryMin: 90,
  breakMin: 10,
};

interface Data {
  v: 1;
  phase: SessionPhase;
  date: string;
  startedAt: number;
  current?: SessionTask;
  /** Active ms banked on the current task (excludes the running segment). */
  taskMs: number;
  runningSince?: number;
  /** Active ms banked since the last break. */
  workMs: number;
  /** Active ms (since last break) at which a break is next suggested. */
  nextBreakAtMs: number;
  /** Tasks the session has moved past (done, skipped, or left with Next). Never re-offered this session. */
  passed: string[];
  completed: string[];
  totalMs: number;
  breaksTaken: number;
  breakEndsAt?: number;
  breakOver?: boolean;
  /** A break on its own (after a sheet, say), with no study session around it. */
  soloBreak?: boolean;
  transition?: TransitionInfo;
  /** Last time a window saw the session alive. */
  seenAt: number;
}

export interface SessionSnapshot {
  phase: SessionPhase;
  active: boolean;
  current?: SessionTask;
  elapsedSec: number;
  estMin: number;
  /** Next queue item after the current one (not yet passed). */
  next?: QueueItem;
  remainingCount: number;
  completedCount: number;
  totalSec: number;
  breakSuggested: boolean;
  breakRemainingSec: number;
  breakOver: boolean;
  /** The break stands alone: ending it goes back to no session. */
  soloBreak: boolean;
  transition?: TransitionInfo;
  /** Seconds left on the auto-advance countdown, if one is running. */
  countdownSec?: number;
  config: SessionConfig;
}

const KEY = 'lc:session';
const CFG_KEY = 'lc:session-cfg';
const TIMER_KEY = 'lc:timer';
/** If no window saw a running session for this long, treat the machine as asleep and pause. */
const GAP_MS = 15 * 60_000;
const SNOOZE_MS = 20 * 60_000;
const HEARTBEAT_MS = 20_000;

const listeners = new Set<() => void>();
let data: Data = freshData();
let cfg: SessionConfig = loadConfig();
let snapshot: SessionSnapshot;
let interval: ReturnType<typeof setInterval> | null = null;
let lastHeartbeat = 0;
let queueCache: { state: unknown; date: string; q: ReturnType<typeof buildQueue> } | null = null;

function freshData(): Data {
  return { v: 1, phase: 'idle', date: todayFn(), startedAt: 0, taskMs: 0, workMs: 0, nextBreakAtMs: 0, passed: [], completed: [], totalMs: 0, breaksTaken: 0, seenAt: Date.now() };
}

function loadConfig(): SessionConfig {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    return { ...DEFAULT_SESSION_CONFIG, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULT_SESSION_CONFIG };
  }
}

function loadData(): Data | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Data;
    return p && p.v === 1 && typeof p.phase === 'string' ? p : null;
  } catch {
    return null;
  }
}

function save() {
  try {
    if (data.phase === 'idle') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* private mode: keep in memory */
  }
}

/** Pick up what another window wrote. Call before acting on anything that can race. */
function reload() {
  const d = loadData();
  data = d ?? (data.phase === 'idle' ? data : freshData());
}

/* ------------------------------ timer glue ------------------------------ */

function persistedTimer(): { task: { kind: string; refId: string }; startedAt: number; gaps?: [number, number][] } | null {
  try {
    const raw = localStorage.getItem(TIMER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function timerIsOurs(t: SessionTask | undefined): boolean {
  const p = persistedTimer();
  return !!(t && p && p.task.kind === t.kind && p.task.refId === t.refId);
}

/**
 * Stop the shared timer if it is timing this session's task. The timer logs the minutes, exactly once.
 * A sheet timed by the lap timer (state/questions.ts) has its lap paused instead; it logs its own time.
 */
function stopTimer(t: SessionTask | undefined, reason: PauseReason = 'left') {
  if (timerIsOurs(t)) timer.stop();
  if (t?.kind === 'sheet') lapTimer.pause(t.refId, reason);
}

function startTimer(t: SessionTask) {
  timer.start({ kind: t.kind, refId: t.refId, title: t.title, moduleId: t.moduleId });
}

/* ------------------------------ helpers ------------------------------ */

const toTask = (i: QueueItem): SessionTask => ({ key: i.key, kind: i.kind, refId: i.refId, moduleId: i.moduleId, title: i.title, estMin: i.minutes });

function bank(now: number) {
  if (data.runningSince !== undefined) {
    const d = Math.max(0, now - data.runningSince);
    data.taskMs += d;
    data.workMs += d;
    data.totalMs += d;
    data.runningSince = undefined;
  }
}

function queue() {
  const s = getState();
  const date = data.date;
  if (!queueCache || queueCache.state !== s || queueCache.date !== date) queueCache = { state: s, date, q: buildQueue(s, date) };
  return queueCache.q;
}

function nextItem(): QueueItem | undefined {
  return queue().items.find((i) => i.key !== data.current?.key && !data.passed.includes(i.key));
}

function currentDone(): boolean {
  const c = data.current;
  if (!c) return false;
  const s = getState();
  return !!(c.kind === 'lecture' ? s.lectures.find((l) => l.id === c.refId) : s.sheets.find((x) => x.id === c.refId))?.done;
}

function currentMissing(): boolean {
  const c = data.current;
  if (!c) return false;
  const s = getState();
  return !(c.kind === 'lecture' ? s.lectures.some((l) => l.id === c.refId) : s.sheets.some((x) => x.id === c.refId));
}

function breakDueNow(now: number): boolean {
  if (!cfg.breaksEnabled) return false;
  const live = data.workMs + (data.runningSince !== undefined ? now - data.runningSince : 0);
  return live >= data.nextBreakAtMs;
}

/* ------------------------------ transitions ------------------------------ */

function beginTask(item: QueueItem, open: boolean) {
  const now = Date.now();
  data.current = toTask(item);
  data.phase = 'running';
  data.taskMs = 0;
  data.runningSince = now;
  data.transition = undefined;
  data.breakEndsAt = undefined;
  data.breakOver = false;
  startTimer(data.current);
  if (open) openTask({ kind: item.kind, refId: item.refId });
}

/** End the current task: bank time, stop the timer (logs once), mark passed. Returns minutes for display. */
function endCurrent(): { actualMin: number; estMin: number } {
  const c = data.current;
  bank(Date.now());
  const actualMin = Math.round(data.taskMs / 60_000);
  stopTimer(c);
  if (c && !data.passed.includes(c.key)) data.passed.push(c.key);
  return { actualMin, estMin: c?.estMin ?? 0 };
}

function finish() {
  data.phase = 'finished';
  data.runningSince = undefined;
  data.breakEndsAt = undefined;
}

function startNextOrFinish() {
  const n = nextItem();
  if (!n) {
    data.current = undefined;
    finish();
    return;
  }
  beginTask(n, true);
}

function enterTransition(reason: 'done' | 'manual') {
  const c = data.current;
  if (!c) return;
  const { actualMin, estMin } = endCurrent();
  if (reason === 'done' && !data.completed.includes(c.key)) data.completed.push(c.key);
  const n = nextItem();
  const now = Date.now();
  const info: TransitionInfo = {
    title: c.title,
    key: c.key,
    kind: c.kind,
    moduleId: c.moduleId,
    reason,
    actualMin,
    estMin,
    aheadMin: estMin - actualMin,
    nextKey: n?.key,
    breakDue: breakDueNow(now),
    autoAt: cfg.autoAdvance && n ? now + cfg.autoAdvanceSec * 1000 : undefined,
  };
  data.transition = info;
  data.current = c;
  data.phase = n ? 'transition' : 'finished';
}

function commit() {
  data.seenAt = Date.now();
  save();
  emit();
}

/* ------------------------------ public actions ------------------------------ */

export const session = {
  /**
   * Start (or continue) the session. `fromKey` makes a specific task the first one ("do something else now").
   * If a session is already active it just returns to it.
   */
  start(opts: { fromKey?: string } = {}): void {
    reload();
    if (data.phase === 'paused') return session.resume();
    if (data.phase === 'break' && data.soloBreak) data = freshData();
    if (data.phase === 'running' || data.phase === 'transition' || data.phase === 'break') return;
    const date = todayFn();
    if (opts.fromKey) mutate((s) => doNow(s, date, opts.fromKey!));
    data = { ...freshData(), date, startedAt: Date.now(), nextBreakAtMs: cfg.breakEveryMin * 60_000 };
    queueCache = null;
    const first = queue().items[0];
    if (!first) {
      data.phase = 'finished';
    } else {
      beginTask(first, true);
    }
    commit();
    syncInterval();
  },

  pause() {
    reload();
    if (data.phase !== 'running') return;
    bank(Date.now());
    stopTimer(data.current, 'user');
    data.phase = 'paused';
    commit();
  },

  resume(): void {
    reload();
    if (data.phase === 'break') return data.soloBreak ? session.start() : session.endBreak();
    if (data.phase !== 'paused' || !data.current) return;
    if (currentDone()) {
      enterTransition('done');
    } else {
      data.phase = 'running';
      data.runningSince = Date.now();
      startTimer(data.current);
      openTask(data.current);
    }
    commit();
  },

  /** Leave the current task (done or not) and open the next one straight away. */
  next() {
    reload();
    if (data.phase === 'transition') return session.advance();
    if (data.phase !== 'running' && data.phase !== 'paused') return;
    endCurrent();
    startNextOrFinish();
    commit();
  },

  /** Skip the current task for today (it rolls forward to tomorrow's plan) and open the next. */
  skip() {
    reload();
    if (data.phase !== 'running' && data.phase !== 'paused') return;
    const c = data.current;
    endCurrent();
    if (c) {
      const date = data.date;
      mutate((s) => skipForToday(s, date, c.key));
    }
    startNextOrFinish();
    commit();
  },

  /** From the transition card: go to the next task (or the break if one is due and the countdown fired). */
  advance() {
    reload();
    if (data.phase !== 'transition') return;
    startNextOrFinish();
    commit();
  },

  /** Start a break now. Also valid straight from running or from the transition card. */
  startBreak(minutes?: number) {
    reload();
    const solo = data.phase === 'idle';
    if (data.phase === 'running' || data.phase === 'paused') {
      // Mid-task break: pause the task (time is logged) but keep it as the one to come back to.
      bank(Date.now());
      stopTimer(data.current, 'break');
    } else if (solo) {
      data = { ...freshData(), startedAt: Date.now(), soloBreak: true };
    } else if (data.phase !== 'transition') return;
    const now = Date.now();
    data.phase = 'break';
    data.breakEndsAt = now + (minutes ?? cfg.breakMin) * 60_000;
    data.breakOver = false;
    data.workMs = 0;
    data.nextBreakAtMs = cfg.breakEveryMin * 60_000;
    data.breaksTaken += 1;
    data.transition = undefined;
    commit();
    if (solo) syncInterval();
  },

  /** End the break early (or when it is over): back to the interrupted task, else the next one. */
  endBreak() {
    reload();
    if (data.phase !== 'break') return;
    if (data.soloBreak) return session.stop();
    const c = data.current;
    if (c && !data.passed.includes(c.key) && !currentDone() && !currentMissing()) {
      // The break interrupted this task: pick it up again.
      data.phase = 'running';
      data.runningSince = Date.now();
      data.breakEndsAt = undefined;
      data.breakOver = false;
      startTimer(c);
      openTask(c);
    } else {
      startNextOrFinish();
    }
    commit();
  },

  /** "Not now": push the break suggestion back. */
  snoozeBreak() {
    reload();
    const now = Date.now();
    const live = data.workMs + (data.runningSince !== undefined ? now - data.runningSince : 0);
    data.nextBreakAtMs = live + SNOOZE_MS;
    if (data.transition) data.transition = { ...data.transition, breakDue: false };
    commit();
  },

  /** Stop the countdown but stay on the transition card. */
  cancelAutoAdvance() {
    reload();
    if (data.transition?.autoAt === undefined) return;
    data.transition = { ...data.transition, autoAt: undefined };
    commit();
  },

  /**
   * "Do something else now": make `key` the active task. The task you leave stays in the queue
   * (it is not marked as passed), so nothing is lost and the day's target is unchanged.
   */
  switchTo(key: string, open = true) {
    reload();
    if (data.phase === 'idle' || data.phase === 'finished' || data.soloBreak) return session.start({ fromKey: key });
    if (data.current?.key === key && data.phase === 'running') return;
    const date = data.date;
    if (data.phase === 'running' || data.phase === 'paused') {
      bank(Date.now());
      stopTimer(data.current);
    }
    mutate((s) => doNow(s, date, key));
    queueCache = null;
    data.passed = data.passed.filter((k) => k !== key);
    const item = queue().items.find((i) => i.key === key);
    if (!item) {
      // Not startable (finished or deleted): put things back the way they were.
      data.phase = data.current ? 'paused' : 'idle';
      commit();
      return;
    }
    beginTask(item, open);
    commit();
    syncInterval();
  },

  /** The player opened another task by itself: a session that is going moves on to it. Never starts one. */
  follow(key: string) {
    reload();
    if (data.phase === 'idle' || data.phase === 'finished' || data.soloBreak) return;
    session.switchTo(key, false);
  },

  /** Stop the whole session. The current task keeps whatever progress it has; time is logged once. */
  stop() {
    reload();
    if (data.phase === 'idle') return;
    if (data.phase === 'running' || data.phase === 'paused') {
      if (data.current?.kind === 'sheet') lapTimer.pause(data.current.refId, 'user');
      endCurrent();
    }
    data = { ...freshData(), date: data.date };
    save();
    syncInterval();
    emit();
  },

  /** Reopen the current task in the study window / workspace. */
  reopenCurrent() {
    if (data.current) openTask(data.current);
  },

  setConfig(patch: Partial<SessionConfig>) {
    cfg = { ...cfg, ...patch };
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    } catch {
      /* ignore */
    }
    emit();
  },
};

/* ------------------------------ ticking ------------------------------ */

/** Drive the clock-based rules. Runs every second while a session is active; exported for tests. */
export function tick() {
  if (data.phase === 'idle') return;
  const now = Date.now();
  if (data.phase === 'transition' && data.transition?.autoAt !== undefined && now >= data.transition.autoAt) {
    reload();
    if (data.phase === 'transition' && data.transition?.autoAt !== undefined && now >= data.transition.autoAt) {
      if (data.transition.breakDue) session.startBreak();
      else session.advance();
      return;
    }
  }
  // Working again ends a break taken on its own.
  if (data.phase === 'break' && data.soloBreak && (lapTimer.snapshot().running || persistedTimer())) {
    session.stop();
    return;
  }
  if (data.phase === 'break' && data.breakEndsAt !== undefined && now >= data.breakEndsAt && !data.breakOver) {
    reload();
    if (data.phase === 'break' && !data.breakOver) {
      if (cfg.autoAdvance && !data.soloBreak) {
        session.endBreak();
        return;
      }
      data.breakOver = true;
      commit();
      return;
    }
  }
  if (now - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = now;
    data.seenAt = now;
    save();
  }
  emit();
}

function syncInterval() {
  const want = data.phase !== 'idle' && data.phase !== 'finished';
  if (want && !interval) interval = setInterval(tick, 1000);
  if (!want && interval) {
    clearInterval(interval);
    interval = null;
  }
}

/* ------------------------------ completion watcher ------------------------------ */

function checkCompletion() {
  if (data.phase !== 'running' || !data.current) return;
  if (!currentDone() && !currentMissing()) return;
  reload(); // another window may have handled it already
  if (data.phase !== 'running' || !data.current || (!currentDone() && !currentMissing())) return;
  enterTransition(currentDone() ? 'done' : 'manual');
  commit();
}

subscribeState(() => {
  queueCache = null;
  checkCompletion();
});

/* ------------------------------ snapshot & hook ------------------------------ */

function buildSnapshot(): SessionSnapshot {
  const now = Date.now();
  const c = data.current;
  const live = data.runningSince !== undefined ? now - data.runningSince : 0;
  const active = data.phase !== 'idle';
  const next = active && data.phase !== 'finished' ? nextItem() : undefined;
  const q = active ? queue() : undefined;
  const remaining = q ? q.items.filter((i) => !data.passed.includes(i.key) && i.key !== c?.key).length : 0;
  const breakDue = data.phase === 'running' && breakDueNow(now);
  return {
    phase: data.phase,
    active,
    current: c,
    elapsedSec: Math.floor((data.taskMs + live) / 1000),
    estMin: c?.estMin ?? 0,
    next,
    remainingCount: remaining,
    completedCount: data.completed.length,
    totalSec: Math.floor((data.totalMs + live) / 1000),
    breakSuggested: breakDue,
    breakRemainingSec: data.breakEndsAt !== undefined ? Math.max(0, Math.ceil((data.breakEndsAt - now) / 1000)) : 0,
    breakOver: !!data.breakOver,
    soloBreak: !!data.soloBreak,
    transition: data.transition,
    countdownSec: data.transition?.autoAt !== undefined ? Math.max(0, Math.ceil((data.transition.autoAt - now) / 1000)) : undefined,
    config: cfg,
  };
}

function same(a: SessionSnapshot, b: SessionSnapshot): boolean {
  return (
    a.phase === b.phase && a.current === b.current && a.elapsedSec === b.elapsedSec && a.next?.key === b.next?.key &&
    a.remainingCount === b.remainingCount && a.completedCount === b.completedCount && a.totalSec === b.totalSec &&
    a.breakSuggested === b.breakSuggested && a.breakRemainingSec === b.breakRemainingSec && a.breakOver === b.breakOver && a.soloBreak === b.soloBreak &&
    a.transition === b.transition && a.countdownSec === b.countdownSec && a.config === b.config
  );
}

snapshot = buildSnapshot();

function emit() {
  const next = buildSnapshot();
  if (!same(snapshot, next)) {
    snapshot = next;
    listeners.forEach((l) => l());
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSession(): SessionSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

export function getSession(): SessionSnapshot {
  return snapshot;
}

/* ------------------------------ rehydrate ------------------------------ */

/** Load persisted state. Runs at import; exported so tests can simulate a reload. */
export function _rehydrate() {
  if (interval) {
    clearInterval(interval);
    interval = null;
  }
  queueCache = null;
  cfg = loadConfig();
  data = loadData() ?? freshData();
  const now = Date.now();
  if (data.phase !== 'idle' && data.date !== todayFn() && now - data.seenAt > 6 * 3600_000) {
    // A session from an earlier day: drop it. Time on its timer is not logged (it would be hours of idle).
    if (timerIsOurs(data.current)) timer.discard();
    data = freshData();
    save();
  } else if (data.phase === 'running' && now - data.seenAt > GAP_MS) {
    // The machine slept or the window was closed for a long time: only count time up to the last heartbeat.
    const c = data.current;
    const p = persistedTimer();
    if (data.runningSince !== undefined) {
      const end = Math.max(data.runningSince, data.seenAt);
      const d = end - data.runningSince;
      data.taskMs += d;
      data.workMs += d;
      data.totalMs += d;
      data.runningSince = undefined;
      if (timerIsOurs(c) && p) {
        timer.discard();
        const mins = Math.floor(countedMs(p, end) / 60_000);
        if (c && mins >= 1) actions.logSession(c.kind, c.refId, mins, 'timer');
      }
    }
    data.phase = 'paused';
    save();
  } else if (data.phase === 'running' && data.current && !(data.current.kind === 'sheet' && lapTimer.handles(data.current.refId))) {
    // No-op when it is already running; restores it if it was cleared. A sheet with questions is
    // timed by its lap timer, which restores itself (and only runs while its workspace is open).
    startTimer(data.current);
  }
  lastHeartbeat = now;
  snapshot = buildSnapshot();
  syncInterval();
  listeners.forEach((l) => l());
  if (data.phase === 'running') checkCompletion(); // finished while the app was closed
}

/** Test helper: forget everything in memory and storage. */
export function _resetSession() {
  if (interval) clearInterval(interval);
  interval = null;
  queueCache = null;
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(CFG_KEY);
  } catch {
    /* ignore */
  }
  cfg = { ...DEFAULT_SESSION_CONFIG };
  data = freshData();
  snapshot = buildSnapshot();
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      data = loadData() ?? freshData();
      queueCache = null;
      syncInterval();
      emit();
    } else if (e.key === CFG_KEY) {
      cfg = loadConfig();
      emit();
    }
  });
  _rehydrate();
}

export { taskKey };
