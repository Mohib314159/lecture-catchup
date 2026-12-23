/**
 * Where you left off on this device: the sheet (page, question), library PDF (page) or lecture
 * (position) you were last on, so Today can offer "Pick up where you left off" once per launch.
 *
 * - Sheets and library PDFs are noted here as you work ('lc:resume', localStorage). Writes are
 *   debounced and flushed when the page hides. Lectures are not stored: the newest Echo360 watch
 *   record already says which lecture and where (Lecture.positionSec), and opening it resumes there.
 * - This module only describes where you were. It never starts, stops or logs a timer. The lap
 *   engine (questions.ts) restores the question and its time, and its close/sleep rules decide what
 *   counts. The PDF page is restored from ProblemSheet.lastPage and the library's remembered page;
 *   the record mirrors them so the card can say where you were.
 * - "Once per launch": the card works from the record as it was when the app started. It is gone for
 *   the rest of the launch once you resume, dismiss, leave Today after seeing it, or start working
 *   on something (a new note here, or a lecture watched since the launch).
 */
import { useSyncExternalStore } from 'react';
import type { EchoWatchRecord, Lecture, ProblemSheet } from '@core';
import { formatClock } from '../lib/format';

export type StoredPlace =
  | { kind: 'sheet'; sheetId: string; page?: number; questionId?: string; finished?: boolean; at: number }
  | { kind: 'library'; resourceId: string; page: number; pageCount?: number; at: number };

export type LecturePlace = { kind: 'lecture'; lectureId: string; positionSec: number; durationSec?: number; at: number };
export type Place = StoredPlace | LecturePlace;

/** What Resume opens. Sheets open plainly (no ?q=): the lap engine and lastPage restore the rest. */
export type ResumeTarget =
  | { kind: 'sheet'; sheetId: string }
  | { kind: 'library'; resourceId: string; page: number }
  | { kind: 'lecture'; lectureId: string };

export interface ResumeCardModel {
  /** Identifies this exact place, for "dismissed". */
  key: string;
  kind: Place['kind'];
  /** e.g. "Sheet 3 · Q4 · page 2", "Lecture 12 at 23:10". */
  title: string;
  moduleId?: string;
  at: number;
  target: ResumeTarget;
}

interface Persisted {
  v: 1;
  place?: StoredPlace;
  /** Key of a place the user dismissed; it is not offered again (a newer place is). */
  dismissed?: string;
}

const KEY = 'lc:resume';
const WRITE_MS = 500;
/** Older than this is not worth offering. */
export const RESUME_MAX_AGE_MS = 3 * 86_400_000;
/** A lecture position under this is "just opened", and within this of the end is finished. */
const LECTURE_EDGE_SEC = 30;
const LECTURE_END_SEC = 60;

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

function load(): Persisted {
  try {
    const raw = localStorage.getItem(KEY);
    const p = raw ? (JSON.parse(raw) as Persisted) : null;
    if (p && p.v === 1) return { v: 1, place: validPlace(p.place), dismissed: typeof p.dismissed === 'string' ? p.dismissed : undefined };
  } catch {
    /* unreadable: start clean */
  }
  return { v: 1 };
}

function validPlace(p: unknown): StoredPlace | undefined {
  if (!p || typeof p !== 'object') return undefined;
  const x = p as StoredPlace;
  if (typeof x.at !== 'number' || !Number.isFinite(x.at)) return undefined;
  if (x.kind === 'sheet' && typeof x.sheetId === 'string') return x;
  if (x.kind === 'library' && typeof x.resourceId === 'string' && typeof x.page === 'number') return x;
  return undefined;
}

let mem: Persisted = load();
let launch = { at: Date.now(), place: mem.place, closed: false };
let pending: ReturnType<typeof setTimeout> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version++;
  listeners.forEach((l) => l());
}

export function flushResume() {
  if (pending) clearTimeout(pending);
  pending = null;
  try {
    localStorage.setItem(KEY, JSON.stringify(mem));
  } catch {
    /* private mode: keep in memory */
  }
}

function scheduleWrite() {
  if (pending) clearTimeout(pending);
  pending = setTimeout(flushResume, WRITE_MS);
}

function setPlace(place: StoredPlace) {
  mem = { ...mem, place };
  // Working on something this launch means the launch's offer is no longer needed.
  if (!launch.closed) {
    launch = { ...launch, closed: true };
    emit();
  }
  scheduleWrite();
}

