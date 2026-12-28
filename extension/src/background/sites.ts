/**
 * Background sites: keep the Moodle/Echo360 sign-ins warm (MSG_PREPARE_SITES) and refresh every
 * known Echo360 course page in the minimised helper window (MSG_ECHO_REFRESH), writing progress
 * and sign-in state to STORAGE_KEYS.syncStatus.
 *
 * - Existing Moodle/Echo360 tabs of the user are reused (read only: never reloaded, moved or closed).
 * - Only Echo360 section pages (or Moodle LTI pages that launch them) are opened, never lesson/video pages.
 * - Waiting is done by polling storage/tabs, which also keeps the MV3 worker alive while a job runs.
 */
// Relative core imports (not @core) so vitest resolves them without an alias.
import { STORAGE_KEYS, type EchoSectionSnapshot, type MoodleSnapshot, type SourceStatus, type SyncStatus } from '../../../core/src/types';
import { initialStatus, mergeSourceStatus, reduceSource, statusFromStore, SYNC_STATUS_LOCK, type MachineStatus } from '../../../core/src/syncstate';
import type { WorkspaceReply } from '@core/messages';
import { within } from '../../../core/src/limit';
import { STORE_EDITION } from '../../../core/src/edition';
import { addHelperTabs, appUrl, closeRefreshTab, openRefreshTab, readPrefs, readState, tidyHelper, withRegistry } from './workspace';
import { ownedTabIds } from './registry';
import { courseOfLinks, gatherRefreshTargets, undiscoveredLinks, type RefreshTarget } from './sections';
import { moodleSession, MOODLE_HOME } from './moodle-session';
import type { MoodleSessionReply } from '../../../core/src/messages';
import { classifySiteUrl, echoSectionIdFromUrl, isLoginUrl, refreshableUrl, type SiteKey } from './validate';

/** What the store copy answers here, whoever asks: it opens no pages by itself. */
export const NOT_BY_ITSELF: WorkspaceReply = { ok: true, skipped: true, reason: 'store' };

export { MOODLE_HOME };
export const ECHO_HOME = 'https://echo360.org.uk/';
const SITE_PATTERNS: Record<SiteKey, string[]> = {
  moodle: ['https://moodle.warwick.ac.uk/*'],
  echo: [
    'https://echo360.org.uk/*', 'https://*.echo360.org.uk/*', 'https://echo360.org/*', 'https://*.echo360.org/*',
    'https://echo360.org.au/*', 'https://*.echo360.org.au/*', 'https://echo360.com/*', 'https://*.echo360.com/*',
  ],
};

/** chrome.storage.local keys private to the worker (throttling bookkeeping, no user data). */
const META_KEY = 'lc:workspaceMeta';
interface Meta {
  preparedAt?: number;
  fullRefreshAt?: number;
  /** Refreshed page URL -> epoch ms, so the same page is not reopened within RECENT_MS. */
  recent?: Record<string, number>;
  /** When a read that was cut off was last started again. */
  resumedAt?: number;
}

export const PREPARE_EVERY_MS = 30 * 60_000;
export const FULL_REFRESH_EVERY_MS = 30 * 60_000;
const RECENT_MS = 10 * 60_000;
export const SECTION_TIMEOUT_MS = 30_000;
/** A page that is still loading after SECTION_TIMEOUT_MS gets this long: a browser with many tabs open can be slow. */
export const SLOW_PAGE_MS = 60_000;
/** Whatever happens, one page never holds up the rest for longer than this. */
export const PAGE_LIMIT_MS = SLOW_PAGE_MS + 20_000;
const SESSION_LIMIT_MS = 45_000;
/** A read that is cut off is started again at most this often. */
export const RESUME_EVERY_MS = 5 * 60_000;
/** A page that has finished loading with nothing on it for this long: ask whether Echo360 answers at all. */
export const NOTHING_YET_MS = 5_000;
const REACH_LIMIT_MS = 12_000;
const CONCURRENCY = 2;
const SETTLE_MS = 25_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

async function readMeta(): Promise<Meta> {
  const got = await chrome.storage.local.get(META_KEY);
  const m = got[META_KEY];
  return m && typeof m === 'object' ? (m as Meta) : {};
}
let metaChain: Promise<unknown> = Promise.resolve();
/** One at a time: two pages are read side by side. */
function patchMeta(fn: (m: Meta) => Meta): Promise<void> {
  const p = metaChain.then(async () => chrome.storage.local.set({ [META_KEY]: fn(await readMeta()) }));
  metaChain = p.catch(() => undefined);
  return p;
}

