/**
 * Content script for Echo360 lesson playback pages (/lesson/<id>/classroom).
 * Runs in every frame (ISOLATED world, so video.playbackRate is the native
 * value even though the speed-control injector patches the page world).
 *
 * Only a frame that actually contains a <video> records. Each second it samples
 * the active video into a WatchTracker; every 10 s, and when the page is hidden
 * or unloaded, it merges its record into chrome.storage.local[STORAGE_KEYS.watch].
 * It also shows a small pointer-transparent status chip bottom-left.
 */
import { STORAGE_KEYS } from '@core';
import type { EchoWatchRecord } from '@core';
import { getTabUrl } from '../lib/messages';
import {
  WatchTracker,
  lessonIdFromUrl,
  mergeWatchRecords,
  sectionIdFromUrl,
  statusText,
  type WatchMeta,
} from './watch-tracker';
import { onRouteChange } from './route';

const SAMPLE_MS = 1000;
const FLUSH_MS = 10_000;
const RESOLVE_MS = 2000;
const TAB_URL_RECHECK_MS = 15_000;
const IDLE_FADE_MS = 4000;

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

let storedMap: WatchMap = {};
let lastFlush = 0;
let flushChain: Promise<void> = Promise.resolve();

let sampleTimer: ReturnType<typeof setInterval> | undefined;
let observer: MutationObserver | null = null;
let stopped = false;
let stopRoute: (() => void) | null = null;

let chipHost: HTMLDivElement | null = null;
let chipEl: HTMLDivElement | null = null;
let lastActivity = Date.now();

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
  if (metaCache && metaCache.m.lessonId === ctx.lessonId && now - metaCache.at < META_TTL_MS) return metaCache.m;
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
    const got = await chrome.storage.local.get(STORAGE_KEYS.watch);
    storedMap = (got[STORAGE_KEYS.watch] as WatchMap | undefined) ?? {};
  } catch {
    /* context invalidated */
  }
}

/** Read-modify-write with a fresh read; flushes from this frame are serialized. */
function flush(): void {
  lastFlush = Date.now();
  const m = meta();
  if (!m || !tracker || !tracker.hasData || !extensionAlive()) return;
  const record = tracker.toRecord(m, Date.now());
  flushChain = flushChain
    .then(async () => {
      const got = await chrome.storage.local.get(STORAGE_KEYS.watch);
      const map = (got[STORAGE_KEYS.watch] as WatchMap | undefined) ?? {};
      const merged = mergeWatchRecords(map[m.lessonId], record, Date.now());
      const next = { ...map, [m.lessonId]: merged };
      await chrome.storage.local.set({ [STORAGE_KEYS.watch]: next });
      storedMap = next;
    })
    .catch(() => {
      if (!extensionAlive()) stop();
    });
}

/**
 * On pagehide there may be no time for an async read, so merge into the cached
 * map (kept fresh by storage.onChanged) and dispatch the write immediately.
 */
function flushNow(): void {
  lastFlush = Date.now();
  const m = meta();
  if (!m || !tracker || !tracker.hasData || !extensionAlive()) return;
  try {
    const merged = mergeWatchRecords(storedMap[m.lessonId], tracker.toRecord(m, Date.now()), Date.now());
    storedMap = { ...storedMap, [m.lessonId]: merged };
    void chrome.storage.local.set({ [STORAGE_KEYS.watch]: storedMap }).catch(() => undefined);
  } catch {
    /* context invalidated */
  }
}

/* ------------------------------------------------------------------ */
/* Status chip                                                         */
/* ------------------------------------------------------------------ */

function ensureChip(): void {
  if (chipHost?.isConnected) return;
  const host = document.createElement('div');
  host.setAttribute('data-lc-watch-chip', '');
  host.style.cssText =
    'all:initial;position:fixed;left:12px;bottom:12px;z-index:2147483646;pointer-events:none;';
  const root = host.attachShadow({ mode: 'open' });
  const chip = document.createElement('div');
  chip.style.cssText = [
    'pointer-events:none',
    'user-select:none',
    'box-sizing:border-box',
    'font:500 11px/16px Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
    'font-variant-numeric:tabular-nums',
    'letter-spacing:0.01em',
    'color:#A4AAB6',
    'background:rgba(17,19,24,0.85)',
    'border:1px solid #22262F',
    'border-radius:999px',
    'padding:3px 10px',
    'white-space:nowrap',
    'opacity:1',
    'transition:opacity 400ms ease',
  ].join(';');
  root.appendChild(chip);
  (document.body ?? document.documentElement).appendChild(host);
  chipHost = host;
  chipEl = chip;
}

function isFullscreen(): boolean {
  const d = document as Document & { webkitFullscreenElement?: Element | null };
  return !!(document.fullscreenElement || d.webkitFullscreenElement);
}