/* ------------------------------------------------------------------ */
/* Noting where you are                                                */
/* ------------------------------------------------------------------ */

/** The sheet workspace: which sheet, and its page / current question / whether the pass is over. */
export function noteSheet(sheetId: string, patch: { page?: number; questionId?: string; finished?: boolean } = {}) {
  const prev = mem.place?.kind === 'sheet' && mem.place.sheetId === sheetId ? mem.place : undefined;
  const page = patch.page !== undefined && patch.page >= 1 ? Math.floor(patch.page) : prev?.page;
  const questionId = 'questionId' in patch ? patch.questionId : prev?.questionId;
  const finished = 'finished' in patch ? patch.finished : prev?.finished;
  setPlace({ kind: 'sheet', sheetId, ...(page ? { page } : {}), ...(questionId ? { questionId } : {}), ...(finished ? { finished: true } : {}), at: Date.now() });
}

/** Leaving the sheet workspace: the place keeps its page and question, stamped with when you left. */
export function leaveSheet(sheetId: string) {
  if (mem.place?.kind === 'sheet' && mem.place.sheetId === sheetId) {
    mem = { ...mem, place: { ...mem.place, at: Date.now() } };
    scheduleWrite();
  }
}

/**
 * A library PDF reached a page. Page 1 of a different PDF is not a place (opening it again does the
 * same), so a quick look does not replace the sheet you were working on.
 */
export function noteLibrary(resourceId: string, page: number, pageCount?: number) {
  const same = mem.place?.kind === 'library' && mem.place.resourceId === resourceId;
  if (!(page > 1) && !same) return;
  setPlace({ kind: 'library', resourceId, page: Math.max(1, Math.floor(page)), ...(pageCount ? { pageCount } : {}), at: Date.now() });
}

/** The record as it stands now (this launch included). */
export function currentPlace(): StoredPlace | undefined {
  return mem.place;
}

/* ------------------------------------------------------------------ */
/* The launch's offer                                                  */
/* ------------------------------------------------------------------ */

export interface ResumeLaunch {
  /** Epoch ms the app started. */
  at: number;
  /** The record as it was at launch. */
  place?: StoredPlace;
  dismissed?: string;
  /** The offer is over for this launch. */
  closed: boolean;
}

let launchSnap: ResumeLaunch | null = null;
let launchSnapVersion = -1;
export function resumeLaunch(): ResumeLaunch {
  if (!launchSnap || launchSnapVersion !== version) {
    launchSnap = { at: launch.at, place: launch.place, dismissed: mem.dismissed, closed: launch.closed };
    launchSnapVersion = version;
  }
  return launchSnap;
}

/** Resume pressed (or the offer otherwise used up): nothing more this launch. */
export function closeResumeOffer() {
  if (launch.closed) return;
  launch = { ...launch, closed: true };
  emit();
}

/** "Not now": this place is not offered again; a newer one will be. */
export function dismissResume(key: string) {
  mem = { ...mem, dismissed: key };
  launch = { ...launch, closed: true };
  scheduleWrite();
  emit();
}

let shownCount = 0;
/**
 * The card is on screen. Call the returned function when it leaves: leaving Today after seeing it
 * ends the offer (a tick later, so a StrictMode remount does not count as leaving).
 */
export function resumeCardShown(): () => void {
  shownCount++;
  return () => {
    shownCount--;
    setTimeout(() => {
      if (shownCount === 0) closeResumeOffer();
    }, 0);
  };
}

export function useResumeLaunch(): ResumeLaunch {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    resumeLaunch,
    resumeLaunch,
  );
}

/* ------------------------------------------------------------------ */
/* Deciding what to offer (pure)                                       */
/* ------------------------------------------------------------------ */

export function placeKey(p: Place): string {
  const id = p.kind === 'sheet' ? p.sheetId : p.kind === 'library' ? p.resourceId : p.lectureId;
  return `${p.kind}:${id}:${p.at}`;
}