/* ------------------------------------ status ------------------------------------ */

let statusChain: Promise<unknown> = Promise.resolve();

/** Shares a Web Lock with the app's Moodle library sync, so the two read-merge-writes never interleave. */
function withStatusLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  return locks ? (locks.request(SYNC_STATUS_LOCK, fn) as Promise<T>) : fn();
}

/** Read-modify-write ONE source of lc:syncStatus (other writers' sources are kept). */
export function updateStatus(key: 'moodle' | 'echo', fn: (prev: MachineStatus) => MachineStatus | null): Promise<void> {
  const run = () =>
    withStatusLock(async () => {
      const got = await chrome.storage.local.get(STORAGE_KEYS.syncStatus);
      const cur = statusFromStore(got[STORAGE_KEYS.syncStatus]);
      const prev = { ...initialStatus(), ...(cur[key] as Partial<MachineStatus> | undefined) } as MachineStatus;
      const next = fn(prev);
      if (!next) return;
      await chrome.storage.local.set({ [STORAGE_KEYS.syncStatus]: mergeSourceStatus(cur, key, next as SourceStatus) });
    });
  const p = statusChain.then(run, run);
  statusChain = p.catch(() => undefined);
  return p;
}

const LABEL: Record<SiteKey, string> = { moodle: 'Moodle', echo: 'Echo360' };

/** Shown when a session has expired. It says what Warwick may ask for; it cannot see whether it did. */
export const signInAgain = (site: string): string =>
  `Sign in to ${site} again. Press Sign in, then come back. Warwick may ask for your usual second step (your authenticator).`;

/** Record a sign-in check. Signed in only clears an earlier "signed out"; it never claims a sync happened. */
function recordSignIn(site: SiteKey, outcome: 'signed-in' | 'signed-out' | 'unknown'): Promise<void> {
  const now = Date.now();
  return updateStatus(site, (prev) => {
    if (outcome === 'signed-out') {
      return reduceSource(prev, { type: 'signedOut', now, detail: signInAgain(LABEL[site]) }, site);
    }
    if (outcome === 'signed-in') {
      return prev.state === 'signed-out' ? { ...prev, state: 'idle', at: new Date(now).toISOString(), message: `Signed in to ${LABEL[site]}.`, hint: undefined } : null;
    }
    return online() ? null : reduceSource(prev, { type: 'offline', now }, site);
  });
}

/**
 * Moodle session warm-up (MSG_MOODLE_SESSION) plus the status bookkeeping: signed-in clears an earlier
 * "signed out"; signed-out is only recorded when the helper tab really sat on a sign-in page.
 */
export async function ensureMoodleSession(interactive: boolean): Promise<MoodleSessionReply> {
  const r = await moodleSession(interactive);
  if (r.state === 'signed-in') await recordSignIn('moodle', 'signed-in').catch(() => undefined);
  else if (r.state === 'signed-out') await recordSignIn('moodle', 'signed-out').catch(() => undefined);
  return r;
}

/* --------------------------------- tab settling --------------------------------- */

/**
 * Wait for a helper tab to finish its redirects and say where it ended:
 * signed-in (on the site, not a login page), signed-out (stuck on a sign-in page), or unknown.
 */
export async function settleTab(tabId: number, site: SiteKey, timeoutMs = SETTLE_MS): Promise<'signed-in' | 'signed-out' | 'unknown'> {
  const end = Date.now() + timeoutMs;
  let loginSince: number | undefined;
  let last: 'signed-in' | 'signed-out' | 'unknown' = 'unknown';
  while (Date.now() < end) {
    await sleep(500);
    const tab = await chrome.tabs.get(tabId).catch(() => undefined);
    if (!tab) return last;
    if (tab.status !== 'complete') continue;
    last = classifySiteUrl(tab.url, site);
    if (last === 'signed-in') {
      await sleep(1500); // a script redirect to the sign-in page would happen now
      const again = await chrome.tabs.get(tabId).catch(() => undefined);
      return again ? classifySiteUrl(again.url, site) : last;
    }
    if (last === 'signed-out') {
      // SSO often bounces straight back when the Windows session is signed in; give it a few seconds.
      loginSince ??= Date.now();
      if (Date.now() - loginSince > 8000) return last;
    } else loginSince = undefined;
  }
  return last;
}

