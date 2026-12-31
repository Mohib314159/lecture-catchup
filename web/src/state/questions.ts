/**
 * Problem-sheet lap timer and question editing. OWNER: sheet workspace agent.
 *
 * LAP TIMER
 * - Opening a sheet's workspace starts timing its current question (the first one not yet pressed).
 *   Solved / Attempted / Skip close the lap (QuestionLap), set the status, move to the next fresh
 *   question in sheet order and start its timer straight away. Attempted and skipped questions stay
 *   outstanding for revisiting; they are not offered again in the same pass.
 * - One lap runs at a time across every sheet and window. It is persisted in localStorage
 *   ('lc:laps') as {questionId, since} per sheet: `since` is the start of the running segment. Time
 *   already banked lives in AppState (question.activeSec), and a question's open lap is
 *   activeSec minus its closed laps plus the running segment. A segment is committed exactly once
 *   (on press, pause, revisit or leaving), always after the engine state that ends it is saved, so a
 *   crash can lose a segment but never count one twice.
 * - Inactivity never pauses: the student is writing on paper. A hidden tab keeps counting too.
 *   Pausing happens only on: Pause, a session pause/break, leaving the workspace, closing the page,
 *   or the computer sleeping (no heartbeat for SLEEP_GAP_MS: time counts up to the last heartbeat,
 *   the gap is reported and can be added back by hand).
 * - A reload (back within RELOAD_GRACE_MS) keeps the segment running from its original start.
 * - The focus timer (timer.ts) and this timer never both run: starting a lap stops the focus timer
 *   (absorbing it when it was timing the same sheet), and the focus timer hands sheet tasks to the
 *   lap timer through its delegate. Sheet time is logged here as 'workspace' sessions, once.
 */
import { today as todayFn, toISODate } from '@core';
import type { DetectedQuestion, ProblemSheet, QuestionLap, QuestionStatus, SheetQuestion, StudySession } from '@core';
import {
  OUTCOME_STATUS,
  canAutoDetect,
  firstFreshId,
  insertSubparts,
  makeQuestions,
  mergeDetected,
  mergeQuestions,
  moveQuestion,
  newQuestion,
  nextFreshId,
  openLapSec,
  questionProgressPatch,
  type LapOutcome,
} from '@core/questions';
import { withSolutionChoice } from '@core/library';
import { useSyncExternalStore } from 'react';
import { toast } from '../lib/toast';
import { getResource } from './library';
import { getState, mutate } from './store';
import { focusTimerState, setFocusTimerDelegate, timer as focusTimer, type TimerTask } from './timer';

/* ------------------------------------------------------------------ */
/* Segments: committing time to the store                              */
/* ------------------------------------------------------------------ */

export interface Segment {
  sheetId: string;
  questionId: string;
  startedAt: number;
  endedAt: number;
  sec: number;
}

/** Sessions of the same question this close together are merged into one. */
export const MERGE_GAP_MS = 10 * 60_000;

const sid = () => `ss-${Math.random().toString(36).slice(2, 10)}`;

function makeSegment(sheetId: string, questionId: string, startedAt: number, endedAt: number): Segment {
  const end = Math.max(startedAt, endedAt);
  return { sheetId, questionId, startedAt, endedAt: end, sec: Math.floor((end - startedAt) / 1000) };
}

/**
 * Add a finished segment to a question: question.activeSec, whole minutes into sheet.actualMin and
 * a merged StudySession (kind 'sheet', source 'workspace'). Sub-minute remainders stay in
 * activeSec until they add up to a whole minute, so there are no sub-minute sessions.
 */