/** The lecture you were last watching, from the extension's watch records (newest first). */
export function lecturePlace(lectures: readonly Lecture[], watch: Readonly<Record<string, EchoWatchRecord>> | undefined): LecturePlace | undefined {
  if (!watch) return undefined;
  let best: LecturePlace | undefined;
  const byLesson = new Map(lectures.filter((l) => l.echoLessonId).map((l) => [l.echoLessonId!, l]));
  for (const rec of Object.values(watch)) {
    const at = rec ? Date.parse(rec.updatedAt) : NaN;
    const lec = rec && byLesson.get(rec.lessonId);
    if (!lec || !Number.isFinite(at) || (best && best.at >= at)) continue;
    const pos = lec.positionSec ?? rec.positionSec;
    if (typeof pos !== 'number' || !Number.isFinite(pos)) continue;
    const dur = rec.durationSec && rec.durationSec > 0 ? rec.durationSec : lec.durationVerified ? lec.durationMin * 60 : undefined;
    best = { kind: 'lecture', lectureId: lec.id, positionSec: Math.max(0, Math.floor(pos)), ...(dur ? { durationSec: dur } : {}), at };
  }
  return best;
}

export interface ResumeInput {
  launch: Pick<ResumeLaunch, 'at' | 'place' | 'dismissed' | 'closed'>;
  lecture?: LecturePlace;
  sheets: readonly ProblemSheet[];
  lectures: readonly Lecture[];
  resources: readonly { id: string; title: string; moduleId?: string }[];
  now: number;
}

/**
 * The card to show, or null. The last place (newest of the launch record and the last lecture)
 * must be under RESUME_MAX_AGE_MS old, still exist, not be finished and not be dismissed.
 */
export function resolveResume(input: ResumeInput): ResumeCardModel | null {
  const { launch: l, now } = input;
  if (l.closed) return null;
  // A lecture watched since the app started: you have already moved on.
  if (input.lecture && input.lecture.at > l.at) return null;
  const places: Place[] = [l.place, input.lecture].filter((p): p is Place => !!p);
  if (!places.length) return null;
  const last = places.reduce((a, b) => (b.at > a.at ? b : a));
  if (now - last.at > RESUME_MAX_AGE_MS) return null;
  const key = placeKey(last);
  if (key === l.dismissed) return null;

  if (last.kind === 'sheet') {
    const sheet = input.sheets.find((s) => s.id === last.sheetId);
    if (!sheet || sheet.done || last.finished) return null;
    const q = last.questionId ? sheet.questions?.find((x) => x.id === last.questionId) : undefined;
    const parts = [sheet.title, q && `Q${q.label}`, last.page && `page ${last.page}`].filter(Boolean);
    return { key, kind: 'sheet', title: parts.join(' · '), moduleId: sheet.moduleId, at: last.at, target: { kind: 'sheet', sheetId: sheet.id } };
  }
  if (last.kind === 'library') {
    const r = input.resources.find((x) => x.id === last.resourceId);
    if (!r || last.page <= 1 || (last.pageCount && last.page >= last.pageCount)) return null;
    return { key, kind: 'library', title: `${r.title} · page ${last.page}`, moduleId: r.moduleId, at: last.at, target: { kind: 'library', resourceId: r.id, page: last.page } };
  }
  const lec = input.lectures.find((x) => x.id === last.lectureId);
  if (!lec || lec.done || !lec.url) return null;
  if (last.positionSec < LECTURE_EDGE_SEC) return null;
  if (last.durationSec && last.positionSec >= last.durationSec - LECTURE_END_SEC) return null;
  return { key, kind: 'lecture', title: `${lec.title} at ${formatClock(last.positionSec)}`, moduleId: lec.moduleId, at: last.at, target: { kind: 'lecture', lectureId: lec.id } };
}

/** The hash Resume navigates to (null for a lecture, which opens in the study window). */
export function targetHash(t: ResumeTarget): string | null {
  if (t.kind === 'sheet') return `#/sheet/${encodeURIComponent(t.sheetId)}`;
  if (t.kind === 'library') return `#/library/${encodeURIComponent(t.resourceId)}${t.page > 1 ? `?page=${t.page}` : ''}`;
  return null;
}

/** "just now", "25 min ago", "3 h ago", "yesterday", "2 days ago". */
export function agoLabel(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

if (typeof window !== 'undefined') {
  // Only a waiting note: writing without one would put this window's old copy over another window's newer place.
  window.addEventListener('pagehide', () => {
    if (pending) flushResume();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && pending) flushResume();
  });
}

/** Test helper: a new app launch (flushes, then reads the record back as a fresh start would). */
export function _relaunch() {
  if (pending) flushResume();
  mem = load();
  launch = { at: Date.now(), place: mem.place, closed: false };
  shownCount = 0;
  emit();
}