/* --------------------------------- prepare sites --------------------------------- */

let preparing: Promise<WorkspaceReply> | null = null;

/** Keep Moodle and Echo360 signed in with as little visible clutter as possible. */
export function prepareSites(force = false): Promise<WorkspaceReply> {
  if (STORE_EDITION) return Promise.resolve(NOT_BY_ITSELF);
  if (preparing && !force) return preparing;
  // A forced check ("Check sign-in") runs after any check already under way, so its answer is fresh.
  const after = preparing ? preparing.then(() => undefined, () => undefined) : Promise.resolve();
  const p: Promise<WorkspaceReply> = after.then(() => doPrepare(force)).finally(() => {
    if (preparing === p) preparing = null;
  });
  preparing = p;
  return p;
}

/** Point our own helper tab back at the site's home page and wait until the new load has started. */
async function revisit(tabId: number, url: string): Promise<void> {
  const ok = await chrome.tabs.update(tabId, { url }).then(() => true, () => false);
  const end = Date.now() + 3000;
  while (ok && Date.now() < end) {
    const t = await chrome.tabs.get(tabId).catch(() => undefined);
    if (!t || t.status !== 'complete' || t.pendingUrl) return;
    await sleep(100);
  }
}

async function doPrepare(force: boolean): Promise<WorkspaceReply> {
  if (!force) {
    const prefs = await readPrefs();
    if (!prefs.desktop.prepareSitesOnLaunch) return { ok: true, skipped: true, reason: 'off' };
    const meta = await readMeta();
    if (meta.preparedAt && Date.now() - meta.preparedAt < PREPARE_EVERY_MS) return { ok: true, skipped: true, reason: 'recent' };
  }
  await patchMeta((m) => ({ ...m, preparedAt: Date.now() }));

  const urls: Record<SiteKey, string> = { moodle: MOODLE_HOME, echo: ECHO_HOME };
  // Decide per site: our helper tab (re-check), the user's own tab (read its URL only), or open one.
  const plan = await withRegistry(async (reg) => {
    const out: Partial<Record<SiteKey, { tabId?: number; userUrl?: string; reload?: boolean }>> = {};
    const owned = ownedTabIds(reg);
    const need: { purpose: SiteKey; url: string }[] = [];
    let helperHidden = true;
    if (reg.helper) helperHidden = (await chrome.windows.get(reg.helper.windowId).catch(() => undefined))?.state === 'minimized';
    for (const site of ['moodle', 'echo'] as SiteKey[]) {
      const mine = reg.tabs[site];
      if (mine) {
        // Revisit the home page only while the helper is minimised, so a page the user is reading is
        // never reloaded; otherwise just read where the tab is.
        out[site] = { tabId: mine.tabId, reload: helperHidden };
        continue;
      }
      const theirs = (await chrome.tabs.query({ url: SITE_PATTERNS[site] })).find((t) => t.id !== undefined && !owned.has(t.id));
      if (theirs) {
        out[site] = { userUrl: theirs.url };
        continue;
      }
      need.push({ purpose: site, url: urls[site] });
    }
    if (need.length) {
      await addHelperTabs(reg, need);
      for (const n of need) out[n.purpose] = { tabId: reg.tabs[n.purpose]?.tabId };
    }
    return out;
  });

  const results = await Promise.all(
    (['moodle', 'echo'] as SiteKey[]).map(async (site) => {
      const p = plan[site];
      if (!p) return 'unknown' as const;
      if (p.tabId === undefined) return classifySiteUrl(p.userUrl, site);
      if (p.reload) await revisit(p.tabId, urls[site]);
      return settleTab(p.tabId, site);
    }),
  );
  await recordSignIn('moodle', results[0]);
  await recordSignIn('echo', results[1]);
  return { ok: true, reason: `moodle:${results[0]},echo:${results[1]}` };
}

/* --------------------------------- Echo refresh --------------------------------- */

type Outcome = 'ok' | 'signed-out' | 'failed' | 'unreachable';

/**
 * When each Echo360 section was last parsed, from storage change events. The section content
 * script stamps lc:diagnostics.section on every parse (even when nothing changed), but that key is
 * shared, so with two tabs loading at once one stamp can overwrite the other between polls; the
 * change events still see both.
 */
const parsedAt = new Map<string, number>();