function renderChip(now: number): void {
  const m = meta();
  if (!tracker || !m || !video) {
    if (chipHost) chipHost.style.display = 'none';
    return;
  }
  ensureChip();
  if (!chipHost || !chipEl) return;
  const view = mergeWatchRecords(storedMap[m.lessonId], tracker.toRecord(m, now), now);
  const text = statusText(view);
  if (chipEl.textContent !== text) chipEl.textContent = text;
  chipHost.style.display = isFullscreen() ? 'none' : 'block';
  chipEl.style.opacity = now - lastActivity > IDLE_FADE_MS ? '0.4' : '1';
}

function markActivity(): void {
  lastActivity = Date.now();
  if (chipEl && chipEl.style.opacity !== '1') chipEl.style.opacity = '1';
}

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */

let trackerCount = 0;

function startTracker(next: LessonCtx): void {
  ctx = next;
  // Unique per tracker, so SPA navigation A -> B -> A never reuses a session key.
  tracker = new WatchTracker({ sessionId: `${pageSessionId}${(trackerCount++).toString(36)}` });
  lastFlush = Date.now();
}

function checkLesson(now: number): void {
  if (resolving) return;
  const own = lessonIdFromUrl(location.href);
  if (ctx?.fromOwnLocation && own === ctx.lessonId) return;
  if (ctx?.fromOwnLocation) {
    // SPA navigation to another lesson (or away): flush the old one first.
    flush();
    ctx = null;
    tracker = null;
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
      if (stopped) return;
      if (found && found.lessonId !== ctx?.lessonId) {
        if (ctx) flush();
        startTracker(found);
      } else if (!found && ctx && !ctx.fromOwnLocation) {
        flush();
        ctx = null;
        tracker = null;
      }
    })
    .finally(() => {
      resolving = false;
    });
}

function tick(): void {
  if (stopped) return;
  if (!extensionAlive()) {
    stop();
    return;
  }
  const now = Date.now();

  if (videoDirty || !video || !video.isConnected || now - lastResolve >= RESOLVE_MS) {
    videoDirty = false;
    lastResolve = now;
    // No anchor reset on a swap: a clone continuing at the same position keeps
    // counting, and a real jump is rejected by the tracker's seek check.
    video = pickVideo();
  }
  if (!video) {
    renderChip(now);
    return;
  }

  checkLesson(now);
  if (!tracker) {
    renderChip(now);
    return;
  }

  const paused = video.paused || video.ended;
  if (wasPaused !== undefined && paused !== wasPaused) markActivity();
  wasPaused = paused;

  tracker.sample({
    now,
    currentTime: video.currentTime,
    duration: video.duration,
    paused,
    playbackRate: video.playbackRate,
    visible: document.visibilityState === 'visible',
  });

  renderChip(now);
  if (now - lastFlush >= FLUSH_MS) flush();
}

function onStorageChanged(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
  if (area !== 'local' || !changes[STORAGE_KEYS.watch]) return;
  storedMap = (changes[STORAGE_KEYS.watch].newValue as WatchMap | undefined) ?? {};
}

function onVisibility(): void {
  if (document.visibilityState === 'hidden') flush();
  else markActivity();
}

function onPageHide(): void {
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

function stop(): void {
  if (stopped) return;
  stopped = true;
  if (sampleTimer !== undefined) clearInterval(sampleTimer);
  stopRoute?.();
  observer?.disconnect();
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('pagehide', onPageHide);
  document.removeEventListener('fullscreenchange', onFullscreen);
  window.removeEventListener('mousemove', markActivity);
  window.removeEventListener('keydown', markActivity);
  try {
    chrome.storage.onChanged.removeListener(onStorageChanged);
  } catch {
    /* ignore */
  }
  chipHost?.remove();
  chipHost = null;
  chipEl = null;
}

function onFullscreen(): void {
  if (chipHost) chipHost.style.display = isFullscreen() ? 'none' : chipHost.style.display;
  if (!isFullscreen()) renderChip(Date.now());
}

function init(): void {
  if (window.__lcLessonTracker) return;
  window.__lcLessonTracker = true;
  void loadStored();
  try {
    chrome.storage.onChanged.addListener(onStorageChanged);
  } catch {
    return;
  }
  observer = new MutationObserver(onMutations);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('fullscreenchange', onFullscreen);
  window.addEventListener('mousemove', markActivity, { passive: true });
  window.addEventListener('keydown', markActivity, { passive: true });
  sampleTimer = setInterval(tick, SAMPLE_MS);
  // SPA navigation: the script may have first loaded on a section page, and the
  // video can vanish before tick() sees the new URL, so reset on every route change.
  let lastLesson: string | undefined;
  stopRoute = onRouteChange((route) => {
    const lessonId = route.kind === 'lesson' ? route.lessonId : undefined;
    if (lessonId !== lastLesson) {
      if (ctx?.fromOwnLocation && ctx.lessonId !== lessonId) {
        flush();
        ctx = null;
        tracker = null;
        metaCache = null;
        wasPaused = undefined;
      }
      lastLesson = lessonId;
      videoDirty = true;
    }
  });
  tick();
}

init();
