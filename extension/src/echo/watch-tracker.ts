/**
 * Pure viewing-tracker logic for Echo360 recordings. No chrome or DOM APIs:
 * lesson-content.ts feeds it samples and persists what it produces.
 *
 * Five things are measured, separately:
 *  - coverage: which seconds of the recording were actually played (a union of
 *    intervals, so rewatching never counts twice and seeking never counts);
 *  - position: where playback currently is (the resume point, NOT the furthest
 *    point), reported only once this page has played or moved the video;
 *  - active time: wall-clock seconds spent with the lesson (playing, or paused
 *    under 5 minutes while the tab is visible), bucketed by local date;
 *  - saved time: seconds not spent because a part was played faster than normal
 *    speed, bucketed by local date. Only the first viewing of each second counts,
 *    so rewatching adds nothing, and seeking or skipping is never a saving;
 *  - completion EVENTS: each completion change (coverage threshold crossed,
 *    final-window auto-tick, overlay Mark complete / Undo) is a WatchEvent with
 *    a unique id, emitted once. `completed` is the sticky "coverage threshold
 *    was reached and its event emitted" marker; it never re-emits anything.
 *
 * ---------------------------------------------------------------------------
 * MERGE SCHEME (why a reload, a retry or a second tab never double counts)
 * ---------------------------------------------------------------------------
 * Coverage and max position are naturally idempotent (interval union, max).
 * Active time is not: two tabs on the same lesson both add time, while the same
 * tab flushing twice must not. So active time is stored per page session:
 *
 *   record.sessions[key] = { byDate: { 'YYYY-MM-DD': seconds }, at: lastUpdateMs }
 *   record.activeByDate  = record.archivedByDate + sum over sessions
 *
 * Each tracker writes its own CUMULATIVE totals under its own key (a random
 * page-session id plus an epoch counter). Merging takes the per-date max for a
 * key present on both sides, so writing the same totals twice is a no-op, a
 * reload starts a new key (and only ever adds the new page's own time), and a
 * flush lost to a race between tabs heals itself on that tab's next flush
 * because the next write carries the full cumulative totals again.
 *
 * Saved time (`saved`, `savedByDate`, `archivedSavedByDate`) is kept in the same
 * way, next to active time.
 *
 * To keep records small, sessions not updated for SESSION_PRUNE_MS are folded
 * into archivedByDate. That is only safe if a folded key never comes back with
 * new totals, which two rules guarantee:
 *  1. A tracker moves to a new key (epoch + 1) when SESSION_ROTATE_MS have
 *     passed since it last accrued time, so a key's totals are final long
 *     before it can be pruned (ROTATE < PRUNE).
 *  2. When merging stored <- incoming, an expired key that exists only on the
 *     incoming side is dropped (it was already folded into the archive),
 *     while an expired key that exists in the stored record is folded.
 * The merge is therefore idempotent: merge(merge(S, I), I) === merge(S, I).
 *
 * Records without a `sessions` field (written by anything else) are treated as
 * all-archive: their activeByDate becomes the archive, merged by per-date max.
 * The extra fields ride along in chrome.storage; the dashboard reads the plain
 * EchoWatchRecord fields and ignores them.
 */
import type { EchoWatchRecord, ISODate, WatchEvent } from '@core';
// Relative path (not @core) so vitest resolves it without an alias; esbuild bundles it either way.
import { sortedWatchEvents } from '../../../core/src/sync';

export type Interval = [number, number];

/** Played segments closer than this are joined (sampling jitter, element swaps). */
export const MERGE_GAP_SEC = 1.5;
/** Paused time stops counting as active after this long. */
export const PAUSE_ACTIVE_LIMIT_MS = 5 * 60_000;
/** A gap between samples longer than this is a suspend/throttle, not watching. */
export const MAX_SAMPLE_GAP_MS = 90_000;
/** A tracker starts a new session key after this long without accruing time. */
export const SESSION_ROTATE_MS = 60 * 60_000;
/** Session keys not updated for this long are folded into archivedByDate. */
export const SESSION_PRUNE_MS = 6 * 60 * 60_000;
/** Completion events kept per record (newest win). */
export const MAX_EVENTS = 50;
/** Resume only from at least this far in. */
export const RESUME_MIN_SEC = 5;
/** Default unique-coverage fraction that completes a lecture (prefs.tracking.coverageThreshold). */
export const DEFAULT_COVERAGE_THRESHOLD = 0.9;