function noteParse(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
  if (area !== 'local') return;
  const now = Date.now();
  const diag = (changes[STORAGE_KEYS.diagnostics]?.newValue as { section?: { url?: unknown } } | undefined)?.section;
  const id = diag ? echoSectionIdFromUrl(String(diag.url ?? '')) : undefined;
  if (id) parsedAt.set(id, now);
  const next = (changes[STORAGE_KEYS.echoSections]?.newValue ?? {}) as Record<string, EchoSectionSnapshot | undefined>;
  const prev = (changes[STORAGE_KEYS.echoSections]?.oldValue ?? {}) as Record<string, EchoSectionSnapshot | undefined>;
  for (const [key, snap] of Object.entries(next)) {
    if (snap && snap.scrapedAt !== prev[key]?.scrapedAt) parsedAt.set(String(snap.sectionId ?? key).toLowerCase(), now);
  }
}

/** Section ids each helper tab has reported (MSG_SECTION_SEEN), and the Moodle course whose link opened it. */
const tabSeen = new Map<number, Set<string>>();
const tabCourse = new Map<number, number>();
let courseMapChain: Promise<unknown> = Promise.resolve();

/** Service worker only: lc:echoCourseMap[sectionId] = courseId. */
export function recordCourseMap(sectionId: string, courseId: number): Promise<void> {
  const run = async () => {
    const got = await chrome.storage.local.get(STORAGE_KEYS.echoCourseMap);
    const cur = (got[STORAGE_KEYS.echoCourseMap] && typeof got[STORAGE_KEYS.echoCourseMap] === 'object' ? got[STORAGE_KEYS.echoCourseMap] : {}) as Record<string, number>;
    const id = sectionId.toLowerCase();
    if (cur[id] === courseId) return;
    await chrome.storage.local.set({ [STORAGE_KEYS.echoCourseMap]: { ...cur, [id]: courseId } });
  };
  const p = courseMapChain.then(run, run);
  courseMapChain = p.catch(() => undefined);
  return p;
}

/** A section content script reported a parse from this tab. */
export function onSectionSeen(tabId: number, sectionId: string): void {
  const id = sectionId.toLowerCase();
  let set = tabSeen.get(tabId);
  if (!set) tabSeen.set(tabId, (set = new Set()));
  set.add(id);
  const course = tabCourse.get(tabId);
  if (course !== undefined) void recordCourseMap(id, course).catch(() => undefined);
}

interface Job {
  /** Set once the workers have drained the queue; later requests start a new job. */
  closed: boolean;
  queue: RefreshTarget[];
  seen: Set<string>;
  total: number;
  done: number;
  failed: number;
  signedOut: boolean;
  unreachable: boolean;
  succeeded: string[];
}

let job: Job | null = null;
let jobDone: Promise<void> | null = null;
/** Section ids being refreshed directly right now (so an LTI page is not credited with their parse). */
const inFlight = new Set<string>();

async function readEcho(): Promise<{ sections: Record<string, EchoSectionSnapshot>; diag?: { url?: string; scrapedAt?: string } }> {
  const got = await chrome.storage.local.get([STORAGE_KEYS.echoSections, STORAGE_KEYS.diagnostics]);
  const sections = got[STORAGE_KEYS.echoSections];
  const diag = got[STORAGE_KEYS.diagnostics]?.section;
  return { sections: sections && typeof sections === 'object' ? sections : {}, diag: diag && typeof diag === 'object' ? diag : undefined };
}

const t = (iso: unknown) => (typeof iso === 'string' ? Date.parse(iso) : NaN);

/**
 * Does Echo360 answer this computer at all? Asks for its front page without signing in, twice. Extensions cannot see
 * the browser's own "can't reach this page", so this is how that is told apart from a page that opened and said no.
 */
async function echoReachable(): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    if (i) await sleep(1000);
    const answered = await fetch(ECHO_HOME, { method: 'HEAD', credentials: 'omit', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(REACH_LIMIT_MS) }).then(() => true, () => false);
    if (answered) return true;
  }
  return false;
}