export function commitSegment(seg: Segment) {
  if (seg.sec <= 0) return;
  // A lap across local midnight belongs to both days.
  const midnight = new Date(seg.endedAt).setHours(0, 0, 0, 0);
  if (seg.startedAt < midnight && seg.endedAt > midnight) {
    const sec = Math.min(seg.sec, Math.floor((midnight - seg.startedAt) / 1000));
    commitSegment({ ...seg, endedAt: midnight - 1, sec });
    commitSegment({ ...seg, startedAt: midnight, sec: seg.sec - sec });
    return;
  }
  mutate((s) => {
    const sheet = s.sheets.find((x) => x.id === seg.sheetId);
    const q = sheet?.questions?.find((x) => x.id === seg.questionId);
    if (!sheet || !q) return s;
    const before = q.activeSec || 0;
    const after = before + seg.sec;
    const minutes = Math.floor(after / 60) - Math.floor(before / 60);
    const endedISO = new Date(seg.endedAt).toISOString();
    let sessions = s.sessions;
    if (minutes > 0) {
      let k = -1;
      for (let i = sessions.length - 1; i >= 0 && i >= sessions.length - 60; i--) {
        const x = sessions[i];
        if (x.source === 'workspace' && x.kind === 'sheet' && x.refId === sheet.id && x.questionId === q.id) {
          k = i;
          break;
        }
      }
      const prev = k >= 0 ? sessions[k] : undefined;
      const prevEnd = prev?.endedAt ? Date.parse(prev.endedAt) : NaN;
      if (prev && prev.date === toISODate(new Date(seg.endedAt)) && Number.isFinite(prevEnd) && seg.startedAt - prevEnd <= MERGE_GAP_MS && seg.startedAt >= prevEnd - 1000) {
        const merged: StudySession = { ...prev, minutes: prev.minutes + minutes, endedAt: endedISO };
        sessions = sessions.map((x, i) => (i === k ? merged : x));
      } else {
        sessions = [
          ...sessions,
          {
            id: sid(),
            date: toISODate(new Date(seg.endedAt)),
            kind: 'sheet',
            refId: sheet.id,
            moduleId: sheet.moduleId,
            minutes,
            startedAt: new Date(seg.startedAt).toISOString(),
            endedAt: endedISO,
            questionId: q.id,
            source: 'workspace',
          },
        ];
      }
    }
    const now = new Date().toISOString();
    return {
      ...s,
      sessions,
      sheets: s.sheets.map((x) =>
        x.id !== sheet.id
          ? x
          : {
              ...x,
              actualMin: (x.actualMin ?? 0) + Math.max(0, minutes),
              questions: x.questions!.map((y) => (y.id === q.id ? { ...y, activeSec: after, updatedAt: now } : y)),
            },
      ),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Store helpers                                                       */
/* ------------------------------------------------------------------ */

type Patch = Partial<Omit<SheetQuestion, 'id'>>;

const nowISO = () => new Date().toISOString();
const iso = (ms: number) => new Date(ms).toISOString();
const sheetOf = (id: string) => getState().sheets.find((x) => x.id === id);

function mapSheet(sheetId: string, fn: (sheet: ProblemSheet) => ProblemSheet | null) {
  mutate((s) => {
    const sheet = s.sheets.find((x) => x.id === sheetId);
    if (!sheet) return s;
    const next = fn(sheet);
    if (!next || next === sheet) return s;
    return { ...s, sheets: s.sheets.map((x) => (x.id === sheetId ? next : x)) };
  });
}

/** Apply a new question list and recompute progress/done from it unless progress is overridden. */
function withQuestions(sheet: ProblemSheet, questions: SheetQuestion[], extra: Partial<ProblemSheet> = {}): ProblemSheet {
  const next: ProblemSheet = { ...sheet, ...extra, questions };
  const patch = questionProgressPatch(next);
  return patch ? { ...next, ...patch } : next;
}

/** A sheet that already has a hand-set percentage keeps it when questions first appear. */
function keepManualProgress(sheet: ProblemSheet): Partial<ProblemSheet> {
  const first = !sheet.questions?.length;
  return first && !sheet.progressOverride && (sheet.progress > 0.001 || sheet.done) ? { progressOverride: true } : {};
}

/* ------------------------------------------------------------------ */
/* Lap engine                                                          */
/* ------------------------------------------------------------------ */

/** No heartbeat for this long means the computer slept: the gap is not counted. */
export const SLEEP_GAP_MS = 30 * 60_000;
/** Without a page-close mark a lap is given this long: hidden tabs may tick only once a minute. */
export const THROTTLE_GRACE_MS = 90_000;
/** Back within this long after the page went away (a reload): the lap keeps running from its start. */
export const RELOAD_GRACE_MS = 20_000;
/** The rating chips stay up this long after a press. */
export const RATE_WINDOW_MS = 20_000;
const KEY = 'lc:laps';
const HB_KEY = 'lc:laps:hb';
const PRUNE_MS = 120 * 86_400_000;

/**
 * Why a lap is not running. user/break stay paused when the workspace is opened again; the others
 * (left the workspace, closed the page, computer slept, another timer took over) resume on opening.
 */
export type PauseReason = 'user' | 'break' | 'left' | 'closed' | 'sleep' | 'switched';

/** Everything needed to take the last press back exactly. */
export interface UndoRecord {
  questionId: string;
  /** Epoch ms of the press (= the lap's endedAt). */
  at: number;
  prevStatus: QuestionStatus;
  prevDifficulty?: SheetQuestion['difficulty'];
  prevHelp?: SheetQuestion['help'];
  prevLapStart?: number;
  nextId?: string;
  nextPrevStatus?: QuestionStatus;
  /** The next question's activeSec at the press: time it gains afterwards goes back to `questionId`. */
  nextActiveSec: number;
  /** The press opened the next question's lap (so undo closes it again). */
  nextLapOpened: boolean;
}

export interface SheetRun {
  /** The question being timed (running or paused). Undefined once every question has been pressed. */
  questionId?: string;
  /** Epoch ms the running segment started; undefined while paused. */
  since?: number;
  paused?: PauseReason;
  pausedAt?: number;
  /** Epoch ms each still-open lap started. */
  lapStart: Record<string, number>;
  undo?: UndoRecord;
  /** The last press, for the rating chips and the "check the solutions" offer. */
  lastPress?: { questionId: string; at: number; outcome: LapOutcome; sec: number };
  /** Computer-sleep gap that was left out, shown as a note (and can be added back). */
  slept?: { questionId: string; from: number; sec: number };
  /** Another timer took over (shown in the note). */
  switchedTo?: string;
  updatedAt: number;
}

interface Persisted {
  v: 1;
  sheets: Record<string, SheetRun>;
  /** Set when the page went away while a lap was running. */
  closedAt?: number;
  /** The window showing the running sheet's workspace went away (closed or reloading). */
  left?: { sheetId: string; at: number };
}

export interface LapSnapshot {
  running: { sheetId: string; questionId: string; since: number; segSec: number } | null;
  sheets: Readonly<Record<string, SheetRun>>;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface LapEngineOptions {
  now?: () => number;
  storage?: Store | null;
}

const emptyRun = (t: number): SheetRun => ({ lapStart: {}, updatedAt: t });
const questionsOf = (sheetId: string) => sheetOf(sheetId)?.questions ?? [];
const has = (qs: readonly SheetQuestion[], id: string | undefined) => !!id && qs.some((q) => q.id === id);

export class LapTimer {
  private readonly now: () => number;
  private readonly storage: Store | null;
  private mem: Persisted = { v: 1, sheets: {} };
  private snap: LapSnapshot = { running: null, sheets: {} };
  private listeners = new Set<() => void>();
  private interval: ReturnType<typeof setInterval> | null = null;
  /** Sheets whose workspace this window has open. */
  private viewing = new Set<string>();

  constructor(opts: LapEngineOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.storage = opts.storage === undefined ? safeStorage() : opts.storage;
    this.mem = this.load();
    this.snap = this.makeSnap();
  }

  /* ---------------- reading ---------------- */

  snapshot(): LapSnapshot {
    return this.snap;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  run(sheetId: string): SheetRun | undefined {
    return this.mem.sheets[sheetId];
  }

  /** The running lap, if any. */
  running(): { sheetId: string; questionId: string; since: number } | null {
    for (const [sheetId, r] of Object.entries(this.mem.sheets)) {
      if (r.since !== undefined && r.questionId) return { sheetId, questionId: r.questionId, since: r.since };
    }
    return null;
  }

  isRunningOn(sheetId: string, questionId?: string): boolean {
    const r = this.mem.sheets[sheetId];
    return !!r && r.since !== undefined && (!questionId || r.questionId === questionId);
  }

  /** Live open-lap seconds of a question (banked + running). */
  lapSec(sheetId: string, q: SheetQuestion): number {
    const r = this.mem.sheets[sheetId];
    const seg = r && r.since !== undefined && r.questionId === q.id ? Math.max(0, Math.floor((this.now() - r.since) / 1000)) : 0;
    return openLapSec(q) + seg;
  }

  /** Sheets with questions are timed by laps; others fall back to the focus timer. */
  handles(sheetId: string): boolean {
    return questionsOf(sheetId).length > 0;
  }

  /* ---------------- actions ---------------- */

  /**
   * The workspace opened (or its questions just appeared): time the current question. A lap the
   * user paused (or a session break) stays paused, so the exact pause state is restored.
   */
  open(sheetId: string) {
    const t = this.now();
    const st = this.load();
    const qs = questionsOf(sheetId);
    this.viewing.add(sheetId);
    if (st.left?.sheetId === sheetId) {
      delete st.left;
      this.save(st);
    }
    if (qs.length === 0) return;
    const run = st.sheets[sheetId] ?? emptyRun(t);
    if (run.since !== undefined && has(qs, run.questionId)) return;
    if (run.paused === 'user' || run.paused === 'break') {
      this.mem = st;
      this.emit();
      return;
    }
    const sel = sheetOf(sheetId)?.selectedQuestionId;
    const qid = has(qs, run.questionId) ? run.questionId : qs.find((q) => q.id === sel && (q.status === 'not-started' || q.status === 'attempting'))?.id ?? firstFreshId(qs);
    if (!qid) {
      // Every question has been pressed: nothing to time, the summary shows.
      if (run.questionId || run.since !== undefined) {
        st.sheets[sheetId] = { ...run, questionId: undefined, since: undefined, updatedAt: t };
        this.save(st);
      }
      this.emit();
      return;
    }
    this.startOn(st, sheetId, qid, t, { ...run, switchedTo: undefined });
  }

  /** The workspace closed (navigated away): pause, resuming when it is opened again. */
  leave(sheetId: string) {
    this.viewing.delete(sheetId);
    this.pause(sheetId, 'left');
  }

  /** Pause. Explicit reasons (user, break) also upgrade a lap that is already paused. */
  pause(sheetId: string, reason: PauseReason = 'user', detail?: string) {
    const t = this.now();
    const st = this.load();
    const run = st.sheets[sheetId];
    if (!run) return;
    if (run.since === undefined) {
      if ((reason === 'user' || reason === 'break') && run.paused !== reason && run.questionId) {
        st.sheets[sheetId] = { ...run, paused: reason, updatedAt: t };
        this.save(st);
        this.emit();
      }
      return;
    }
    const seg = run.questionId ? makeSegment(sheetId, run.questionId, run.since, t) : null;
    st.sheets[sheetId] = { ...run, since: undefined, paused: reason, pausedAt: t, switchedTo: reason === 'switched' ? detail : undefined, updatedAt: t };
    this.save(st);
    if (seg) commitSegment(seg);
    this.emit();
  }

  /** Resume the current question (or the first fresh one). */
  resume(sheetId: string) {
    const t = this.now();
    const st = this.load();
    const qs = questionsOf(sheetId);
    const run = st.sheets[sheetId] ?? emptyRun(t);
    if (run.since !== undefined && has(qs, run.questionId)) return;
    const qid = has(qs, run.questionId) ? run.questionId : firstFreshId(qs);
    if (!qid) return;
    this.startOn(st, sheetId, qid, t, { ...run, switchedTo: undefined });
  }

  toggle(sheetId: string) {
    if (this.isRunningOn(sheetId)) this.pause(sheetId, 'user');
    else this.resume(sheetId);
  }

  /**
   * Solved / Attempted / Skip: close the current lap, set the status, start the next fresh
   * question's timer at once. Works while paused too (the lap is what was banked).
   */
  press(sheetId: string, outcome: LapOutcome): boolean {
    const t = this.now();
    const st = this.load();
    const run = st.sheets[sheetId];
    const sheet = sheetOf(sheetId);
    const qs = sheet?.questions ?? [];
    const q = qs.find((x) => x.id === run?.questionId);
    if (!run || !sheet || !q) return false;
    const status = OUTCOME_STATUS[outcome];
    const after = qs.map((x) => (x.id === q.id ? { ...x, status } : x));
    const nextId = nextFreshId(after, q.id);
    const next = nextId ? qs.find((x) => x.id === nextId) : undefined;
    const seg = run.since !== undefined ? makeSegment(sheetId, q.id, run.since, t) : null;
    const lapSec = openLapSec(q) + (seg?.sec ?? 0);
    const lapStart = { ...run.lapStart };
    const qLapStart = lapStart[q.id];
    delete lapStart[q.id];
    const nextLapOpened = !!next && lapStart[next.id] === undefined && openLapSec(next) === 0;
    if (nextLapOpened) lapStart[next!.id] = t;
    const undo: UndoRecord = {
      questionId: q.id,
      at: t,
      prevStatus: q.status,
      prevDifficulty: q.difficulty,
      prevHelp: q.help,
      prevLapStart: qLapStart,
      nextId,
      nextPrevStatus: next?.status,
      nextActiveSec: next?.activeSec ?? 0,
      nextLapOpened,
    };
    const carry = nextId ? this.takeFocus(sheetId, t) : 0;
    const others = nextId ? this.pauseOthers(st, sheetId, t) : [];
    st.sheets[sheetId] = {
      ...run,
      questionId: nextId,
      since: nextId ? t - carry : undefined,
      paused: undefined,
      pausedAt: undefined,
      switchedTo: undefined,
      lapStart,
      undo,
      lastPress: { questionId: q.id, at: t, outcome, sec: lapSec },
      updatedAt: t,
    };
    this.save(st, !!nextId);
    others.forEach(commitSegment);
    if (seg) commitSegment(seg);
    const lap: QuestionLap = { startedAt: iso(qLapStart ?? t - lapSec * 1000), endedAt: iso(t), sec: lapSec, outcome };
    mapSheet(sheetId, (sh) =>
      withQuestions(
        sh,
        (sh.questions ?? []).map((x) => {
          if (x.id === q.id) return { ...x, status, help: undefined, laps: [...(x.laps ?? []), lap], updatedAt: iso(t) };
          if (x.id === nextId && x.status === 'not-started') return { ...x, status: 'attempting' as const, updatedAt: iso(t) };
          return x;
        }),
        { selectedQuestionId: nextId ?? q.id },
      ),
    );
    this.emit();
    return true;
  }

  /** Optional 1..5 difficulty for a question's last lap (also the question's own rating). */
  rate(sheetId: string, questionId: string, difficulty: 1 | 2 | 3 | 4 | 5 | undefined) {
    mapSheet(sheetId, (sh) =>
      withQuestions(
        sh,
        (sh.questions ?? []).map((x) => {
          if (x.id !== questionId) return x;
          const laps = x.laps?.length ? [...x.laps.slice(0, -1), { ...x.laps[x.laps.length - 1], difficulty }] : x.laps;
          return { ...x, difficulty, laps, updatedAt: nowISO() };
        }),
      ),
    );
  }

  /**
   * Take the last press back exactly: its lap is removed, status and difficulty restored, and that
   * question's timer resumes with its time. If the timer is still on the question the press moved
   * to, the time since the press returns too (as if the press never happened).
   */
  undo(sheetId: string): boolean {
    const t = this.now();
    const st = this.load();
    const run = st.sheets[sheetId];
    const u = run?.undo;
    if (!run || !u) return false;
    const qs = questionsOf(sheetId);
    const q = qs.find((x) => x.id === u.questionId);
    const last = q?.laps?.[q.laps.length - 1];
    if (!q || !last || last.endedAt !== iso(u.at)) {
      st.sheets[sheetId] = { ...run, undo: undefined, updatedAt: t };
      this.save(st);
      this.emit();
      return false;
    }
    let moveSec = 0;
    let seg: Segment | null = null;
    const onNext = !!u.nextId && run.questionId === u.nextId;
    if (onNext) {
      const next = qs.find((x) => x.id === u.nextId);
      moveSec = next ? Math.max(0, (next.activeSec || 0) - u.nextActiveSec) : 0;
      if (run.since !== undefined) seg = makeSegment(sheetId, q.id, run.since, t);
    } else if (run.since !== undefined && run.questionId) {
      seg = makeSegment(sheetId, run.questionId, run.since, t);
    }
    const lapStart = { ...run.lapStart };
    if (u.prevLapStart !== undefined) lapStart[q.id] = u.prevLapStart;
    if (u.nextLapOpened && u.nextId) delete lapStart[u.nextId];
    const carry = this.takeFocus(sheetId, t);
    const others = this.pauseOthers(st, sheetId, t);
    st.sheets[sheetId] = {
      ...run,
      questionId: q.id,
      since: t - carry,
      paused: undefined,
      pausedAt: undefined,
      switchedTo: undefined,
      lapStart,
      undo: undefined,
      lastPress: undefined,
      updatedAt: t,
    };
    this.save(st, true);
    others.forEach(commitSegment);
    if (seg) commitSegment(seg);
    mapSheet(sheetId, (sh) =>
      withQuestions(
        sh,
        (sh.questions ?? []).map((x) => {
          if (x.id === q.id) {
            return { ...x, status: u.prevStatus, difficulty: u.prevDifficulty, help: u.prevHelp, laps: (x.laps ?? []).slice(0, -1), activeSec: (x.activeSec || 0) + moveSec, updatedAt: iso(t) };
          }
          if (onNext && x.id === u.nextId) {
            return { ...x, status: u.nextPrevStatus ?? x.status, activeSec: Math.max(0, (x.activeSec || 0) - moveSec), updatedAt: iso(t) };
          }
          return x;
        }),
        { selectedQuestionId: q.id },
      ),
    );
    this.emit();
    return true;
  }

  /** Two questions became one (`gone` into `into`): whatever was timing or remembering `gone` moves over. */
  absorb(sheetId: string, gone: string, into: string) {
    const t = this.now();
    const st = this.load();
    const run = st.sheets[sheetId];
    if (!run) return;
    const lapStart = { ...run.lapStart };
    const starts = [lapStart[into], lapStart[gone]].filter((x): x is number => x !== undefined);
    if (starts.length) lapStart[into] = Math.min(...starts);
    delete lapStart[gone];
    st.sheets[sheetId] = { ...run, questionId: run.questionId === gone ? into : run.questionId, lapStart, undo: undefined, lastPress: undefined, updatedAt: t };
    this.save(st);
    this.emit();
  }

  /**
   * Work on another question: the running lap is banked on the current question (status kept) and
   * the clicked question's timer starts. Clicking the current question resumes it.
   */
  revisit(sheetId: string, questionId: string) {
    const t = this.now();
    const st = this.load();
    const qs = questionsOf(sheetId);
    if (!has(qs, questionId)) return;
    const run = st.sheets[sheetId] ?? emptyRun(t);
    if (run.questionId === questionId) {
      if (run.since === undefined) this.resume(sheetId);
      return;
    }
    const seg = run.since !== undefined && run.questionId ? makeSegment(sheetId, run.questionId, run.since, t) : null;
    this.startOn(st, sheetId, questionId, t, { ...run, since: undefined, undo: undefined, lastPress: undefined, switchedTo: undefined }, seg);
  }

  /** Add a computer-sleep gap back to its question (the user was working after all). */
  countSleep(sheetId: string) {
    const st = this.load();
    const run = st.sheets[sheetId];
    const g = run?.slept;
    if (!run || !g) return;
    st.sheets[sheetId] = { ...run, slept: undefined, updatedAt: this.now() };
    this.save(st);
    commitSegment(makeSegment(sheetId, g.questionId, g.from, g.from + g.sec * 1000));
    this.emit();
  }

  dismissNote(sheetId: string) {
    const st = this.load();
    const run = st.sheets[sheetId];
    if (!run || (!run.slept && !run.switchedTo)) return;
    st.sheets[sheetId] = { ...run, slept: undefined, switchedTo: undefined, updatedAt: this.now() };
    this.save(st);
    this.emit();
  }

  /** Commit the running segment now and keep running (before editing a question's time by hand). */
  bank(sheetId: string) {
    const t = this.now();
    const st = this.load();
    const run = st.sheets[sheetId];
    if (!run || run.since === undefined || !run.questionId) return;
    const seg = makeSegment(sheetId, run.questionId, run.since, t);
    st.sheets[sheetId] = { ...run, since: t, updatedAt: t };
    this.save(st, true);
    commitSegment(seg);
    this.emit();
  }

  /**
   * The question list changed (a question removed, detection merged): a current question that no
   * longer exists is replaced by the first fresh one, keeping the running/paused state.
   */
  reconcile(sheetId: string) {
    const t = this.now();
    const st = this.load();
    const run = st.sheets[sheetId];
    if (!run) return;
    const qs = questionsOf(sheetId);
    if (has(qs, run.questionId) || !run.questionId) return;
    const wasRunning = run.since !== undefined;
    const lapStart = Object.fromEntries(Object.entries(run.lapStart).filter(([id]) => has(qs, id)));
    const base: SheetRun = { ...run, questionId: undefined, since: undefined, lapStart, undo: undefined, lastPress: undefined, updatedAt: t };
    const next = firstFreshId(qs);
    if (wasRunning && next) {
      this.startOn(st, sheetId, next, t, base);
      return;
    }
    st.sheets[sheetId] = { ...base, questionId: next };
    this.save(st);
    this.emit();
  }

  /** Forget a sheet's lap state without committing (the questions were replaced wholesale). */
  abandon(sheetId: string) {
    const st = this.load();
    if (!st.sheets[sheetId]) return;
    delete st.sheets[sheetId];
    this.save(st);
    this.emit();
  }

  /* ---------------- clocks ---------------- */

  /** Every second while a lap runs: heartbeat, and the sleep rule. Inactivity is never a reason to pause. */
  tick() {
    const r = this.running();
    if (!r) {
      this.syncInterval();
      return;
    }
    const t = this.now();
    const hb = this.readHB();
    if (hb !== null && t - hb > SLEEP_GAP_MS) {
      this.sleepPause(r.sheetId, hb, t);
      return;
    }
    if (this.mem.left && this.settleLeft(r.sheetId, t)) return;
    this.writeHB(t);
    this.emit();
  }

  /**
   * A new page load: a lap that was running when the page went away keeps running if this is just a
   * reload; otherwise it is paused at the last moment the page was alive (closed, or asleep).
   */
  restore() {
    const t = this.now();
    const st = this.load();
    const hb = this.readHB();
    const segs: Segment[] = [];
    let changed = false;
    for (const [sheetId, run] of Object.entries(st.sheets)) {
      if (run.since === undefined || !run.questionId) continue;
      const alive = Math.max(hb ?? 0, run.updatedAt, run.since);
      const age = t - alive;
      const closed = st.closedAt !== undefined && st.closedAt >= alive - 2000;
      if (age <= (closed ? RELOAD_GRACE_MS : THROTTLE_GRACE_MS)) continue;
      const asleep = !closed && age > SLEEP_GAP_MS;
      segs.push(makeSegment(sheetId, run.questionId, run.since, alive));
      st.sheets[sheetId] = {
        ...run,
        since: undefined,
        paused: asleep ? 'sleep' : 'closed',
        pausedAt: alive,
        slept: asleep ? { questionId: run.questionId, from: alive, sec: Math.floor(age / 1000) } : run.slept,
        updatedAt: t,
      };
      changed = true;
    }
    if (st.closedAt !== undefined) {
      delete st.closedAt;
      changed = true;
    }
    if (changed) this.save(st, false);
    else this.mem = st;
    if (this.running()) this.writeHB(t);
    this.syncInterval(); // another window's lap may be running: tick it here too
    segs.forEach(commitSegment);
    this.emit();
  }

  /** The page is going away (closed, reloaded, navigated off the app), or frozen (`unload` false). */
  pageHide(unload = true) {
    const r = this.running();
    if (!r) return;
    const t = this.now();
    const st = this.load();
    st.closedAt = t;
    if (unload && this.viewing.has(r.sheetId)) st.left = { sheetId: r.sheetId, at: t };
    this.save(st, true);
  }

  /** Another window changed the lap state. */
  external() {
    this.mem = this.load();
    this.syncInterval();
    this.emit();
  }

  /**
   * Focus-timer delegate: a sheet task with questions is timed here (the lap resumes, the focus
   * timer stays off); any other task pauses the running lap.
   */
  beforeFocusStart(task: TimerTask): boolean {
    if (task.kind === 'sheet') {
      const qs = questionsOf(task.refId);
      const run = this.load().sheets[task.refId];
      const qid = has(qs, run?.questionId) ? run!.questionId : firstFreshId(qs);
      if (qid) {
        this.resume(task.refId);
        return true;
      }
    }
    const r = this.running();
    if (r && !(task.kind === 'sheet' && task.refId === r.sheetId)) this.pause(r.sheetId, 'switched', task.title);
    return false;
  }

  /* ---------------- test helpers ---------------- */

  /** Simulate a page reload: forget memory, re-read storage, apply the restore rules. */
  _reload() {
    this.viewing.clear();
    this.mem = this.load();
    this.restore();
  }

  _reset() {
    this.viewing.clear();
    this.mem = { v: 1, sheets: {} };
    try {
      this.storage?.removeItem(KEY);
      this.storage?.removeItem(HB_KEY);
    } catch {
      /* ignore */
    }
    this.syncInterval();
    this.emit();
  }

  /* ---------------- internals ---------------- */

  /** Start timing `qid`: bank `seg` (the previous question), stop or absorb the focus timer, pause other sheets. */
  private startOn(st: Persisted, sheetId: string, qid: string, t: number, base: SheetRun, seg: Segment | null = null) {
    const qs = questionsOf(sheetId);
    const target = qs.find((q) => q.id === qid);
    if (!target) return;
    const carry = this.takeFocus(sheetId, t);
    const others = this.pauseOthers(st, sheetId, t);
    const lapStart = { ...base.lapStart };
    if (lapStart[qid] === undefined && openLapSec(target) === 0) lapStart[qid] = t - carry;
    st.sheets[sheetId] = { ...base, questionId: qid, since: t - carry, paused: undefined, pausedAt: undefined, lapStart, updatedAt: t };
    this.save(st, true);
    others.forEach(commitSegment);
    if (seg) commitSegment(seg);
    const sheet = sheetOf(sheetId);
    if (sheet && (target.status === 'not-started' || sheet.selectedQuestionId !== qid)) {
      mapSheet(sheetId, (sh) =>
        withQuestions(
          sh,
          (sh.questions ?? []).map((x) => (x.id === qid && x.status === 'not-started' ? { ...x, status: 'attempting' as const, updatedAt: iso(t) } : x)),
          { selectedQuestionId: qid },
        ),
      );
    }
    this.emit();
  }

  /** Pause laps running on other sheets (one lap at a time). Returns their segments to commit after saving. */
  private pauseOthers(st: Persisted, sheetId: string, t: number): Segment[] {
    const out: Segment[] = [];
    for (const [id, r] of Object.entries(st.sheets)) {
      if (id === sheetId || r.since === undefined) continue;
      if (r.questionId) out.push(makeSegment(id, r.questionId, r.since, t));
      st.sheets[id] = { ...r, since: undefined, paused: 'left', pausedAt: t, updatedAt: t };
    }
    return out;
  }

  /**
   * One timer: a focus timer on this sheet is absorbed (its time becomes lap time, returned in ms);
   * one on anything else is stopped, which logs its minutes once.
   */
  private takeFocus(sheetId: string, t: number): number {
    const f = focusTimerState();
    if (!f) return 0;
    if (f.task.kind === 'sheet' && f.task.refId === sheetId) {
      const carry = Math.max(0, t - f.startedAt);
      focusTimer.discard();
      if (carry >= 60_000) toast(`Added ${Math.floor(carry / 60_000)} min from the focus timer to this question`);
      return carry;
    }
    const mins = focusTimer.stop();
    toast(`Stopped the timer on ${f.task.title}${mins ? ` (${mins} min logged)` : ''}`);
    return 0;
  }

  /**
   * The window that had this workspace open went away while other windows stayed: unless it (or another
   * view of the sheet) comes back within the reload grace, the lap ends when it left.
   */
  private settleLeft(sheetId: string, t: number): boolean {
    const st = this.load();
    const left = st.left;
    const run = st.sheets[sheetId];
    if (!left || !run || run.since === undefined || !run.questionId) return false;
    const stale = left.sheetId !== sheetId || run.since > left.at || this.viewing.has(sheetId);
    if (!stale && t - left.at <= RELOAD_GRACE_MS) return false;
    delete st.left;
    if (stale) {
      this.save(st);
      return false;
    }
    const seg = makeSegment(sheetId, run.questionId, run.since, left.at);
    st.sheets[sheetId] = { ...run, since: undefined, paused: 'closed', pausedAt: left.at, updatedAt: t };
    this.save(st);
    commitSegment(seg);
    this.emit();
    return true;
  }

  private sleepPause(sheetId: string, hb: number, t: number) {
    const st = this.load();
    const run = st.sheets[sheetId];
    if (!run || run.since === undefined || !run.questionId) return;
    const from = Math.max(hb, run.since);
    const seg = makeSegment(sheetId, run.questionId, run.since, from);
    st.sheets[sheetId] = {
      ...run,
      since: undefined,
      paused: 'sleep',
      pausedAt: from,
      slept: { questionId: run.questionId, from, sec: Math.floor((t - from) / 1000) },
      updatedAt: t,
    };
    this.save(st);
    commitSegment(seg);
    this.emit();
  }

  private load(): Persisted {
    if (!this.storage) return clone(this.mem);
    try {
      const raw = this.storage.getItem(KEY);
      if (!raw) return { v: 1, sheets: {} };
      const p = JSON.parse(raw) as Persisted;
      return p && p.v === 1 && p.sheets && typeof p.sheets === 'object' ? p : { v: 1, sheets: {} };
    } catch {
      return clone(this.mem);
    }
  }

  /** Save the state; `beat` also writes the heartbeat (a lap just started). */
  private save(st: Persisted, beat = false) {
    const t = this.now();
    for (const [id, r] of Object.entries(st.sheets)) {
      if (r.since === undefined && t - r.updatedAt > PRUNE_MS) delete st.sheets[id];
    }
    this.mem = st;
    try {
      this.storage?.setItem(KEY, JSON.stringify(st));
    } catch {
      /* private mode: memory only */
    }
    if (beat) this.writeHB(t);
    this.syncInterval();
  }

  private readHB(): number | null {
    try {
      const v = Number(this.storage?.getItem(HB_KEY));
      return Number.isFinite(v) && v > 0 ? v : null;
    } catch {
      return null;
    }
  }

  private writeHB(t: number) {
    try {
      this.storage?.setItem(HB_KEY, String(t));
    } catch {
      /* ignore */
    }
  }

  private makeSnap(): LapSnapshot {
    const r = this.running();
    return {
      running: r ? { ...r, segSec: Math.max(0, Math.floor((this.now() - r.since) / 1000)) } : null,
      sheets: this.mem.sheets,
    };
  }

  private emit() {
    const next = this.makeSnap();
    const s = this.snap;
    const a = next.running;
    const b = s.running;
    const same =
      next.sheets === s.sheets &&
      (a === b || (!!a && !!b && a.sheetId === b.sheetId && a.questionId === b.questionId && a.since === b.since && a.segSec === b.segSec));
    if (same) return;
    this.snap = next;
    this.listeners.forEach((l) => l());
  }

  private syncInterval() {
    const want = !!this.running();
    if (want && !this.interval) this.interval = setInterval(() => this.tick(), 1000);
    if (!want && this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }
}

function clone(p: Persisted): Persisted {
  return { ...p, sheets: { ...p.sheets } };
}

function safeStorage(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Singleton + React binding                                           */
/* ------------------------------------------------------------------ */

export const lapTimer = new LapTimer();

setFocusTimerDelegate({ beforeStart: (task) => lapTimer.beforeFocusStart(task) });

if (typeof window !== 'undefined') {
  lapTimer.restore();
  window.addEventListener('pagehide', () => lapTimer.pageHide());
  // A frozen or throttled tab may not tick for a while: record when it stopped.
  document.addEventListener('freeze', () => lapTimer.pageHide(false));
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) lapTimer.external();
  });
}

export function useLapTimer(): LapSnapshot {
  return useSyncExternalStore(lapTimer.subscribe, () => lapTimer.snapshot(), () => lapTimer.snapshot());
}

/* ------------------------------------------------------------------ */
/* Automatic question detection                                        */
/* ------------------------------------------------------------------ */

const SUBQ_KEY = 'lc:ws:subq';

/** Time subquestions separately (default on: a detected 2(a), 2(b) each get their own lap). */
export function subquestionTiming(): boolean {
  try {
    return localStorage.getItem(SUBQ_KEY) !== '0';
  } catch {
    return true;
  }
}

export type DetectResult =
  | { status: 'done'; count: number; added: number; removed: number; kept: number }
  | { status: 'none-found' }
  | { status: 'unavailable' }
  | { status: 'skipped' }
  | { status: 'no-pdf' };

const inflight = new Map<string, Promise<DetectResult>>();

/**
 * Find the questions in the sheet's linked PDF (read locally; nothing leaves the computer).
 * Automatic runs happen once per PDF and only replace untouched questions; `force` ("Detect
 * again") merges, keeping manual questions and anything with time, laps, status or notes. A PDF
 * whose file has been replaced counts as not read yet.
 */
export function detectSheetQuestions(sheetId: string, opts: { force?: boolean; subquestions?: boolean } = {}): Promise<DetectResult> {
  const sheet = sheetOf(sheetId);
  const rid = sheet?.resourceId;
  if (!sheet || !rid) return Promise.resolve({ status: 'no-pdf' });
  const read = sheet.questionsDetectedFrom?.resourceId === rid && !fileReplaced(sheet, getResource(rid)?.cached?.hash);
  if (!opts.force && (read || !canAutoDetect(sheet.questions))) return Promise.resolve({ status: 'skipped' });
  const key = `${sheetId}:${rid}:${opts.force ? 'f' : 'a'}`;
  const running = inflight.get(key);
  if (running) return running;
  const p = runDetection(sheetId, rid, !!opts.force, opts.subquestions ?? subquestionTiming()).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function runDetection(sheetId: string, rid: string, force: boolean, subq: boolean): Promise<DetectResult> {
  let found: DetectedQuestion[] | null;
  let hash: string | undefined;
  try {
    // Loaded on demand: it pulls in pdf.js.
    const { detectQuestionsForResource } = await import('../integrations/pdf/detect-questions');
    found = await detectQuestionsForResource(rid);
    hash = getResource(rid)?.cached?.hash;
  } catch {
    found = null;
  }
  if (found === null) return { status: 'unavailable' };
  const sheet = sheetOf(sheetId);
  if (!sheet || sheet.resourceId !== rid) return { status: 'skipped' };
  const stamp = { questionsDetectedFrom: { resourceId: rid, ...(hash ? { hash } : {}), at: nowISO(), count: found.length } };
  const replaced = fileReplaced(sheet, hash);
  if (found.length === 0) {
    mapSheet(sheetId, (sh) => ({ ...sh, ...stamp }));
    return { status: 'none-found' };
  }
  const existing = sheet.questions ?? [];
  if (!force && !canAutoDetect(existing)) {
    mapSheet(sheetId, (sh) => ({ ...sh, ...stamp }));
    return { status: 'skipped' };
  }
  if (force) lapTimer.bank(sheetId);
  const merged = mergeDetected(force ? questionsOf(sheetId) : [], found, subq);
  // A replaced file moves questions about: kept ones take their new page, or none if they are gone.
  if (replaced) {
    const pages = new Map(found.map((d) => [d.label, d.page]));
    merged.questions = merged.questions.map((q) => (q.page === undefined || q.page === pages.get(q.label) ? q : { ...q, page: pages.get(q.label) }));
  }
  mapSheet(sheetId, (sh) => {
    const sel = merged.questions.some((q) => q.id === sh.selectedQuestionId) ? sh.selectedQuestionId : merged.questions[0]?.id;
    return withQuestions(sh, merged.questions, { ...stamp, ...keepManualProgress(sh), selectedQuestionId: sel });
  });
  if (!force) lapTimer.abandon(sheetId);
  else lapTimer.reconcile(sheetId);
  return { status: 'done', count: merged.questions.length, added: merged.added, removed: merged.removed, kept: merged.kept };
}

/** The sheet's PDF is a different file from the one its questions were read from, whether the same entry or another. */
export function fileReplaced(sheet: Pick<ProblemSheet, 'resourceId' | 'questionsDetectedFrom'>, hash: string | undefined): boolean {
  const from = sheet.questionsDetectedFrom;
  return !!from?.hash && !!hash && !!sheet.resourceId && from.hash !== hash;
}

/** Switch subquestion timing and rebuild the list from the PDF (touched questions are kept). */
export function setSubquestionTiming(sheetId: string | undefined, on: boolean): Promise<DetectResult> {
  try {
    localStorage.setItem(SUBQ_KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
  return sheetId ? detectSheetQuestions(sheetId, { force: true, subquestions: on }) : Promise.resolve({ status: 'skipped' });
}

/* ------------------------------------------------------------------ */
/* Solutions                                                           */
/* ------------------------------------------------------------------ */

/** Remember the user's solutions choice (a correction is kept over the automatic match). */
export function chooseSolution(sheetId: string, resourceId: string | undefined) {
  mapSheet(sheetId, (sh) => withSolutionChoice(sh, resourceId));
}

/** The question a lap unit belongs to: '2(ii)' and '2a' are part of '2'; '1.2' is its own question. */
export function parentNumber(q: Pick<SheetQuestion, 'label' | 'parentLabel'>): string {
  return q.parentLabel ?? q.label.replace(/\(.*$/, '').replace(/(\d)[a-z]+$/i, '$1');
}

/** The questions found in a saved solutions PDF, or [] when it cannot be read. */
export async function readSolutionQuestions(resourceId: string): Promise<DetectedQuestion[]> {
  try {
    const { detectQuestionsForResource } = await import('../integrations/pdf/detect-questions');
    return (await detectQuestionsForResource(resourceId)) ?? [];
  } catch {
    return [];
  }
}

/**
 * The page of the solutions where `label` starts, or undefined unless that is certain: the solutions
 * must be numbered exactly like the sheet (no missing or extra numbers) and name the question once.
 * Anything else could be a numbered list inside an answer.
 */
export function solutionPage(found: readonly DetectedQuestion[], questions: readonly SheetQuestion[], label: string): number | undefined {
  const top = found.filter((d) => !d.parentLabel);
  const wanted = new Set(questions.map(parentNumber));
  if (top.length !== wanted.size || !top.every((d) => wanted.has(d.label))) return undefined;
  const hits = top.filter((d) => d.label === label);
  return hits.length === 1 ? hits[0].page : undefined;
}

/** The user deliberately opened the solutions. The first time is kept. */
export function markSolutionsRevealed(sheetId: string) {
  mapSheet(sheetId, (sh) => (sh.solutionRevealedAt ? sh : { ...sh, solutionRevealedAt: nowISO() }));
}

/* ------------------------------------------------------------------ */
/* Question editing                                                    */
/* ------------------------------------------------------------------ */

export const questionActions = {
  /** Create questions 1..N by hand. A sheet with a hand-set percentage keeps it (progressOverride). */
  quickSetup(sheetId: string, count: number) {
    mapSheet(sheetId, (sheet) => {
      const qs = makeQuestions(count).map((q) => ({ ...q, origin: 'manual' as const }));
      return withQuestions(sheet, qs, { selectedQuestionId: qs[0].id, ...keepManualProgress(sheet) });
    });
  },
  addQuestion(sheetId: string, label?: string): string | undefined {
    let id: string | undefined;
    mapSheet(sheetId, (sheet) => {
      const qs = sheet.questions ?? [];
      const q = { ...newQuestion(label?.trim() || String(qs.length + 1)), origin: 'manual' as const };
      id = q.id;
      return withQuestions(sheet, [...qs, q], keepManualProgress(sheet));
    });
    return id;
  },
  addSubparts(sheetId: string, parentId: string, style: 'alpha' | 'roman', count: number) {
    lapTimer.bank(sheetId);
    mapSheet(sheetId, (sheet) => {
      const parent = (sheet.questions ?? []).find((q) => q.id === parentId);
      const before = new Set((sheet.questions ?? []).map((q) => q.id));
      const qs = insertSubparts(sheet.questions ?? [], parentId, style, count).map((q) =>
        before.has(q.id) ? q : { ...q, origin: 'manual' as const, parentLabel: parent?.label, page: parent?.page },
      );
      return withQuestions(sheet, qs);
    });
    lapTimer.reconcile(sheetId);
  },
  /**
   * How a solved question was really solved, said afterwards. Nothing (or the same again) goes back to
   * what the press said. 'stuck' means not solved after all, which puts it on Revisit.
   */
  help(sheetId: string, questionId: string, choice: 'hint' | 'solution' | 'stuck' | undefined, pressed: LapOutcome) {
    const status: QuestionStatus = !choice ? OUTCOME_STATUS[pressed] : choice === 'stuck' ? 'stuck' : 'solved-with-help';
    questionActions.update(sheetId, questionId, { status, help: choice === 'hint' || choice === 'solution' ? choice : undefined });
  },
  /**
   * Make two neighbouring questions one (see mergeQuestions). Returns how to take it back, which keeps
   * any time and presses made on the joined question since.
   */
  merge(sheetId: string, id: string, otherId: string): { label: string; gone: string; undo: () => void } | null {
    lapTimer.bank(sheetId);
    const before = sheetOf(sheetId)?.questions ?? [];
    const after = mergeQuestions(before, id, otherId);
    if (after === before) return null;
    const kept = after.find((q) => q.id === id || q.id === otherId)!;
    const goneId = kept.id === id ? otherId : id;
    const [a, b] = [before.find((q) => q.id === kept.id)!, before.find((q) => q.id === goneId)!];
    const wasOnGone = lapTimer.run(sheetId)?.questionId === goneId;
    mapSheet(sheetId, (sh) => withQuestions(sh, after, { selectedQuestionId: sh.selectedQuestionId === goneId ? kept.id : sh.selectedQuestionId }));
    lapTimer.absorb(sheetId, goneId, kept.id);
    const undo = () => {
      lapTimer.bank(sheetId);
      const now = sheetOf(sheetId)?.questions?.find((q) => q.id === kept.id);
      if (!now || sheetOf(sheetId)!.questions!.some((q) => q.id === goneId)) return;
      const since = Math.max(0, (now.activeSec || 0) - kept.activeSec);
      const laps = (now.laps ?? []).slice(kept.laps?.length ?? 0);
      const first: SheetQuestion = {
        ...a,
        activeSec: a.activeSec + since,
        ...(laps.length ? { laps: [...(a.laps ?? []), ...laps] } : {}),
        ...(now.status !== kept.status ? { status: now.status, help: now.help } : {}),
        ...(now.note !== kept.note ? { note: now.note } : {}),
      };
      mapSheet(sheetId, (sh) => {
        const qs = (sh.questions ?? []).flatMap((q) => (q.id === kept.id ? [first, b] : [q]));
        return withQuestions(sh, qs);
      });
      if (wasOnGone && lapTimer.run(sheetId)?.questionId === kept.id) lapTimer.absorb(sheetId, kept.id, goneId);
    };
    return { label: kept.label, gone: b.label, undo };
  },
  rename(sheetId: string, questionId: string, label: string) {
    const l = label.trim();
    if (!l) return;
    questionActions.update(sheetId, questionId, { label: l, origin: 'manual' });
  },
  move(sheetId: string, questionId: string, delta: number) {
    mapSheet(sheetId, (sheet) => withQuestions(sheet, moveQuestion(sheet.questions ?? [], questionId, delta)));
  },
  /** Remove a question. Returns what is needed to put it back with restore(). */
  remove(sheetId: string, questionId: string): { question: SheetQuestion; index: number } | null {
    if (lapTimer.isRunningOn(sheetId, questionId)) lapTimer.bank(sheetId);
    const sheet = sheetOf(sheetId);
    const index = (sheet?.questions ?? []).findIndex((q) => q.id === questionId);
    if (!sheet || index < 0) return null;
    const question = sheet.questions![index];
    mapSheet(sheetId, (sh) => {
      const rest = (sh.questions ?? []).filter((q) => q.id !== questionId);
      const sel = sh.selectedQuestionId === questionId ? rest[Math.min(index, rest.length - 1)]?.id : sh.selectedQuestionId;
      return withQuestions(sh, rest, { selectedQuestionId: sel });
    });
    lapTimer.reconcile(sheetId);
    return { question, index };
  },
  restore(sheetId: string, removed: { question: SheetQuestion; index: number }) {
    mapSheet(sheetId, (sheet) => {
      const qs = [...(sheet.questions ?? [])];
      if (qs.some((q) => q.id === removed.question.id)) return sheet;
      qs.splice(Math.min(removed.index, qs.length), 0, removed.question);
      return withQuestions(sheet, qs);
    });
  },
  update(sheetId: string, questionId: string, patch: Patch) {
    mapSheet(sheetId, (sheet) =>
      withQuestions(
        sheet,
        (sheet.questions ?? []).map((q) => (q.id === questionId ? { ...q, ...patch, updatedAt: nowISO() } : q)),
      ),
    );
  },
  /** Set a status by hand (e.g. solved with help). The lap timer is not moved. */
  setStatus(sheetId: string, questionId: string, status: SheetQuestion['status']) {
    questionActions.update(sheetId, questionId, status === 'solved-with-help' ? { status } : { status, help: undefined });
  },
  /**
   * Correct a question's total time (e.g. a forgotten pause). The running segment is banked first.
   * The sheet's actualMin moves by the same whole-minute difference; an increase is logged as a
   * manual session so the daily totals agree.
   */
  fixTime(sheetId: string, questionId: string, newSec: number) {
    if (lapTimer.isRunningOn(sheetId, questionId)) lapTimer.bank(sheetId);
    const target = Math.max(0, Math.floor(Number.isFinite(newSec) ? newSec : 0));
    mutate((s) => {
      const sheet = s.sheets.find((x) => x.id === sheetId);
      const q = sheet?.questions?.find((x) => x.id === questionId);
      if (!sheet || !q) return s;
      const before = q.activeSec || 0;
      const delta = Math.floor(target / 60) - Math.floor(before / 60);
      const stamp = nowISO();
      const sessions: StudySession[] =
        delta > 0
          ? [
              ...s.sessions,
              {
                id: sid(),
                date: todayFn(),
                kind: 'sheet',
                refId: sheet.id,
                moduleId: sheet.moduleId,
                minutes: delta,
                startedAt: stamp,
                endedAt: stamp,
                questionId,
                source: 'manual',
              },
            ]
          : s.sessions;
      return {
        ...s,
        sessions,
        sheets: s.sheets.map((x) =>
          x.id !== sheetId
            ? x
            : {
                ...x,
                actualMin: Math.max(0, (x.actualMin ?? 0) + delta),
                questions: x.questions!.map((y) => (y.id === questionId ? { ...y, activeSec: target, updatedAt: stamp } : y)),
              },
        ),
      };
    });
  },
  /** Switch to manual progress. */
  setManualProgress(sheetId: string, progress: number) {
    const p = Math.min(1, Math.max(0, progress));
    mapSheet(sheetId, (sheet) => ({
      ...sheet,
      progressOverride: true,
      progress: p,
      done: p >= 1,
      doneAt: p >= 1 ? (sheet.doneAt ?? nowISO()) : undefined,
    }));
  },
  /** Go back to question-driven progress (recomputed now). */
  useQuestionProgress(sheetId: string) {
    mapSheet(sheetId, (sheet) => withQuestions({ ...sheet, progressOverride: false }, sheet.questions ?? []));
  },
};

/* --- resume state: skipped on untouched sample data so just looking never counts as an edit --- */

export function saveLastPage(sheetId: string, page: number) {
  const sheet = sheetOf(sheetId);
  if (!sheet || sheet.lastPage === page || getState().isSample) return;
  mapSheet(sheetId, (sh) => ({ ...sh, lastPage: page }));
}

/** Set (or clear) the library resource shown for a sheet. Manual links are never overwritten by the matcher. */
export function linkSheetResource(sheetId: string, resourceId: string | undefined) {
  mapSheet(sheetId, (sh) => ({ ...sh, resourceId, resourceLink: resourceId ? 'manual' : undefined }));
}
