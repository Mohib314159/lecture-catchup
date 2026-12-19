/**
 * Question-level tracking for the sheet workspace: the question timer engine and the store actions
 * that edit a sheet's questions. OWNER: sheet workspace agent.
 *
 * TIMER MODEL
 * - One active question timer at a time. Only the current continuous "segment" is pending; it is
 *   committed (added to question.activeSec, logged as a StudySession) on pause, switch, auto-pause.
 * - While running, {sheetId, questionId, segStart, heartbeat, owner} is kept in localStorage so a
 *   reload resumes it. Nothing is committed until the segment ends, so a reload cannot double count.
 * - Auto-pause: no input for 5 min, or tab hidden for more than 2 min. Time is counted up to the
 *   last input / the moment the tab was hidden; the excluded period is offered back ("keep").
 * - Sleep: a big jump between ticks (visible tab) is never counted. After a reload, a stale
 *   heartbeat is treated the same way.
 * - Sessions: whole minutes are logged per question as (floor(after/60) - floor(before/60)), so tiny
 *   segments never create sub-minute sessions; sessions for the same question that are close
 *   together are merged into one.
 */
import { today as todayFn, toISODate } from '@core';
import type { ProblemSheet, SheetQuestion, StudySession } from '@core';
import { insertSubparts, makeQuestions, moveQuestion, newQuestion, questionProgressPatch } from '@core/questions';
import { useSyncExternalStore } from 'react';
import { getState, mutate } from './store';

/* ------------------------------------------------------------------ */
/* Timer engine                                                        */
/* ------------------------------------------------------------------ */

export const IDLE_LIMIT_MS = 5 * 60_000;
export const HIDDEN_LIMIT_MS = 2 * 60_000;
/** A gap this large between two 1 s ticks (tab visible) means the computer slept. */
export const SLEEP_GAP_MS = 30_000;
const STORAGE_KEY = 'lc:qtimer';

export interface Segment {
  sheetId: string;
  questionId: string;
  startedAt: number;
  endedAt: number;
  sec: number;
}

export type NoticeKind = 'idle' | 'hidden' | 'sleep' | 'gap';

export interface TimerNotice {
  kind: NoticeKind;
  sheetId: string;
  questionId: string;
  /** Seconds that were left out of the timer. */
  sec: number;
  /** Epoch ms where the excluded period starts. */
  since: number;
  /** Idle/hidden time can be added back; sleep gaps cannot. */
  keepable: boolean;
}

export interface TimerSnapshot {
  running: boolean;
  sheetId: string | null;
  questionId: string | null;
  /** Seconds in the current, uncommitted segment. */
  pendingSec: number;
  notice: TimerNotice | null;
}

interface Running {
  sheetId: string;
  questionId: string;
  segStart: number;
  lastTick: number;
  lastInput: number;
  hiddenSince: number | null;
}

interface Persisted {
  sheetId: string;
  questionId: string;
  segStart: number;
  heartbeat: number;
  owner: string;
}

export interface EngineOptions {
  now?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  onCommit: (seg: Segment) => void;
}

export class QuestionTimer {
  private r: Running | null = null;
  private notice: TimerNotice | null = null;
  private listeners = new Set<() => void>();
  private snap: TimerSnapshot;
  private readonly now: () => number;
  private readonly storage: EngineOptions['storage'];
  private readonly onCommit: (seg: Segment) => void;
  private readonly owner = Math.random().toString(36).slice(2);

  constructor(opts: EngineOptions) {
    this.now = opts.now ?? Date.now;
    this.storage = opts.storage === undefined ? safeStorage() : opts.storage;
    this.onCommit = opts.onCommit;
    this.snap = this.makeSnap();
  }