/** Open one page in the helper window and wait until the section content script has parsed it. */
async function refreshOnce(target: RefreshTarget): Promise<Outcome | 'too-slow'> {
  const before = await readEcho();
  const startedAt = Date.now() - 1000; // clock granularity slack
  const ref = await openRefreshTab(target.url);
  if (target.courseId !== undefined) {
    tabCourse.set(ref.tabId, target.courseId);
    for (const sid of tabSeen.get(ref.tabId) ?? []) void recordCourseMap(sid, target.courseId).catch(() => undefined);
  }
  let lastTab: chrome.tabs.Tab | undefined;
  let loginSince: number | undefined;
  let asked = false;
  try {
    const opened = Date.now();
    while (Date.now() - opened < SLOW_PAGE_MS) {
      await sleep(1000);
      const now = await readEcho();
      // Per-tab signal: a section content script in THIS tab (or its LTI iframe) parsed a section.
      const seen = tabSeen.get(ref.tabId);
      if (seen && seen.size && (!target.sectionId || seen.has(target.sectionId))) return 'ok';
      if (target.sectionId) {
        if ((parsedAt.get(target.sectionId) ?? 0) >= startedAt) return 'ok';
        const snap = now.sections[target.sectionId];
        if (snap && snap.scrapedAt !== before.sections[target.sectionId]?.scrapedAt && t(snap.scrapedAt) >= startedAt) return 'ok';
        // The content script stamps diagnostics on every parse, even when nothing changed.
        if (now.diag && String(now.diag.url ?? '').toLowerCase().includes(target.sectionId) && t(now.diag.scrapedAt) >= startedAt) return 'ok';
      } else {
        const mine = (id: string | undefined) => !!id && !inFlight.has(id);
        for (const [id, at] of parsedAt) if (at >= startedAt && mine(id)) return 'ok';
        const changed = Object.values(now.sections).some((s) => s && mine(s.sectionId) && t(s.scrapedAt) >= startedAt && s.scrapedAt !== before.sections[s.sectionId]?.scrapedAt);
        if (changed || (now.diag && t(now.diag.scrapedAt) >= startedAt && mine(echoSectionIdFromUrl(now.diag.url)))) return 'ok';
      }
      lastTab = await chrome.tabs.get(ref.tabId).catch(() => undefined);
      if (!lastTab) return 'failed'; // closed by the user
      if (lastTab.status === 'complete' && !asked && Date.now() - opened >= NOTHING_YET_MS) {
        asked = true; // finished loading and there is nothing on it
        if (!(await echoReachable())) return 'unreachable';
      }
      if (lastTab.status === 'complete' && Date.now() - opened >= SECTION_TIMEOUT_MS) return 'failed';
      if (lastTab.status === 'complete' && isLoginUrl(lastTab.url)) {
        loginSince ??= Date.now();
        if (Date.now() - loginSince > 8000) return 'signed-out';
      } else loginSince = undefined;
    }
    // No parse seen: an error page, a page that never finished, or a section the user cannot open.
    // (A loaded tab is not proof: Chromium keeps the section URL on its own error pages.)
    return 'too-slow';
  } finally {
    tabSeen.delete(ref.tabId);
    tabCourse.delete(ref.tabId);
    await closeRefreshTab(ref);
  }
}

async function refreshTarget(target: RefreshTarget): Promise<Outcome> {
  // A browser call that never answers must not stop the other pages, or leave "Reading Echo360" on screen for good.
  const once = () => within(refreshOnce(target), PAGE_LIMIT_MS, 'too-slow' as const);
  const attempt = async (): Promise<Outcome> => {
    let r = await once();
    if (r === 'failed') r = await once(); // one retry
    return r === 'too-slow' ? 'failed' : r;
  };
  if (target.sectionId) {
    const id = target.sectionId;
    inFlight.add(id);
    return attempt().finally(() => inFlight.delete(id));
  }
  return attempt();
}

async function setProgress(j: Job): Promise<void> {
  const now = Date.now();
  await updateStatus('echo', (prev) => reduceSource(prev, { type: 'progress', now, done: j.done, total: j.total }, 'echo'));
}

async function worker(j: Job): Promise<void> {
  while (j.queue.length && !j.signedOut && !j.unreachable) {
    const target = j.queue.shift()!;
    const r = await refreshTarget(target);
    if (r === 'signed-out') j.signedOut = true;
    if (r === 'unreachable') j.unreachable = true;
    if (r === 'failed') j.failed++;
    if (r === 'ok') {
      j.succeeded.push(target.url);
      const at = Date.now(); // noted straight away, so a read that is cut off carries on from here
      await patchMeta((m) => ({ ...m, recent: { ...m.recent, [target.url]: at } })).catch(() => undefined);
    }
    j.done++;
    await setProgress(j);
  }
}

