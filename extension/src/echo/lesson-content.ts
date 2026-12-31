/**
 * Content script for Echo360 lesson playback pages (/lesson/<id>/classroom).
 * Runs in every frame (ISOLATED world, so video.playbackRate is the native
 * value even though the speed-control injector patches the page world).
 *
 * Only a frame that actually contains a <video> records. Each second it samples
 * the active video into a WatchTracker; every 10 s, when a completion event is
 * emitted, and when the page is hidden or unloaded, it merges its record into
 * chrome.storage.local[STORAGE_KEYS.watch].
 * The same frame shows the study overlay (overlay/controller.ts). It reads
 * lc:state for context but never writes it.
 */
// Relative core import (not @core) so vitest resolves it.
import { STORAGE_KEYS } from '../../../core/src/types';
import { STORE_EDITION } from '../../../core/src/edition';
import type { AppState, EchoWatchRecord, WatchEvent } from '@core';
import { getTabUrl, send } from '../lib/messages';
import {
  WatchTracker,
  lessonIdFromUrl,
  mergeWatchRecords,
  sanitizeIntervals,
  sectionIdFromUrl,
  type TrackedWatchRecord,
  type WatchMeta,
} from './watch-tracker';
import { onRouteChange } from './route';
import { addLate, dropKept, keepHere, keptHere } from './kept';
import { installTranscripts } from './transcripts';
import { LessonOverlayController } from './overlay/controller';
import { readState } from './overlay/context';

const SAMPLE_MS = 1000;
const FLUSH_MS = 10_000;
/** With nothing new to save (paused, left open) it still says now and then that the lecture is open. */
const QUIET_FLUSH_MS = 2 * 60_000;
const RESOLVE_MS = 2000;
const TAB_URL_RECHECK_MS = 15_000;
const STATE_REFRESH_MS = 400;

type WatchMap = Record<string, EchoWatchRecord>;

interface LessonCtx {
  lessonId: string;
  url: string;
  /** True when the id came from this frame's own location (SPA navigation can change it). */
  fromOwnLocation: boolean;
}

declare global {
  interface Window {
    __lcLessonTracker?: boolean;
  }
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

const pageSessionId = randomId();
let tracker: WatchTracker | null = null;
let ctx: LessonCtx | null = null;
let resolving = false;
let lastCtxCheck = 0;

let video: HTMLVideoElement | null = null;
let videoDirty = true;
let lastResolve = 0;
let wasPaused: boolean | undefined;
/**
 * The page was swapped to another lecture without a reload, and the player may still hold the last one for a
 * moment. Its seconds must not count for the new lecture, so nothing is read until it loads something else.
 */
let stale: { lessonId: string; video: HTMLVideoElement; src: string; until: number } | null = null;
const STALE_VIDEO_MS = 15_000;

/** Every lecture's record as last read. Unset until it really was: writing over a list never seen would wipe it. */
let storedMap: WatchMap | undefined;
const saved = (lessonId: string | undefined): EchoWatchRecord | undefined => (lessonId ? storedMap?.[lessonId] : undefined);
/** This page's last save, to know its change event by. */
let ownSave: { lessonId: string; updatedAt: string } | undefined;
/** lc:captures as last read. Unset until it really was: writing over a list never seen would wipe it. */
let storedCaptures: { list: unknown } | undefined;
let lastFlush = 0;
/** What the last save held, to tell whether there is anything new. */
let flushed = '';
/** The <video> the last sample came from. Kept when it goes, so that the one taking its place is noticed. */
let sampled: HTMLVideoElement | null = null;
/** The overlay that was told Catch-up has been restarted under this page. */
let toldCutOff: LessonOverlayController | null = null;
let flushChain: Promise<void> = Promise.resolve();


let overlay: LessonOverlayController | null = null;
let overlayLesson: string | null = null;
/** Merged record for the current lesson, recomputed every tick. */
let currentView: TrackedWatchRecord | null = null;
let appState: AppState | undefined;
let storageLoaded = false;
let stateTimer: ReturnType<typeof setTimeout> | undefined;
let idCounter = 0;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function randomId(): string {
  try {
    return crypto.randomUUID().slice(0, 13);
  } catch {
    return Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  }
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${pageSessionId}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;
  }
}

function extensionAlive(): boolean {
  try {
    return !!chrome.runtime?.id;
  } catch {
    return false;
  }
}