export interface WatchSample {
  /** Wall clock, ms since epoch (Date.now()). */
  now: number;
  /** video.currentTime, recording seconds. */
  currentTime: number;
  /** video.duration: NaN before metadata, Infinity for live streams. */
  duration: number;
  paused: boolean;
  playbackRate: number;
  /** document.visibilityState === 'visible'. */
  visible: boolean;
}

export interface WatchSessionTotals {
  /** Cumulative active seconds per local date for this session key. */
  byDate: Record<ISODate, number>;
  /** Cumulative seconds saved by speed per local date for this session key. */
  saved?: Record<ISODate, number>;
  /** Last time these totals changed, ms since epoch. */
  at: number;
}

/** EchoWatchRecord plus the bookkeeping the merge scheme needs (see top of file). */
export interface TrackedWatchRecord extends EchoWatchRecord {
  sessions?: Record<string, WatchSessionTotals>;
  archivedByDate?: Record<ISODate, number>;
  archivedSavedByDate?: Record<ISODate, number>;
  /** When positionSec was last observed to change (ms since epoch), so the latest position wins a merge. */
  positionAt?: number;
}

export interface WatchMeta {
  lessonId: string;
  url: string;
  title?: string;
  sectionId?: string;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isNum(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

/** Local calendar date of a timestamp, 'YYYY-MM-DD'. */
export function localDate(ms: number): ISODate {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Split the wall-clock span [startMs, endMs) at local midnights: [[date, seconds], ...]. */
export function splitByLocalDate(startMs: number, endMs: number): [ISODate, number][] {
  const out: [ISODate, number][] = [];
  let t = startMs;
  // Bounded loop: callers never pass spans longer than a few minutes, but be safe.
  for (let guard = 0; t < endMs && guard < 400; guard++) {
    const d = new Date(t);
    const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const segEnd = Math.min(endMs, nextMidnight);
    out.push([localDate(t), (segEnd - t) / 1000]);
    t = segEnd;
  }
  return out;
}

/** Lesson id from an Echo360 URL like https://echo360.org.uk/lesson/<id>/classroom. */
export function lessonIdFromUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return undefined;
  }
  const m = /\/lesson\/([^/?#]+)/.exec(path);
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** Echo360 section (course) UUID from a URL or path containing /section/<uuid>. */
export function sectionIdFromUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  const m = /\/section\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(url);
  return m ? m[1].toLowerCase() : undefined;
}

/* ------------------------------------------------------------------ */
/* Interval set                                                        */
/* ------------------------------------------------------------------ */

/** Drop malformed entries (storage is untrusted), sort and merge. */
export function sanitizeIntervals(list: unknown, gap = MERGE_GAP_SEC): Interval[] {
  if (!Array.isArray(list)) return [];
  const clean: Interval[] = [];
  for (const it of list) {
    if (!Array.isArray(it) || it.length < 2) continue;
    const a = Math.max(0, Number(it[0]));
    const b = Number(it[1]);
    if (isNum(a) && isNum(b) && b > a) clean.push([a, b]);
  }
  return normalizeIntervals(clean, gap);
}

/** Sort by start and merge overlapping or nearly adjacent (gap < `gap` s) intervals. */
export function normalizeIntervals(list: readonly Interval[], gap = MERGE_GAP_SEC): Interval[] {
  const sorted = list
    .filter(([a, b]) => isNum(a) && isNum(b) && b > a)
    .map(([a, b]) => [a, b] as Interval)
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Interval[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv[0] - last[1] < gap) {
      if (iv[1] > last[1]) last[1] = iv[1];
    } else {
      out.push(iv);
    }
  }
  return out;
}

/** Return a new set with [a, b] added. Empty or inverted segments are ignored. */
export function addInterval(list: readonly Interval[], a: number, b: number, gap = MERGE_GAP_SEC): Interval[] {
  if (!isNum(a) || !isNum(b) || b <= a) return list.map(([x, y]) => [x, y] as Interval);
  return normalizeIntervals([...list, [Math.max(0, a), b]], gap);
}

export function unionIntervals(a: readonly Interval[], b: readonly Interval[], gap = MERGE_GAP_SEC): Interval[] {
  return normalizeIntervals([...a, ...b], gap);
}

/** Clip every interval to [0, max]; drops anything that becomes empty. */
export function clipIntervals(list: readonly Interval[], max: number): Interval[] {
  const out: Interval[] = [];
  for (const [a, b] of list) {
    const lo = Math.max(0, a);
    const hi = Math.min(max, b);
    if (hi > lo) out.push([lo, hi]);
  }
  return out;
}

export function coveredSeconds(list: readonly Interval[]): number {
  let s = 0;
  for (const [a, b] of list) s += b - a;
  return s;
}

/** Round to 0.1 s for storage, then re-merge so rounding can't create overlaps. */
function roundIntervals(list: readonly Interval[]): Interval[] {
  return normalizeIntervals(list.map(([a, b]) => [round1(a), round1(b)] as Interval));
}

/* ------------------------------------------------------------------ */
/* Completion and display                                              */
/* ------------------------------------------------------------------ */

/**
 * LEGACY (0.1.0) rule, kept for reference and old tests: coveredSec >= 90% of duration, or reached
 * the final 60 s with >= 75% covered. New completions come from `coverageReached` + events.
 */
export function isCompleted(coveredSec: number, maxPositionSec: number, durationSec: number | undefined): boolean {
  if (!isNum(durationSec) || durationSec <= 0) return false;
  if (coveredSec >= 0.9 * durationSec) return true;
  return maxPositionSec >= durationSec - 60 && coveredSec >= 0.75 * durationSec;
}

/** True once unique coverage reaches `threshold` (0..1] of a known duration. */
export function coverageReached(coveredSec: number, durationSec: number | undefined, threshold = DEFAULT_COVERAGE_THRESHOLD): boolean {
  if (!isNum(durationSec) || durationSec <= 0 || !isNum(coveredSec)) return false;
  const t = isNum(threshold) && threshold > 0 ? Math.min(1, threshold) : DEFAULT_COVERAGE_THRESHOLD;
  // Small tolerance: interval merging and rounding can leave a recording "99.9%" covered.
  return coveredSec >= t * durationSec - 0.5;
}

/** Events merged by id, oldest first, keeping the newest MAX_EVENTS. */
export function mergeEvents(a: unknown, b: unknown): WatchEvent[] {
  const all = sortedWatchEvents([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]);
  return all.length > MAX_EVENTS ? all.slice(all.length - MAX_EVENTS) : all;
}

/** Completion according to the record alone: the latest event, else the legacy flag. */
export function recordDone(r: Pick<EchoWatchRecord, 'events' | 'completed'>): boolean {
  const ev = sortedWatchEvents(r.events);
  if (ev.length) return ev[ev.length - 1].type === 'complete';
  return r.completed === true;
}

/** 0..1 share of the recording covered, or undefined if the length is unknown. */
export function watchFraction(r: Pick<EchoWatchRecord, 'coveredSec' | 'durationSec'>): number | undefined {
  if (!isNum(r.durationSec) || r.durationSec <= 0) return undefined;
  return Math.max(0, Math.min(1, r.coveredSec / r.durationSec));
}

export function formatActive(sec: number): string {
  const totalMin = Math.floor(Math.max(0, sec) / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/** Status text, e.g. "Tracking · 34% watched · 18m active". `done` overrides the record's own view. */
export function statusText(
  r: Pick<EchoWatchRecord, 'coveredSec' | 'durationSec' | 'activeSec' | 'completed' | 'events'>,
  done: boolean = recordDone(r),
): string {
  const parts = [done ? 'Completed' : 'Tracking'];
  const f = watchFraction(r);
  if (f !== undefined) parts.push(`${Math.floor(f * 100)}% watched`);
  parts.push(`${formatActive(r.activeSec)} active`);
  return parts.join(' · ');
}

/* ------------------------------------------------------------------ */
/* Tracker                                                             */
/* ------------------------------------------------------------------ */

export interface WatchTrackerOptions {
  /** Random id unique to this page load (and frame). */
  sessionId: string;
}

/**
 * Feed it one sample per second. It keeps only what THIS page observed;
 * merge its record into the stored one with mergeWatchRecords.
 *
 * Duration handling: NaN or <= 0 (no metadata yet) -> the sample is ignored
 * entirely and the anchor resets. Infinity (live stream) -> active time still
 * counts but nothing is added to coverage, duration or completion.
 */
export class WatchTracker {
  private readonly sessionId: string;
  private epoch = 0;
  private readonly sessions = new Map<string, WatchSessionTotals>();
  private lastAccrualAt: number | undefined;

  private _intervals: Interval[] = [];
  private _durationSec: number | undefined;
  private _maxPositionSec = 0;
  private _lastSpeed = 1;
  private _completed = false;
  private _positionSec: number | undefined;
  private _positionAt: number | undefined;
  private initialPos: number | undefined;
  private positionKnown = false;
  /** The player loaded its video again: its first seconds are not where the student is. */
  private fromStart = false;
  private readonly _events: WatchEvent[] = [];
  private _edges: EchoWatchRecord['edges'];

  private prev: WatchSample | undefined;
  private pausedSince: number | undefined;
  private stalledSince: number | undefined;
  private firstSeenMs: number | undefined;

  constructor(opts: WatchTrackerOptions) {
    this.sessionId = opts.sessionId;
  }

  /** Forget the last sample, e.g. when the <video> element was swapped. */
  resetAnchor(): void {
    this.prev = undefined;
  }

  /** The player started its video again at 0 by itself. The place stays what it was until playback is somewhere again. */
  startedAgain(): void {
    this.prev = undefined;
    this.fromStart = true;
  }

  /** `known` is what is already stored for this lecture, so watching a part again on another day saves nothing twice. */
  sample(s: WatchSample, known: readonly Interval[] = []): void {
    if (!isNum(s.now) || !isNum(s.currentTime) || Number.isNaN(s.duration) || !(s.duration > 0)) {
      this.prev = undefined;
      return;
    }
    if (this.firstSeenMs === undefined) this.firstSeenMs = s.now;

    const live = !Number.isFinite(s.duration);
    const rate = rateOf(s);
    this._lastSpeed = rate;
    if (!live) this._durationSec = s.duration;

    const p = this.prev;
    if (p && s.now > p.now) {
      const dtMs = s.now - p.now;
      const dPos = s.currentTime - p.currentTime;
      const pRate = Math.max(rateOf(p), rate);
      // "Playing" but stuck on one frame: a little buffering counts, a dead connection stops counting like a pause.
      this.stalledSince = !p.paused && !s.paused && Math.abs(dPos) < 0.01 ? (this.stalledSince ?? p.now) : undefined;
      const dead = this.stalledSince !== undefined && s.now - this.stalledSince > PAUSE_ACTIVE_LIMIT_MS;
      // Playing at either end of the interval: covers play/pause happening between samples.
      const wasPlaying = !dead && (!p.paused || !s.paused);
      let saved = 0;
      const validAdvance = wasPlaying && dPos > 0 && dPos <= (dtMs / 1000) * pRate * 1.5 + 1;

      if (validAdvance && !live) {
        const dur = s.duration;
        const a = Math.min(p.currentTime, dur);
        const b = Math.min(s.currentTime, dur);
        // The slower of the two speeds: a change between two samples never counts as more than it was.
        const slower = Math.min(rateOf(p), rate);
        const fresh = slower > 1 ? newSeconds(known, this._intervals, a, b) : 0;
        if (fresh > 0) saved = fresh * (1 - 1 / slower);
        this._intervals = addInterval(this._intervals, a, b);
        if (b > this._maxPositionSec) this._maxPositionSec = b;
      }

      if (wasPlaying) {
        if (dtMs <= MAX_SAMPLE_GAP_MS) {
          this.accrue(p.now, s.now, saved);
        } else if (validAdvance) {
          // Long gap (throttled background tab): trust only what the position proves.
          const provenMs = Math.min(dtMs, ((dPos / pRate) * 1.1 + 2) * 1000);
          this.accrue(s.now - provenMs, s.now, saved);
        }
      } else if (!dead && p.visible && dtMs <= MAX_SAMPLE_GAP_MS && this.pausedSince !== undefined) {
        const end = Math.min(s.now, this.pausedSince + PAUSE_ACTIVE_LIMIT_MS);
        if (end > p.now) this.accrue(p.now, end);
      }
    }

    if (!s.paused && !live) {
      const pos = Math.min(s.currentTime, s.duration);
      if (pos > this._maxPositionSec) this._maxPositionSec = pos;
    }

    if (s.paused) {
      // A pause seen right after a playing sample began just after that sample.
      if (this.pausedSince === undefined) this.pausedSince = p && !p.paused ? p.now : s.now;
    } else {
      this.pausedSince = undefined;
    }

    // Resume point. Reported only once this page has played or moved the video, so merely
    // opening a lecture (at 0:00, before any resume seek) never overwrites the stored position.
    if (!live) {
      const pos = Math.max(0, Math.min(s.currentTime, s.duration));
      if (this.initialPos === undefined) this.initialPos = pos;
      if (!this.positionKnown && (!s.paused || Math.abs(pos - this.initialPos) > 1)) this.positionKnown = true;
      if (pos >= RESUME_MIN_SEC) this.fromStart = false;
      if (this.positionKnown && !this.fromStart && (this._positionSec === undefined || Math.abs(pos - this._positionSec) >= 0.05)) {
        this._positionSec = pos;
        this._positionAt = s.now;
      }
    }
    this.prev = s;
  }

  private accrue(startMs: number, endMs: number, saved = 0): void {
    if (!(endMs > startMs)) return;
    if (this.lastAccrualAt !== undefined && startMs - this.lastAccrualAt >= SESSION_ROTATE_MS) {
      this.epoch++;
    }
    const key = `${this.sessionId}.${this.epoch}`;
    let totals = this.sessions.get(key);
    if (!totals) {
      totals = { byDate: {}, at: endMs };
      this.sessions.set(key, totals);
    }
    for (const [date, sec] of splitByLocalDate(startMs, endMs)) {
      totals.byDate[date] = (totals.byDate[date] ?? 0) + sec;
    }
    if (saved > 0) {
      const date = localDate(endMs - 1);
      totals.saved = { ...totals.saved, [date]: (totals.saved?.[date] ?? 0) + saved };
    }
    totals.at = endMs;
    this.lastAccrualAt = endMs;
  }

  get intervals(): Interval[] {
    return this._intervals.map(([a, b]) => [a, b] as Interval);
  }
  get coveredSec(): number {
    return coveredSeconds(this._intervals);
  }
  get durationSec(): number | undefined {
    return this._durationSec;
  }
  get maxPositionSec(): number {
    return this._maxPositionSec;
  }
  get lastSpeed(): number {
    return this._lastSpeed;
  }
  /** Sticky: the coverage threshold was reached and its completion event emitted. */
  get completed(): boolean {
    return this._completed;
  }
  markCoverageComplete(): void {
    this._completed = true;
  }
  /** Current playback position (resume point), once known. */
  get positionSec(): number | undefined {
    return this._positionSec;
  }
  /** Append a completion event (deduped by id). It rides along in every toRecord(). */
  addEvent(ev: WatchEvent): void {
    if (!this._events.some((e) => e.id === ev.id)) this._events.push({ ...ev });
    if (this._events.length > MAX_EVENTS) this._events.splice(0, this._events.length - MAX_EVENTS);
  }
  /** This lecture's own start / end, as just marked on the player. */
  setEdges(edges: NonNullable<EchoWatchRecord['edges']>): void {
    this._edges = { ...edges };
  }
  get events(): WatchEvent[] {
    return this._events.map((e) => ({ ...e }));
  }
  /** Active seconds observed by this page (all its session keys). */
  get activeSec(): number {
    let s = 0;
    for (const t of this.sessions.values()) for (const v of Object.values(t.byDate)) s += v;
    return s;
  }
  get activeByDate(): Record<ISODate, number> {
    const out: Record<ISODate, number> = {};
    for (const t of this.sessions.values()) {
      for (const [d, v] of Object.entries(t.byDate)) out[d] = (out[d] ?? 0) + v;
    }
    return out;
  }
  /** True once there is anything worth persisting. */
  get hasData(): boolean {
    return this._intervals.length > 0 || this.activeSec > 0 || this._events.length > 0 || this._positionSec !== undefined || !!this._edges;
  }

  /** Snapshot of this page's observations as a record, ready for mergeWatchRecords. */
  toRecord(meta: WatchMeta, nowMs: number): TrackedWatchRecord {
    const sessions: Record<string, WatchSessionTotals> = {};
    for (const [key, t] of this.sessions) {
      const byDate = roundByDate(t.byDate);
      const saved = roundByDate(t.saved);
      if (Object.keys(byDate).length) sessions[key] = { byDate, ...(Object.keys(saved).length ? { saved } : {}), at: t.at };
    }
    const intervals = roundIntervals(this._intervals);
    const activeByDate = sumByDate([{}, ...Object.values(sessions).map((s) => s.byDate)]);
    const nowIso = new Date(nowMs).toISOString();
    const rec: TrackedWatchRecord = {
      lessonId: meta.lessonId,
      url: meta.url,
      coveredSec: round1(coveredSeconds(intervals)),
      maxPositionSec: round1(this._maxPositionSec),
      activeSec: round1(Object.values(activeByDate).reduce((x, y) => x + y, 0)),
      intervals,
      lastSpeed: this._lastSpeed,
      completed: this._completed,
      activeByDate,
      firstSeenAt: new Date(this.firstSeenMs ?? nowMs).toISOString(),
      updatedAt: nowIso,
      sessions,
      archivedByDate: {},
    };
    const savedByDate = sumByDate(Object.values(sessions).map((s) => s.saved ?? {}));
    if (Object.keys(savedByDate).length) rec.savedByDate = savedByDate;
    if (meta.title) rec.title = meta.title;
    if (meta.sectionId) rec.sectionId = meta.sectionId;
    if (this._durationSec !== undefined) rec.durationSec = round1(this._durationSec);
    if (this._positionSec !== undefined) {
      rec.positionSec = round1(this._positionSec);
      rec.positionAt = this._positionAt ?? nowMs;
    }
    if (this._edges) rec.edges = { ...this._edges };
    if (this._events.length) rec.events = mergeEvents(this._events, []);
    return rec;
  }
}

/** Seconds of [a, b] that neither the stored record nor this page has played before. */
function newSeconds(known: readonly Interval[], mine: readonly Interval[], a: number, b: number): number {
  let fresh = b - a;
  for (const [x, y] of normalizeIntervals([...known, ...mine], 0)) fresh -= Math.max(0, Math.min(b, y) - Math.max(a, x));
  return Math.max(0, fresh);
}

function rateOf(s: WatchSample): number {
  return isNum(s.playbackRate) && s.playbackRate > 0 ? s.playbackRate : 1;
}

/* ------------------------------------------------------------------ */
/* Record merge                                                        */
/* ------------------------------------------------------------------ */

function cleanByDate(x: unknown): Record<ISODate, number> {
  const out: Record<ISODate, number> = {};
  if (!x || typeof x !== 'object') return out;
  for (const [d, v] of Object.entries(x as Record<string, unknown>)) {
    if (DATE_RE.test(d) && isNum(v) && v > 0) out[d] = v;
  }
  return out;
}

function cleanSessions(x: unknown): Record<string, WatchSessionTotals> {
  const out: Record<string, WatchSessionTotals> = {};
  if (!x || typeof x !== 'object') return out;
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const t = v as Partial<WatchSessionTotals>;
    if (!isNum(t.at)) continue;
    const saved = cleanByDate(t.saved);
    out[k] = { byDate: cleanByDate(t.byDate), ...(Object.keys(saved).length ? { saved } : {}), at: t.at };
  }
  return out;
}

function maxByDate(a: Record<ISODate, number>, b: Record<ISODate, number>): Record<ISODate, number> {
  const out: Record<ISODate, number> = { ...a };
  for (const [d, v] of Object.entries(b)) out[d] = Math.max(out[d] ?? 0, v);
  return out;
}

function roundByDate(x: Record<ISODate, number> | undefined): Record<ISODate, number> {
  return sumByDate(x ? [x] : []);
}

function sumByDate(list: Record<ISODate, number>[]): Record<ISODate, number> {
  const out: Record<ISODate, number> = {};
  for (const m of list) for (const [d, v] of Object.entries(m)) out[d] = (out[d] ?? 0) + v;
  for (const d of Object.keys(out)) {
    out[d] = round1(out[d]);
    if (!(out[d] > 0)) delete out[d];
  }
  return out;
}

/** Archive part of a record: explicit if it uses the session scheme, else all of activeByDate. */
function archiveOf(r: EchoWatchRecord): Record<ISODate, number> {
  const t = r as TrackedWatchRecord;
  if (t.sessions && typeof t.sessions === 'object') return cleanByDate(t.archivedByDate);
  return cleanByDate(r.activeByDate);
}

/** Saved time not tied to a session: older versions measured none. */
function savedArchiveOf(r: EchoWatchRecord): Record<ISODate, number> {
  const t = r as TrackedWatchRecord;
  return cleanByDate(t.sessions && typeof t.sessions === 'object' ? t.archivedSavedByDate : r.savedByDate);
}

function maxFinite(...xs: (number | undefined)[]): number | undefined {
  let m: number | undefined;
  for (const x of xs) if (isNum(x) && x > 0 && (m === undefined || x > m)) m = x;
  return m;
}

function newerEdges(a: EchoWatchRecord['edges'], b: EchoWatchRecord['edges']): EchoWatchRecord['edges'] {
  const at = (e: EchoWatchRecord['edges']) => (e && isNum(e.at) ? e.at : -1);
  const best = at(b) >= at(a) ? b : a;
  return at(best) < 0 ? undefined : best;
}

/**
 * Merge `incoming` (usually a tracker's toRecord) into `stored` (what is in
 * chrome.storage, possibly undefined). Idempotent; see the scheme at the top.
 */
export function mergeWatchRecords(
  stored: EchoWatchRecord | undefined,
  incoming: EchoWatchRecord,
  nowMs: number,
): TrackedWatchRecord {
  const base = stored;

  const sBase = base ? cleanSessions((base as TrackedWatchRecord).sessions) : {};
  const sInc = cleanSessions((incoming as TrackedWatchRecord).sessions);
  let archive = maxByDate(base ? archiveOf(base) : {}, archiveOf(incoming));
  const sessions: Record<string, WatchSessionTotals> = {};
  const folded: Record<ISODate, number>[] = [];
  let savedArchive = maxByDate(base ? savedArchiveOf(base) : {}, savedArchiveOf(incoming));
  const savedFolded: Record<ISODate, number>[] = [];
  for (const key of new Set([...Object.keys(sBase), ...Object.keys(sInc)])) {
    const b = sBase[key];
    const i = sInc[key];
    const merged: WatchSessionTotals =
      b && i
        ? { byDate: maxByDate(b.byDate, i.byDate), ...(b.saved || i.saved ? { saved: maxByDate(b.saved ?? {}, i.saved ?? {}) } : {}), at: Math.max(b.at, i.at) }
        : (b ?? i)!;
    const expired = nowMs - merged.at >= SESSION_PRUNE_MS;
    if (!expired) sessions[key] = merged;
    else if (b) {
      // fold into the archive
      folded.push(merged.byDate);
      if (merged.saved) savedFolded.push(merged.saved);
    }
    // else: expired and only in incoming -> already archived earlier, drop.
  }
  if (folded.length) archive = sumByDate([archive, ...folded]);
  if (savedFolded.length) savedArchive = sumByDate([savedArchive, ...savedFolded]);
  const savedByDate = sumByDate([savedArchive, ...Object.values(sessions).map((s) => s.saved ?? {})]);
  const activeByDate = sumByDate([archive, ...Object.values(sessions).map((s) => s.byDate)]);
  const activeSec = round1(Object.values(activeByDate).reduce((x, y) => x + y, 0));

  const durationSec = maxFinite(base?.durationSec, incoming.durationSec);
  let intervals = unionIntervals(sanitizeIntervals(base?.intervals), sanitizeIntervals(incoming.intervals));
  if (durationSec !== undefined) intervals = clipIntervals(intervals, durationSec);
  intervals = roundIntervals(intervals);
  const coveredSec = round1(coveredSeconds(intervals));
  let maxPositionSec = Math.max(0, isNum(base?.maxPositionSec) ? base!.maxPositionSec : 0, isNum(incoming.maxPositionSec) ? incoming.maxPositionSec : 0);
  if (durationSec !== undefined) maxPositionSec = Math.min(maxPositionSec, durationSec);

  // Sticky marker only; the legacy coverage rule is no longer re-evaluated here (events carry completion).
  const completed = !!base?.completed || !!incoming.completed;
  const events = mergeEvents(base?.events, incoming.events);

  // Resume point: the most recently observed position wins (positionAt, else updatedAt).
  const posOf = (r: EchoWatchRecord | undefined) => {
    if (!r || !isNum(r.positionSec) || r.positionSec < 0) return undefined;
    const t = r as TrackedWatchRecord;
    const at = isNum(t.positionAt) ? t.positionAt : Date.parse(r.updatedAt ?? '') || 0;
    return { sec: r.positionSec, at };
  };
  const pb = posOf(base);
  const pi = posOf(incoming);
  const pos = pb && pi ? (pi.at >= pb.at ? pi : pb) : (pi ?? pb);

  const incNewer = !base || (incoming.updatedAt ?? '') >= (base.updatedAt ?? '');
  const lastSpeed = isNum(incoming.lastSpeed) && incNewer ? incoming.lastSpeed : isNum(base?.lastSpeed) ? base!.lastSpeed : (incoming.lastSpeed ?? 1);

  const firstSeenAt = [base?.firstSeenAt, incoming.firstSeenAt].filter((x): x is string => !!x).sort()[0] ?? new Date(nowMs).toISOString();
  const updatedAt = [base?.updatedAt, incoming.updatedAt].filter((x): x is string => !!x).sort().pop() ?? new Date(nowMs).toISOString();

  const out: TrackedWatchRecord = {
    lessonId: incoming.lessonId || base?.lessonId || '',
    url: incoming.url || base?.url || '',
    coveredSec,
    maxPositionSec: round1(maxPositionSec),
    activeSec,
    intervals,
    lastSpeed,
    completed,
    activeByDate,
    firstSeenAt,
    updatedAt,
    sessions,
    archivedByDate: archive,
  };
  if (Object.keys(savedByDate).length) out.savedByDate = savedByDate;
  if (Object.keys(savedArchive).length) out.archivedSavedByDate = savedArchive;
  const title = incoming.title || base?.title;
  if (title) out.title = title;
  const sectionId = incoming.sectionId || base?.sectionId;
  if (sectionId) out.sectionId = sectionId;
  if (durationSec !== undefined) out.durationSec = round1(durationSec);
  if (pos) {
    out.positionSec = round1(durationSec !== undefined ? Math.min(pos.sec, durationSec) : pos.sec);
    out.positionAt = pos.at;
  }
  if (events.length) out.events = events;
  const edges = newerEdges(base?.edges, incoming.edges);
  if (edges) out.edges = edges;
  return out;
}
