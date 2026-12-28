/**
 * MSG_MOODLE_SESSION: make sure the browser holds a live Moodle session by loading Moodle in the
 * managed helper tab. A real navigation renews an expired Moodle session by bouncing through Warwick
 * single sign-on and back, which fetch() from the app page cannot do.
 *
 *  signed-in  = the tab ends on moodle.warwick.ac.uk (not /login/) and the Moodle content script answers a ping;
 *  signed-out = the tab stays on a sign-on / login URL for > 8 s after the load completes;
 *  interactive: the helper window is shown (normal, focused) so the user signs in themselves; we keep
 *               watching and tidy it away once a signed-in Moodle page appears.
 * Never reads, stores or fills credentials: only tab URLs are looked at.
 */
import type { MoodleSessionReply } from '../../../core/src/messages';
import { MSG_MOODLE_PING } from '../moodle/proxy';
import { hideHelper, openMoodleHelper, showHelperForUser } from './workspace';
import { classifySiteUrl } from './validate';
import { within } from '../../../core/src/limit';
import { STORE_EDITION } from '../../../core/src/edition';

export const MOODLE_HOME = 'https://moodle.warwick.ac.uk/my/';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const SESSION_FRESH_MS = 10_000;
const SETTLE_MS = 30_000;
const LOGIN_GRACE_MS = 8_000;
const INTERACTIVE_MS = 5 * 60_000;
const PING_MS = 3_000;

type Ref = { tabId: number; windowId: number };
type Tab = { url?: string; status?: string };

export interface SessionDeps {
  open(): Promise<Ref & { hidden: boolean }>;
  getTab(tabId: number): Promise<Tab | undefined>;
  ping(tabId: number): Promise<boolean>;
  show(ref: Ref): Promise<void>;
  hide(ref: Ref): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
  online(): boolean;
}

/** Poll the tab until it is signed in, or has sat on a sign-in page for `graceMs`, or `limitMs` ran out. */
async function watch(d: SessionDeps, ref: Ref, limitMs: number, graceMs: number, stopOnLogin: boolean): Promise<'signed-in' | 'signed-out' | 'gone' | 'unknown'> {
  const end = d.now() + limitMs;
  let loginSince: number | undefined;
  while (d.now() < end) {
    await d.sleep(500);
    const tab = await d.getTab(ref.tabId);
    if (!tab) return 'gone';
    if (tab.status !== 'complete') continue;
    // The store copy sees an address only on a site it was allowed onto. Not seeing one means a sign-in page elsewhere.
    const c = STORE_EDITION && !tab.url ? 'signed-out' : classifySiteUrl(tab.url, 'moodle');
    if (c === 'signed-in') {
      await d.sleep(1200); // a script redirect to sign-in would happen now
      const again = await d.getTab(ref.tabId);
      if (!again) return 'gone';
      if (classifySiteUrl(again.url, 'moodle') === 'signed-in' && (await d.ping(ref.tabId))) return 'signed-in';
      continue;
    }
    if (c === 'signed-out') {
      loginSince ??= d.now();
      if (stopOnLogin && d.now() - loginSince > graceMs) return 'signed-out';
    } else loginSince = undefined;
  }
  return 'unknown';
}

/** All browser access is injected, so this is unit tested. */
export async function moodleSessionCore(interactive: boolean, d: SessionDeps): Promise<MoodleSessionReply> {
  if (!d.online()) return { ok: false, state: 'offline' };
  let ref: Ref & { hidden: boolean };
  try {
    ref = await d.open();
  } catch {
    return { ok: false, state: 'error', detail: 'could not open the background tab' };
  }
  const first = await watch(d, ref, SETTLE_MS, LOGIN_GRACE_MS, true);
  if (first === 'signed-in') {
    if (STORE_EDITION && ref.hidden) await d.hide(ref); // the student was looking at that window: done with it
    return { ok: true, state: 'signed-in', tabId: ref.tabId };
  }
  if (first === 'gone') return { ok: false, state: STORE_EDITION ? 'signed-out' : 'error', detail: 'the background tab was closed' };
  if (first === 'unknown') return { ok: false, state: d.online() ? 'error' : 'offline', detail: 'Moodle did not finish loading' };
  if (!interactive) return { ok: false, state: 'signed-out', tabId: ref.tabId };
  await d.show(ref);
  const second = await watch(d, ref, INTERACTIVE_MS, 0, false);
  if (second === 'signed-in') {
    if (ref.hidden) await d.hide(ref);
    return { ok: true, state: 'signed-in', tabId: ref.tabId };
  }
  if (second === 'gone') return { ok: false, state: 'signed-out', detail: 'the sign-in tab was closed' };
  return { ok: false, state: 'signed-out', tabId: ref.tabId };
}

const realDeps: SessionDeps = {
  open: () => openMoodleHelper(MOODLE_HOME),
  getTab: (id) => chrome.tabs.get(id).catch(() => undefined),
  ping: async (id) => {
    try {
      // A background tab the browser has put to sleep takes the message and never answers.
      const r = (await within(chrome.tabs.sendMessage(id, { type: MSG_MOODLE_PING }), PING_MS, undefined)) as { ok?: boolean } | undefined;
      return r?.ok === true;
    } catch {
      return false;
    }
  },
  show: showHelperForUser,
  hide: hideHelper,
  sleep,
  now: () => Date.now(),
  online: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
};

let running: Promise<MoodleSessionReply> | null = null;
let runningInteractive = false;
let lastOk: { at: number; tabId: number } | null = null;

/** Service-worker entry. Concurrent callers share one warm-up; a recent success is reused (non-interactive). */
export function moodleSession(interactive: boolean, deps: SessionDeps = realDeps): Promise<MoodleSessionReply> {
  if (running && (runningInteractive || !interactive)) return running;
  if (!interactive && lastOk && deps.now() - lastOk.at < SESSION_FRESH_MS) {
    const { tabId } = lastOk;
    // Still there is not enough: it has to answer, or everything sent to it would wait for good.
    return deps.getTab(tabId).then(async (t) => (t && (await deps.ping(tabId)) ? { ok: true, state: 'signed-in' as const, tabId } : run()));
  }
  return run();

  function run(): Promise<MoodleSessionReply> {
    const after = running ? running.then(() => undefined, () => undefined) : Promise.resolve();
    const p: Promise<MoodleSessionReply> = after
      .then(() => moodleSessionCore(interactive, deps))
      .then((r) => {
        lastOk = r.state === 'signed-in' && r.tabId !== undefined ? { at: deps.now(), tabId: r.tabId } : null;
        return r;
      })
      .finally(() => {
        if (running === p) running = null;
      });
    running = p;
    runningInteractive = interactive;
    return p;
  }
}

/** For tests. */
export function __resetSessionForTests(): void {
  running = null;
  lastOk = null;
}