async function runJob(j: Job, full: boolean): Promise<void> {
  const now = Date.now();
  await updateStatus('echo', (prev) => reduceSource(prev, { type: 'start', now }, 'echo'));
  await setProgress(j);
  // LTI launches authenticate Echo360 through Moodle: make sure the Moodle session is warm first.
  if (j.queue.some((x) => !x.sectionId)) {
    const s = await within(ensureMoodleSession(false).catch(() => undefined), SESSION_LIMIT_MS, undefined);
    if (s?.state === 'signed-out') {
      const dropped = j.queue.filter((x) => !x.sectionId);
      j.queue = j.queue.filter((x) => x.sectionId);
      j.failed += dropped.length;
      j.done += dropped.length;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(j)));
  j.closed = true; // synchronously after draining: nothing can be queued into a finished job
  const end = Date.now();
  await patchMeta((m) => {
    const recent: Record<string, number> = {};
    for (const [u, at] of Object.entries(m.recent ?? {})) if (end - at < RECENT_MS) recent[u] = at;
    for (const u of j.succeeded) recent[u] = end;
    return { ...m, recent, ...(full && !j.unreachable ? { fullRefreshAt: end } : {}) };
  });
  await updateStatus('echo', (prev) => {
    if (j.signedOut) return reduceSource(prev, { type: 'signedOut', now: end, detail: signInAgain('Echo360') }, 'echo');
    if (j.unreachable) return reduceSource(prev, { type: 'unreachable', now: end }, 'echo');
    if (j.total > 0 && j.failed === j.total) return reduceSource(prev, { type: 'error', now: end, detail: `none of ${j.total} Echo360 course pages loaded` }, 'echo');
    const ok = reduceSource(prev, { type: 'success', now: end }, 'echo');
    return j.failed ? { ...ok, message: `Updated ${j.total - j.failed} of ${j.total} Echo360 courses. ${j.failed} did not load; they will be retried next time.` } : { ...ok, message: `Echo360 is up to date (${j.total} ${j.total === 1 ? 'course' : 'courses'} checked).` };
  });
  await tidyHelper().catch(() => undefined);
}

/**
 * Refresh Echo360 course pages. Without `sectionUrls`: every known section (throttled to once per
 * 30 min unless forced). With `sectionUrls`: just those (e.g. newly found Moodle EchoVideo links).
 * Requests that arrive while a job runs are added to it.
 */
export async function echoRefresh(sectionUrls: string[] | undefined, force = false): Promise<WorkspaceReply & { total?: number; queued?: boolean }> {
  if (STORE_EDITION) return NOT_BY_ITSELF;
  const meta = await readMeta();
  const now = Date.now();
  const full = !sectionUrls;
  let targets: RefreshTarget[];
  if (sectionUrls) {
    const seen = new Set<string>();
    targets = [];
    const links = courseOfLinks((await chrome.storage.local.get(STORAGE_KEYS.moodle))[STORAGE_KEYS.moodle] as MoodleSnapshot | undefined);
    for (const raw of sectionUrls.slice(0, 200)) {
      const url = refreshableUrl(raw);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const courseId = links.get(url);
      targets.push({ url, sectionId: echoSectionIdFromUrl(url), ...(courseId !== undefined ? { courseId } : {}) });
    }
  } else {
    if (!force && meta.fullRefreshAt && now - meta.fullRefreshAt < FULL_REFRESH_EVERY_MS) return { ok: true, skipped: true, reason: 'recent' };
    const [state, got] = await Promise.all([readState(), chrome.storage.local.get([STORAGE_KEYS.echoSections, STORAGE_KEYS.moodle, STORAGE_KEYS.echoCourseMap])]);
    targets = gatherRefreshTargets(state, got[STORAGE_KEYS.echoSections], got[STORAGE_KEYS.moodle] as MoodleSnapshot | undefined, got[STORAGE_KEYS.echoCourseMap]);
  }
  if (!force) targets = targets.filter((x) => !(meta.recent?.[x.url] && now - meta.recent[x.url] < RECENT_MS));
  if (!targets.length) return { ok: true, skipped: true, reason: 'nothing-to-do', total: 0 };

  if (!force) {
    const got = await chrome.storage.local.get(STORAGE_KEYS.syncStatus);
    const echo = (got[STORAGE_KEYS.syncStatus] as SyncStatus | undefined)?.echo;
    if (echo?.state === 'signed-out') return { ok: false, reason: 'signed-out' };
    if (echo?.unreachable && !(await echoReachable())) {
      const at = Date.now();
      await updateStatus('echo', (prev) => (prev.unreachable ? reduceSource(prev, { type: 'unreachable', now: at }, 'echo') : null));
      return { ok: false, reason: 'unreachable' };
    }
  }

  if (job && !job.closed) {
    let added = 0;
    for (const x of targets) {
      if (job.seen.has(x.url)) continue;
      job.seen.add(x.url);
      job.queue.push(x);
      added++;
    }
    job.total += added;
    return { ok: true, queued: true, total: job.total };
  }
  const j: Job = { closed: false, queue: [...targets], seen: new Set(targets.map((x) => x.url)), total: targets.length, done: 0, failed: 0, signedOut: false, unreachable: false, succeeded: [] };
  job = j;
  jobDone = runJob(j, full)
    .catch(async (e) => {
      const at = Date.now();
      await updateStatus('echo', (prev) => reduceSource(prev, { type: 'error', now: at, detail: e instanceof Error ? e.message : 'unexpected error' }, 'echo'));
    })
    .finally(() => {
      if (job === j) {
        job = null;
        jobDone = null;
      }
    });
  return { ok: true, total: j.total };
}