  snapshot(): TimerSnapshot {
    return this.snap;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  isRunningOn(sheetId: string, questionId: string): boolean {
    return !!this.r && this.r.sheetId === sheetId && this.r.questionId === questionId;
  }

  /**
   * Start timing a question; any other running question is paused first. `carrySec` backdates the
   * start (used to carry over time from the global focus timer).
   */
  start(sheetId: string, questionId: string, carrySec = 0) {
    if (this.isRunningOn(sheetId, questionId)) return;
    if (this.r) this.pause();
    const now = this.now();
    this.notice = null;
    this.r = {
      sheetId,
      questionId,
      segStart: now - Math.max(0, Math.floor(carrySec)) * 1000,
      lastTick: now,
      lastInput: now,
      hiddenSince: null,
    };
    this.persist();
    this.emit();
  }

  /** End the current segment now and commit it. Returns the seconds committed. */
  pause(): number {
    if (!this.r) return 0;
    return this.endSegment(this.now());
  }

  /** Call every second while running. Applies the sleep, hidden and idle rules. */
  tick() {
    const r = this.r;
    if (!r) return;
    if (!this.ownsStorage()) {
      // Another window took the timer over: drop ours without committing (it owns the segment now).
      this.r = null;
      this.emit();
      return;
    }
    const now = this.now();
    if (r.hiddenSince !== null) {
      if (now - r.hiddenSince > HIDDEN_LIMIT_MS) {
        this.autoPause(r.hiddenSince, now, 'hidden');
        return;
      }
      r.lastTick = now;
    } else if (now - r.lastTick > SLEEP_GAP_MS) {
      this.autoPause(r.lastTick, now, 'sleep');
      return;
    } else if (now - r.lastInput > IDLE_LIMIT_MS) {
      this.autoPause(r.lastInput, now, 'idle');
      return;
    } else {
      r.lastTick = now;
    }
    this.persist();
    this.emit();
  }

  /** Any user input (pointer, key, scroll). */
  activity() {
    if (this.r) this.r.lastInput = this.now();
  }

  /** Tab visibility. Hidden for more than HIDDEN_LIMIT_MS pauses the timer. */
  setHidden(hidden: boolean) {
    const r = this.r;
    if (!r) return;
    if (hidden) {
      if (r.hiddenSince === null) r.hiddenSince = this.now();
      return;
    }
    this.tick(); // may auto-pause using hiddenSince
    if (this.r) {
      this.r.hiddenSince = null;
      this.r.lastTick = this.now();
    }
  }

  /**
   * Resume a timer persisted by an earlier page load. A fresh heartbeat means a plain reload: the
   * original start is kept, so nothing is lost or counted twice. A stale one means the page was
   * closed or the computer slept: time is counted only up to the last heartbeat.
   */
  restore() {
    if (this.r) return;
    const p = this.load();
    if (!p) return;
    const now = this.now();
    if (now - p.heartbeat > SLEEP_GAP_MS) {
      const seg = this.makeSegment(p.sheetId, p.questionId, p.segStart, p.heartbeat);
      this.clearStorage(true);
      if (seg.sec > 0) this.onCommit(seg);
      this.notice = {
        kind: 'gap',
        sheetId: p.sheetId,
        questionId: p.questionId,
        sec: Math.floor((now - p.heartbeat) / 1000),
        since: p.heartbeat,
        keepable: false,
      };
      this.emit();
      return;
    }
    this.r = { sheetId: p.sheetId, questionId: p.questionId, segStart: p.segStart, lastTick: now, lastInput: now, hiddenSince: null };
    this.persist();
    this.emit();
  }

  /** Add the excluded idle/hidden time back to the question. */
  keepNotice() {
    const n = this.notice;
    if (!n || !n.keepable) return this.dismissNotice();
    this.notice = null;
    this.onCommit(this.makeSegment(n.sheetId, n.questionId, n.since, n.since + n.sec * 1000));
    this.emit();
  }

  /** Leave the excluded time out. */
  dismissNotice() {
    if (!this.notice) return;
    this.notice = null;
    this.emit();
  }

  /** Stop without committing anything (the question or sheet was removed). */
  abandon() {
    this.r = null;
    this.clearStorage();
    this.emit();
  }

  private autoPause(endAt: number, now: number, kind: NoticeKind) {
    const r = this.r!;
    const { sheetId, questionId } = r;
    this.endSegment(endAt);
    this.notice = {
      kind,
      sheetId,
      questionId,
      sec: Math.max(0, Math.floor((now - endAt) / 1000)),
      since: endAt,
      keepable: kind === 'idle' || kind === 'hidden',
    };
    this.emit();
  }

  private endSegment(endAt: number): number {
    const r = this.r!;
    const seg = this.makeSegment(r.sheetId, r.questionId, r.segStart, endAt);
    this.r = null;
    this.clearStorage();
    if (seg.sec > 0) this.onCommit(seg);
    this.emit();
    return seg.sec;
  }

  private makeSegment(sheetId: string, questionId: string, startedAt: number, endedAt: number): Segment {
    const end = Math.max(startedAt, endedAt);
    return { sheetId, questionId, startedAt, endedAt: end, sec: Math.floor((end - startedAt) / 1000) };
  }

  private makeSnap(): TimerSnapshot {
    const r = this.r;
    return {
      running: !!r,
      sheetId: r?.sheetId ?? null,
      questionId: r?.questionId ?? null,
      pendingSec: r ? Math.max(0, Math.floor((this.now() - r.segStart) / 1000)) : 0,
      notice: this.notice,
    };
  }

  private emit() {
    const next = this.makeSnap();
    const s = this.snap;
    if (
      next.running === s.running &&
      next.sheetId === s.sheetId &&
      next.questionId === s.questionId &&
      next.pendingSec === s.pendingSec &&
      next.notice === s.notice
    )
      return;
    this.snap = next;
    this.listeners.forEach((l) => l());
  }

  private persist() {
    const r = this.r;
    if (!r || !this.storage) return;
    const p: Persisted = { sheetId: r.sheetId, questionId: r.questionId, segStart: r.segStart, heartbeat: r.lastTick, owner: this.owner };
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(p));
    } catch {
      /* private mode: in-memory only */
    }
  }

  private load(): Persisted | null {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw) as Persisted;
      return p && typeof p.segStart === 'number' && typeof p.heartbeat === 'number' && p.sheetId && p.questionId ? p : null;
    } catch {
      return null;
    }
  }

  /** False only when another window has written its own copy over ours. */
  private ownsStorage(): boolean {
    const p = this.load();
    return !p || p.owner === this.owner;
  }

  /** Remove our persisted copy (or any copy with `force`, used when restoring a stale one). */
  private clearStorage(force = false) {
    try {
      const p = this.load();
      if (force || !p || p.owner === this.owner) this.storage?.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
}

function safeStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Applying a segment to the store                                     */
/* ------------------------------------------------------------------ */

/** Sessions of the same question this close together are merged into one. */
export const MERGE_GAP_MS = 10 * 60_000;

const sid = () => `ss-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Add a finished segment to a question: question.activeSec, whole minutes into sheet.actualMin and
 * a merged StudySession (kind 'sheet', source 'workspace'). Sub-minute remainders stay in
 * activeSec until they add up to a whole minute, so there are no sub-minute sessions.
 */
export function commitSegment(seg: Segment) {
  if (seg.sec <= 0) return;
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
      if (prev && Number.isFinite(prevEnd) && seg.startedAt - prevEnd <= MERGE_GAP_MS && seg.startedAt >= prevEnd - 1000) {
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
/* Singleton timer + React binding                                     */
/* ------------------------------------------------------------------ */

export const questionTimer = new QuestionTimer({ onCommit: commitSegment });

let interval: ReturnType<typeof setInterval> | null = null;

function syncInterval() {
  const want = questionTimer.snapshot().running;
  if (want && !interval) interval = setInterval(() => questionTimer.tick(), 1000);
  if (!want && interval) {
    clearInterval(interval);
    interval = null;
  }
}

questionTimer.subscribe(syncInterval);

export function useQuestionTimer(): TimerSnapshot {
  return useSyncExternalStore(questionTimer.subscribe, () => questionTimer.snapshot(), () => questionTimer.snapshot());
}

/* ------------------------------------------------------------------ */
/* Question editing                                                    */
/* ------------------------------------------------------------------ */

type Patch = Partial<Omit<SheetQuestion, 'id'>>;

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

const nowISO = () => new Date().toISOString();

export const questionActions = {
  /**
   * Create questions 1..N. A sheet that already has a hand-set progress (or is done) keeps it:
   * progressOverride is set so nothing is migrated destructively.
   */
  quickSetup(sheetId: string, count: number) {
    mapSheet(sheetId, (sheet) => {
      const qs = makeQuestions(count);
      const keepManual = !sheet.progressOverride && (sheet.progress > 0.001 || sheet.done);
      return withQuestions(sheet, qs, { selectedQuestionId: qs[0].id, ...(keepManual ? { progressOverride: true } : {}) });
    });
  },
  addQuestion(sheetId: string, label?: string): string | undefined {
    let id: string | undefined;
    mapSheet(sheetId, (sheet) => {
      const qs = sheet.questions ?? [];
      const q = newQuestion(label?.trim() || String(qs.length + 1));
      id = q.id;
      return withQuestions(sheet, [...qs, q], { selectedQuestionId: q.id });
    });
    return id;
  },
  addSubparts(sheetId: string, parentId: string, style: 'alpha' | 'roman', count: number) {
    mapSheet(sheetId, (sheet) => {
      const qs = insertSubparts(sheet.questions ?? [], parentId, style, count);
      const selected = qs.some((q) => q.id === sheet.selectedQuestionId) ? sheet.selectedQuestionId : qs[0]?.id;
      return withQuestions(sheet, qs, { selectedQuestionId: selected });
    });
  },
  rename(sheetId: string, questionId: string, label: string) {
    const l = label.trim();
    if (!l) return;
    questionActions.update(sheetId, questionId, { label: l });
  },
  move(sheetId: string, questionId: string, delta: number) {
    mapSheet(sheetId, (sheet) => withQuestions(sheet, moveQuestion(sheet.questions ?? [], questionId, delta)));
  },
  /** Remove a question. Returns what is needed to put it back with restore(). */
  remove(sheetId: string, questionId: string): { question: SheetQuestion; index: number } | null {
    if (questionTimer.isRunningOn(sheetId, questionId)) questionTimer.pause();
    const sheet = getState().sheets.find((x) => x.id === sheetId);
    const index = (sheet?.questions ?? []).findIndex((q) => q.id === questionId);
    if (!sheet || index < 0) return null;
    const question = sheet.questions![index];
    mapSheet(sheetId, (sh) => {
      const rest = (sh.questions ?? []).filter((q) => q.id !== questionId);
      const sel = sh.selectedQuestionId === questionId ? rest[Math.min(index, rest.length - 1)]?.id : sh.selectedQuestionId;
      return withQuestions(sh, rest, { selectedQuestionId: sel });
    });
    return { question, index };
  },
  restore(sheetId: string, removed: { question: SheetQuestion; index: number }) {
    mapSheet(sheetId, (sheet) => {
      const qs = [...(sheet.questions ?? [])];
      if (qs.some((q) => q.id === removed.question.id)) return sheet;
      qs.splice(Math.min(removed.index, qs.length), 0, removed.question);
      return withQuestions(sheet, qs, { selectedQuestionId: removed.question.id });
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
  /** Set a status. Resolving or blocking a question (anything but attempting/not-started) ends its timer. */
  setStatus(sheetId: string, questionId: string, status: SheetQuestion['status']) {
    if (status !== 'attempting' && status !== 'not-started' && questionTimer.isRunningOn(sheetId, questionId)) questionTimer.pause();
    questionActions.update(sheetId, questionId, { status });
  },
  /**
   * Correct a question's active time (e.g. a forgotten timer). Pauses that question first. The
   * sheet's actualMin moves by the same whole-minute difference; an increase is logged as a manual
   * session so the daily totals agree.
   */
  fixTime(sheetId: string, questionId: string, newSec: number) {
    if (questionTimer.isRunningOn(sheetId, questionId)) questionTimer.pause();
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

export function saveSelectedQuestion(sheetId: string, questionId: string | undefined) {
  const sheet = getState().sheets.find((x) => x.id === sheetId);
  if (!sheet || sheet.selectedQuestionId === questionId || getState().isSample) return;
  mapSheet(sheetId, (sh) => ({ ...sh, selectedQuestionId: questionId }));
}

export function saveLastPage(sheetId: string, page: number) {
  const sheet = getState().sheets.find((x) => x.id === sheetId);
  if (!sheet || sheet.lastPage === page || getState().isSample) return;
  mapSheet(sheetId, (sh) => ({ ...sh, lastPage: page }));
}

/** Set (or clear) the library resource shown for a sheet. Manual links are never overwritten by the matcher. */
export function linkSheetResource(sheetId: string, resourceId: string | undefined) {
  mapSheet(sheetId, (sh) => ({ ...sh, resourceId, resourceLink: resourceId ? 'manual' : undefined }));
}