function classroomUrl(origin: string, lessonId: string): string {
  return `${origin}/lesson/${lessonId}/classroom`;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return location.origin;
  }
}

async function resolveLesson(): Promise<LessonCtx | null> {
  const own = lessonIdFromUrl(location.href);
  if (own) return { lessonId: own, url: classroomUrl(location.origin, own), fromOwnLocation: true };
  const tabUrl = await getTabUrl();
  const fromTab = lessonIdFromUrl(tabUrl);
  if (fromTab && tabUrl) return { lessonId: fromTab, url: classroomUrl(originOf(tabUrl), fromTab), fromOwnLocation: false };
  const fromRef = lessonIdFromUrl(document.referrer);
  if (fromRef) return { lessonId: fromRef, url: classroomUrl(originOf(document.referrer), fromRef), fromOwnLocation: false };
  return null;
}

/** The video to track: Echo360's leader stream, else a playing one, else the largest. */
function pickVideo(): HTMLVideoElement | null {
  const vids = Array.from(document.querySelectorAll('video'));
  if (!vids.length) return null;
  let best: HTMLVideoElement | null = null;
  let bestScore = -1;
  for (const v of vids) {
    if (!v.isConnected) continue;
    const r = v.getBoundingClientRect();
    const area = Math.max(0, r.width) * Math.max(0, r.height);
    let score = 0;
    if (v.matches('video.leader, video[data-test="leader"]')) score += 8;
    if (!v.paused && !v.ended && v.readyState >= 2) score += 4;
    if (Number.isFinite(v.duration) && v.duration > 0) score += 2;
    if (area > 0) score += 1;
    // Area as a tie-breaker in (0, 1).
    score += Math.min(area, 4e6) / 4e6 * 0.99;
    if (v === video) score += 0.001; // stable when equal
    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

function pageTitle(): string | undefined {
  const selectors = [
    '[data-test-component="lesson-name"]',
    '[data-testid="lesson-name"]',
    '.lesson-name',
    '[class*="LessonName"]',
    '[class*="lesson-title"]',
    'header h1',
    'h1',
  ];
  for (const sel of selectors) {
    const t = document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim();
    if (t && t.length > 1 && t.length < 200) return t;
  }
  const dt = document.title
    .replace(/\s*[|\-–—]\s*Echo\s*360.*$/i, '')
    .replace(/^Echo\s*360\s*[|\-–—:]\s*/i, '')
    .trim();
  return dt && !/^echo\s*360$/i.test(dt) ? dt : undefined;
}

function pageSectionId(): string | undefined {
  for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/section/"]'))) {
    const id = sectionIdFromUrl(a.getAttribute('href'));
    if (id) return id;
  }
  return sectionIdFromUrl(document.referrer);
}

let metaCache: { m: WatchMeta; at: number } | null = null;
const META_TTL_MS = 5000;

/** Lesson metadata, cached briefly so a flush during SPA navigation keeps the old title. */
function meta(): WatchMeta | null {
  if (!ctx) return null;
  const now = Date.now();
  // Once the address has moved on, the page's title and section belong to the next lecture.
  const left = ctx.fromOwnLocation && lessonIdFromUrl(location.href) !== ctx.lessonId;
  if (metaCache && metaCache.m.lessonId === ctx.lessonId && (left || now - metaCache.at < META_TTL_MS)) return metaCache.m;
  const m: WatchMeta = { lessonId: ctx.lessonId, url: ctx.url };
  const title = pageTitle();
  if (title) m.title = title;
  const sectionId = pageSectionId();
  if (sectionId) m.sectionId = sectionId;
  metaCache = { m, at: now };
  return m;
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

async function loadStored(): Promise<void> {
  try {
    const got = await chrome.storage.local.get([STORAGE_KEYS.watch, STORAGE_KEYS.state, STORAGE_KEYS.captures]);
    storedCaptures = { list: got[STORAGE_KEYS.captures] };
    storedMap = (got[STORAGE_KEYS.watch] as WatchMap | undefined) ?? {};
    const kept = keptHere();
    if (kept.length) {
      storedMap = kept.reduce((m, k) => addLate(m, k.rec), storedMap); // before the place to resume at is decided
      addAndSave(kept.map((k) => k.rec), () => dropKept(kept));
    }
    appState = readState(got[STORAGE_KEYS.state]) ?? appState;
    overlay?.refreshContext();
  } catch {
    /* context invalidated */
  } finally {
    storageLoaded = true;
  }
}

async function readMap(): Promise<WatchMap> {
  return ((await chrome.storage.local.get(STORAGE_KEYS.watch))[STORAGE_KEYS.watch] as WatchMap | undefined) ?? {};
}

/** Put records that never made it there, or were covered up, with the saved ones. */
function addAndSave(records: EchoWatchRecord[], then?: () => void): void {
  flushChain = flushChain
    .then(async () => {
      const next = records.reduce(addLate, await readMap());
      await chrome.storage.local.set({ [STORAGE_KEYS.watch]: next });
      storedMap = next;
      then?.();
    })
    .catch(() => undefined);
}

/**
 * Two lecture pages can save at the same moment: the later write then goes by a list read before the other one was in
 * it. The change event of our own write still shows what it covered up, so put that back.
 */
function putBackCovered(before: WatchMap | undefined, now: WatchMap): void {
  if (!before || !ownSave || now[ownSave.lessonId]?.updatedAt !== ownSave.updatedAt) return;
  const lost = Object.entries(before).filter(([id, r]) => id !== ownSave!.lessonId && (r?.updatedAt ?? '') > (now[id]?.updatedAt ?? ''));
  if (lost.length) addAndSave(lost.map(([, r]) => r));
}

/** Anything that is worth saving again. */
const newsOf = (t: WatchTracker): string => [t.coveredSec, t.activeSec, t.positionSec, t.durationSec, t.lastSpeed].join();

/** Read-modify-write with a fresh read; flushes from this frame are serialized. */
function flush(): void {
  lastFlush = Date.now();
  const m = meta();
  if (!m || !tracker || !tracker.hasData) return;
  flushed = newsOf(tracker);
  const visit = visitId;
  const record = tracker.toRecord(m, Date.now());
  if (!extensionAlive()) return keepHere(visit, record);
  flushChain = flushChain
    .then(async () => {
      const map = await readMap();
      const merged = mergeWatchRecords(map[m.lessonId], record, Date.now());
      const next = { ...map, [m.lessonId]: merged };
      ownSave = { lessonId: m.lessonId, updatedAt: merged.updatedAt };
      await chrome.storage.local.set({ [STORAGE_KEYS.watch]: next });
      storedMap = next;
    })
    .catch(() => {
      if (!extensionAlive()) keepHere(visit, record);
    });
}

/**
 * On pagehide there may be no time for an async read, so merge into the cached
 * map (kept fresh by storage.onChanged) and dispatch the write immediately.
 */
function flushNow(): void {
  lastFlush = Date.now();
  const m = meta();
  if (!m || !tracker || !tracker.hasData) return;
  const record = tracker.toRecord(m, Date.now());
  if (!storedMap || !extensionAlive()) return keepHere(visitId, record);
  try {
    const merged = mergeWatchRecords(storedMap[m.lessonId], record, Date.now());
    storedMap = { ...storedMap, [m.lessonId]: merged };
    void chrome.storage.local.set({ [STORAGE_KEYS.watch]: storedMap }).catch(() => undefined);
  } catch {
    /* context invalidated */
  }
}

/* ------------------------------------------------------------------ */
/* Overlay                                                             */
/* ------------------------------------------------------------------ */

/** A completion event from the overlay rules or buttons: record it and persist right away. */
function addEvent(ev: WatchEvent, opts?: { coverage?: boolean }): void {
  if (!tracker) return;
  tracker.addEvent(ev);
  if (opts?.coverage) tracker.markCoverageComplete();
  const m = meta();
  if (m) currentView = mergeWatchRecords(saved(m.lessonId), tracker.toRecord(m, Date.now()), Date.now());
  flush();
}

/** The student marked where this lecture starts or ends (or went back to the usual lengths). */
function setEdges(edges: NonNullable<EchoWatchRecord['edges']>): void {
  if (!tracker) return;
  tracker.setEdges(edges);
  const m = meta();
  if (m) currentView = mergeWatchRecords(saved(m.lessonId), tracker.toRecord(m, Date.now()), Date.now());
  flush();
}

function ensureOverlay(): void {
  if (!ctx || !tracker) return;
  if (overlay && overlayLesson === ctx.lessonId) return;
  overlay?.destroy();
  overlayLesson = ctx.lessonId;
  overlay = new LessonOverlayController({
    lessonId: ctx.lessonId,
    getVideo: () => video,
    getView: () => currentView,
    addEvent,
    getState: () => appState,
    pageTitle: () => meta()?.title,
    newId,
    send: (msg) => send(msg),
    assign: (url) => location.assign(url),
    setEdges,
    storedEdges: () => saved(ctx?.lessonId)?.edges,
    storageReady: () => storageLoaded,
    storedCaptures: () => storedCaptures,
    storedPositionSec: () => saved(ctx?.lessonId)?.positionSec,
  });
}

function dropOverlay(): void {
  overlay?.destroy();
  overlay = null;
  overlayLesson = null;
  currentView = null;
}

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */

let trackerCount = 0;
/** This tracker's name: unique, so that moving A -> B -> A in one page never reuses a session key. */
let visitId = '';

function startTracker(next: LessonCtx): void {
  if (overlayLesson !== next.lessonId) dropOverlay();
  ctx = next;
  visitId = `${pageSessionId}${(trackerCount++).toString(36)}`;
  tracker = new WatchTracker({ sessionId: visitId });
  lastFlush = Date.now();
  flushed = '';
  follow(null);
}

/** Keep an eye on the video that is being sampled: the player can load it again, or put another in its place, and start at 0. */
function follow(v: HTMLVideoElement | null): void {
  if (v === sampled) return;
  const swapped = !!sampled && !!v;
  sampled?.removeEventListener('emptied', startedAgain);
  sampled = v;
  v?.addEventListener('emptied', startedAgain);
  if (swapped) startedAgain();
}

function startedAgain(): void {
  const { positionSec: sec, durationSec } = tracker ?? {};
  // Moving on to another lecture empties the player too.
  if (!tracker || sec === undefined || durationSec === undefined || (ctx?.fromOwnLocation && lessonIdFromUrl(location.href) !== ctx.lessonId)) return;
  tracker.startedAgain();
  overlay?.startedAgain(sec, durationSec);
}

/** The address no longer names the tracked lecture: save it and let go of it. */
function leaveLesson(): void {
  if (!ctx) return;
  overlay?.keepDraft();
  flush();
  if (video && video.currentSrc) stale = { lessonId: ctx.lessonId, video, src: video.currentSrc, until: Date.now() + STALE_VIDEO_MS };
  ctx = null;
  tracker = null;
  metaCache = null;
  wasPaused = undefined;
  follow(null);
}

/** True while the player still holds the lecture that was just left. */
function stillOldVideo(now: number): boolean {
  if (!stale) return false;
  if (now < stale.until && video === stale.video && video.currentSrc === stale.src && lessonIdFromUrl(location.href) !== stale.lessonId) return true;
  stale = null;
  return false;
}

function checkLesson(now: number): void {
  if (resolving) return;
  const own = lessonIdFromUrl(location.href);
  if (ctx?.fromOwnLocation && own === ctx.lessonId) return;
  if (ctx?.fromOwnLocation) {
    // SPA navigation to another lesson (or away): flush the old one first.
    leaveLesson();
  }
  if (own) {
    // Synchronous path, so the very first tick already samples.
    if (ctx) flush();
    startTracker({ lessonId: own, url: classroomUrl(location.origin, own), fromOwnLocation: true });
    return;
  }
  if (ctx && now - lastCtxCheck < TAB_URL_RECHECK_MS) {
    return;
  } else if (!ctx && now - lastCtxCheck < RESOLVE_MS) {
    return;
  }
  lastCtxCheck = now;
  resolving = true;
  void resolveLesson()
    .then((found) => {
      if (found && found.lessonId !== ctx?.lessonId) {
        if (ctx) flush();
        startTracker(found);
      } else if (!found && ctx && !ctx.fromOwnLocation && extensionAlive()) {
        flush();
        ctx = null;
        tracker = null;
      }
    })
    .finally(() => {
      resolving = false;
    });
}

/** Feed the tracker one sample of the current video; returns whether it is paused. */
function sampleVideo(now: number): boolean {
  if (!tracker || !video) return true;
  follow(video);
  const paused = video.paused || video.ended;
  tracker.sample(
    {
      now,
      currentTime: video.currentTime,
      duration: video.duration,
      paused,
      playbackRate: video.playbackRate,
      visible: document.visibilityState === 'visible',
    },
    sanitizeIntervals(saved(ctx?.lessonId)?.intervals),
  );
  return paused;
}

function tick(): void {
  const now = Date.now();

  if (videoDirty || !video || !video.isConnected || now - lastResolve >= RESOLVE_MS) {
    videoDirty = false;
    lastResolve = now;
    // No anchor reset on a swap: a clone continuing at the same position keeps
    // counting, and a real jump is rejected by the tracker's seek check.
    video = pickVideo();
  }
  if (!video) return;

  checkLesson(now);
  if (stillOldVideo(now)) return;
  if (!tracker || !ctx) {
    dropOverlay();
    return;
  }

  wasPaused = sampleVideo(now);

  const m = meta();
  currentView = m ? mergeWatchRecords(saved(m.lessonId), tracker.toRecord(m, now), now) : null;
  // Before anything on screen, so that whatever goes wrong there cannot stop the saving. (abs: the clock can be set back.)
  if (Math.abs(now - lastFlush) >= (newsOf(tracker) === flushed ? QUIET_FLUSH_MS : FLUSH_MS)) flush();
  ensureOverlay();
  if (overlay && toldCutOff !== overlay && !extensionAlive()) (toldCutOff = overlay).cutOff();
  overlay?.tick(now);
}

function onStorageChanged(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
  if (area !== 'local') return;
  if (changes[STORAGE_KEYS.captures]) storedCaptures = { list: changes[STORAGE_KEYS.captures].newValue };
  if (changes[STORAGE_KEYS.watch]) {
    const { oldValue, newValue } = changes[STORAGE_KEYS.watch] as { oldValue?: WatchMap; newValue?: WatchMap };
    storedMap = newValue ?? {};
    putBackCovered(oldValue, storedMap);
  }
  if (changes[STORAGE_KEYS.state]) {
    const raw = changes[STORAGE_KEYS.state].newValue;
    // The app writes lc:state on every edit; parse at most every STATE_REFRESH_MS.
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => {
      // A momentarily unreadable copy must not silently reset the user's settings to defaults.
      appState = (raw ? readState(raw) : undefined) ?? (raw ? appState : undefined);
      overlay?.refreshContext();
    }, STATE_REFRESH_MS);
  }
}

/** Sample once more before persisting, so a pause or seek just before hiding/closing keeps its exact position. */
function sampleBeforeFlush(): void {
  try {
    if (video?.isConnected && !stillOldVideo(Date.now())) sampleVideo(Date.now());
  } catch {
    /* ignore */
  }
}

function onVisibility(): void {
  if (document.visibilityState === 'hidden') {
    sampleBeforeFlush();
    flush();
  }
}

function onPageHide(): void {
  overlay?.keepDraft();
  sampleBeforeFlush();
  flushNow();
}

function touchesVideo(nodes: NodeList): boolean {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const el = n as Element;
    if (el.nodeName === 'VIDEO' || el.getElementsByTagName('video').length > 0) return true;
  }
  return false;
}

function onMutations(records: MutationRecord[]): void {
  if (videoDirty) return;
  for (const r of records) {
    if (touchesVideo(r.addedNodes) || touchesVideo(r.removedNodes)) {
      videoDirty = true;
      return;
    }
  }
}

function init(): void {
  if (window.__lcLessonTracker) return;
  window.__lcLessonTracker = true;
  void loadStored();
  if (!STORE_EDITION) installTranscripts(send);
  try {
    chrome.storage.onChanged.addListener(onStorageChanged);
  } catch {
    return;
  }
  new MutationObserver(onMutations).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  setInterval(tick, SAMPLE_MS);
  // SPA navigation: the script may have first loaded on a section page, and the
  // video can vanish before tick() sees the new URL, so reset on every route change.
  let lastLesson: string | undefined;
  onRouteChange((route) => {
    const lessonId = route.kind === 'lesson' ? route.lessonId : undefined;
    if (lessonId !== lastLesson) {
      if (ctx?.fromOwnLocation && ctx.lessonId !== lessonId) {
        leaveLesson();
        dropOverlay();
      }
      lastLesson = lessonId;
      videoDirty = true;
    }
  });
  tick();
}

init();