/**
 * The browser can stop this worker in the middle of a read (asleep, out of memory, switched off). Its progress stays
 * saved as "reading 0 of 5" with nothing doing it, which also greys out the sync button. Clear that, and while Catch-up
 * is open carry on with the read. Pages that were already read are left out by echoRefresh.
 */
export async function resumeCutOff(): Promise<boolean> {
  if (job) return false;
  let was = false;
  await updateStatus('echo', (prev) => {
    was = !job && prev.state === 'syncing';
    return was ? { ...prev, state: 'idle', progress: undefined, message: 'Reading Echo360 was cut off.', hint: 'Press Sync now.' } : null;
  });
  if (!was) return false;
  const { resumedAt } = await readMeta();
  if (resumedAt && Date.now() - resumedAt < RESUME_EVERY_MS) return false;
  if (!(await chrome.tabs.query({ url: `${appUrl()}*` })).length) return false; // the app reads again when it is opened
  await patchMeta((m) => ({ ...m, resumedAt: Date.now() }));
  return (await echoRefresh(undefined, false)).ok;
}

/** For tests/diagnostics: resolves when the current refresh (if any) has finished. */
export function echoRefreshIdle(): Promise<void> {
  return jobDone ?? Promise.resolve();
}

/**
 * When a managed helper tab or a refresh tab lands on the site after the user signed in, clear the
 * "signed out" state (the app shows it as a Sign in prompt).
 */
export function installSignInWatcher(): void {
  if (!STORE_EDITION) {
    chrome.storage.onChanged.addListener(noteParse);
    installDiscoveryWatcher();
  }
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status !== 'complete' || !tab.url) return;
    const site: SiteKey | undefined = classifySiteUrl(tab.url, 'moodle') === 'signed-in' ? 'moodle' : classifySiteUrl(tab.url, 'echo') === 'signed-in' ? 'echo' : undefined;
    if (!site) return;
    void (async () => {
      const got = await chrome.storage.local.get(STORAGE_KEYS.syncStatus);
      if ((got[STORAGE_KEYS.syncStatus] as SyncStatus | undefined)?.[site]?.state !== 'signed-out') return;
      const owned = await withRegistry(async (reg) => ownedTabIds(reg).has(tabId));
      if (owned) await recordSignIn(site, 'signed-in');
    })().catch(() => undefined);
  });
}

/**
 * After a Moodle sync stores courses with Echo360 links whose sections have not been discovered yet
 * (no lc:echoCourseMap entry for the course), open those links automatically in the helper window.
 */
let discoverTimer: ReturnType<typeof setTimeout> | undefined;

function installDiscoveryWatcher(): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEYS.moodle]?.newValue) return;
    if (discoverTimer) clearTimeout(discoverTimer);
    discoverTimer = setTimeout(() => {
      discoverTimer = undefined;
      void (async () => {
        const got = await chrome.storage.local.get([STORAGE_KEYS.moodle, STORAGE_KEYS.echoCourseMap]);
        const links = undiscoveredLinks(got[STORAGE_KEYS.moodle], got[STORAGE_KEYS.echoCourseMap]);
        if (links.length) await echoRefresh(links, false);
      })().catch(() => undefined);
    }, 4000);
  });
}
