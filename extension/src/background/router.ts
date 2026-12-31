/**
 * Runtime message routing for the workspace. Every message is checked for sender and payload
 * before anything is opened:
 *  - app messages (open app/lecture/managed, hello, prepare, refresh, window state): our own pages only;
 *  - MSG_NAV: our content scripts on https Echo360 pages only;
 *  - MSG_LESSON_CONTEXT: either.
 * Unknown message types are left to the other listeners (speed control, tab-url relay).
 */
// Relative core imports (not @core) so vitest resolves them without an alias; esbuild bundles them either way.
import { today } from '../../../core/src/dates';
import { prefsOf } from '../../../core/src/migrate';
import {
  MSG_APP_FOLLOW,
  MSG_APP_HELLO,
  MSG_ASSISTANT_HANDOFF,
  MSG_ASSISTANT_WINDOW,
  MSG_ECHO_REFRESH,
  MSG_ECHO_RESUME,
  MSG_LESSON_CONTEXT,
  MSG_MOODLE_SESSION,
  MSG_NAV,
  MSG_OPEN_APP,
  MSG_OPEN_DASHBOARD,
  MSG_OPEN_LECTURE,
  MSG_OPEN_MANAGED,
  MSG_PREPARE_SITES,
  MSG_TRANSCRIPT_FETCH,
  MSG_TRANSCRIPT_HAVE,
  MSG_TRANSCRIPT_OPEN,
  MSG_TRANSCRIPT_READ,
  MSG_TRANSCRIPT_SAVE,
  TRANSCRIPT_RUN_PORT,
  MSG_WINDOW_STATE,
  MSG_SITE_ACCESS,
  type AppFollowMsg,
  type AppHelloReply,
  type NavAction,
  type NavReply,
} from '../../../core/src/messages';
import { STORE_EDITION } from '../../../core/src/edition';
import { installSiteAccess, syncSiteScripts } from './site-access';
import { resolveNav, lessonContext } from './nav';
import { onTranscriptFetch, onTranscriptHave, onTranscriptOpen, onTranscriptRead, onTranscriptSave, seekStudy, serveTranscriptRun } from './transcripts';
import { installAssistantWindow, onAssistantHandoff, onAssistantWindow } from './assistant-window';
import { installCaptureCommand, MSG_CAPTURE_TAB, onCaptureTab } from './capture';
import { APP_WINDOW_TYPES } from './registry';
import { closeOrphanRefreshTabs, ensureApp, installRegistryCleanup, openApp, openManaged, openStudy, readState, withRegistry } from './workspace';
import { echoRefresh, ensureMoodleSession, installSignInWatcher, NOT_BY_ITSELF, onSectionSeen, prepareSites, resumeCutOff } from './sites';
import { MSG_SECTION_SEEN } from '../echo/seen';
import { NAV_LIMIT_MS, OPEN_LIMIT_MS } from '../../../core/src/limit';
import { RESTART_KEY, isVersion, reopenAt, type RestartNote } from '../../../core/src/updates';
import { allowedForPurpose, classifySender, isAppHash, isId, isLectureUrl, isPurpose, isResumeSec, type SenderKind } from './validate';

type Sender = chrome.runtime.MessageSender;
type Msg = Record<string, unknown> & { type?: unknown };
type Handler = (msg: Msg, sender: Sender) => Promise<unknown>;

const NAV_ACTIONS: NavAction[] = ['back', 'next-lecture', 'previous-lecture', 'next-task', 'sheet'];
const bad = (reason: string) => ({ ok: false, reason });

/* ------------------------------------ handlers ------------------------------------ */

async function onAppHello(msg: Msg, sender: Sender): Promise<AppHelloReply> {
  const tab = sender.tab;
  const launch = msg.launch === 'startup' ? 'startup' : undefined;
  if (tab?.id === undefined || tab.windowId === undefined) return { ok: true, role: 'tab' };
  const tabId = tab.id;
  const windowId = tab.windowId;
  return withRegistry(async (reg) => {
    if (reg.app?.tabId === tabId) return { ok: true, role: 'app' as const };
    const win = await chrome.windows.get(windowId, { populate: true });
    const alone = (win.tabs?.length ?? 0) <= 1;
    if (APP_WINDOW_TYPES.includes(win.type ?? '') && alone && !reg.app) {
      // e.g. opened with msedge --app=...: adopt it as THE app window.
      reg.app = { windowId, tabId };
      return { ok: true, role: 'app' as const };
    }
    if (launch === 'startup') {
      // Our Windows launcher tab: show the real app window and close the launcher tab (it is ours).
      await ensureApp(reg);
      setTimeout(() => void chrome.tabs.remove(tabId).catch(() => undefined), 150);
      return { ok: true, role: 'tab' as const, closing: true };
    }
    return { ok: true, role: 'tab' as const };
  });
}

async function onOpenApp(msg: Msg): Promise<unknown> {
  if (msg.hash !== undefined && !isAppHash(msg.hash)) return bad('bad-hash');
  return openApp(msg.hash as string | undefined);
}

/** The app has opened a plain tab by now, so opening the page as well would show it twice. */
const tooLate = (asked: number) => Date.now() - asked > OPEN_LIMIT_MS;

async function onOpenLecture(msg: Msg): Promise<unknown> {
  if (!isId(msg.lectureId) || !isLectureUrl(msg.url) || (msg.resumeSec !== undefined && !isResumeSec(msg.resumeSec))) return bad('bad-payload');
  const url = msg.url as string;
  const asked = Date.now();
  const opened = await withRegistry(async (reg) => (tooLate(asked) ? bad('too-late') : openStudy(reg, url, msg.lectureId as string)));
  // Not awaited: the page may take a while to load, and the app already has its answer.
  if (opened.ok && isResumeSec(msg.seekSec)) void seekStudy(url, msg.seekSec).catch(() => undefined);
  return opened;
}

async function onOpenManaged(msg: Msg): Promise<unknown> {
  if (!isPurpose(msg.purpose) || !allowedForPurpose(msg.url, msg.purpose)) return bad('not-allowed');
  const asked = Date.now();
  return openManaged(msg.purpose, msg.url as string, () => tooLate(asked));
}

async function onWindowState(msg: Msg, sender: Sender): Promise<unknown> {
  const state = msg.state;
  if (state !== 'fullscreen' && state !== 'maximized' && state !== 'normal') return bad('bad-payload');
  const windowId = sender.tab?.windowId;
  if (windowId === undefined) return bad('no-window');
  // Only the window the request came from (the user pressed the button there).
  await chrome.windows.update(windowId, { state });
  return { ok: true };
}

/** The app's study session moves on with the player. Goes to every open app page (window or plain tab); none is fine. */
function tellAppToFollow(kind: AppFollowMsg['kind'], refId: string): void {
  const msg: AppFollowMsg = { type: MSG_APP_FOLLOW, kind, refId };
  void chrome.runtime.sendMessage(msg).catch(() => undefined);
}

const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

async function onNav(msg: Msg, sender: Sender): Promise<NavReply> {
  const action = msg.action as NavAction;
  if (!NAV_ACTIONS.includes(action) || (msg.lessonId !== undefined && typeof msg.lessonId !== 'string')) return bad('bad-payload');
  const lessonId = typeof msg.lessonId === 'string' && msg.lessonId.length <= 300 ? msg.lessonId : undefined;
  const toLessonId = typeof msg.toLessonId === 'string' && msg.toLessonId.length <= 300 ? msg.toLessonId : undefined;
  const state = action === 'back' ? null : await readState();
  const target = resolveNav(state, action, lessonId, today(), toLessonId);
  if (target.kind === 'none') return { ok: false, reason: target.reason };
  return withRegistry(async (reg) => {
    // A little before the page stops waiting, so that the answer still reaches it.
    if (isTime(msg.at) && Date.now() - msg.at > NAV_LIMIT_MS - 500) return { ok: false, reason: 'too-late' };
    if (target.kind === 'app') {
      await ensureApp(reg); // the focused app window covers the study window; it is left untouched
      return { ok: true, target: { kind: 'app' as const } };
    }
    if (target.kind === 'lecture') {
      const r = await openStudy(reg, target.url, target.lectureId);
      if (r.ok) tellAppToFollow('lecture', target.lectureId);
      return { ...r, target: { kind: 'lecture' as const, id: target.lectureId, title: target.title } };
    }
    tellAppToFollow('sheet', target.sheetId);
    await ensureApp(reg, `#/sheet/${encodeURIComponent(target.sheetId)}`);
    return { ok: true, target: { kind: 'sheet' as const, id: target.sheetId, title: target.title } };
  });
}

async function onLessonContext(msg: Msg): Promise<unknown> {
  if (typeof msg.lessonId !== 'string' || !msg.lessonId || msg.lessonId.length > 300) return {};
  return lessonContext(await readState(), msg.lessonId, today());
}

async function onPrepare(msg: Msg): Promise<unknown> {
  return prepareSites(msg.force === true);
}

async function onEchoRefresh(msg: Msg): Promise<unknown> {
  const urls = msg.sectionUrls;
  if (urls !== undefined && (!Array.isArray(urls) || urls.some((u) => typeof u !== 'string'))) return bad('bad-payload');
  return echoRefresh(urls as string[] | undefined, msg.force === true);
}

async function onMoodleSession(msg: Msg): Promise<unknown> {
  // The store copy opens a Moodle window only for the Sign in button.
  if (STORE_EDITION && msg.interactive !== true) return { ok: false, state: navigator.onLine === false ? 'offline' : 'signed-out' };
  return ensureMoodleSession(msg.interactive === true);
}

async function onSectionSeenMsg(msg: Msg, sender: Sender): Promise<unknown> {
  const id = typeof msg.sectionId === 'string' ? msg.sectionId.toLowerCase() : '';
  if (sender.tab?.id === undefined || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return bad('bad-payload');
  onSectionSeen(sender.tab.id, id);
  return { ok: true };
}

/* ------------------------------------- routing ------------------------------------- */

const ROUTES: Record<string, { from: SenderKind[]; handle: Handler }> = {
  [MSG_APP_HELLO]: { from: ['extension-page'], handle: onAppHello },
  [MSG_OPEN_APP]: { from: ['extension-page'], handle: onOpenApp },
  // Legacy "open the dashboard" (no payload): also the Echo360 overlay's fallback when MSG_NAV fails.
  [MSG_OPEN_DASHBOARD]: { from: ['extension-page', 'echo-content'], handle: () => openApp() },
  [MSG_OPEN_LECTURE]: { from: ['extension-page'], handle: onOpenLecture },
  [MSG_OPEN_MANAGED]: { from: ['extension-page'], handle: onOpenManaged },
  // Opt-in transcript library (background/transcripts.ts).
  ...(STORE_EDITION
    ? {}
    : ({
        [MSG_TRANSCRIPT_HAVE]: { from: ['echo-content'], handle: onTranscriptHave },
        [MSG_TRANSCRIPT_SAVE]: { from: ['echo-content'], handle: onTranscriptSave },
        [MSG_TRANSCRIPT_FETCH]: { from: ['extension-page'], handle: (m) => onTranscriptFetch(m) },
        [MSG_TRANSCRIPT_READ]: { from: ['echo-content'], handle: onTranscriptRead },
        [MSG_TRANSCRIPT_OPEN]: { from: ['echo-content'], handle: onTranscriptOpen },
      } satisfies Record<string, { from: SenderKind[]; handle: Handler }>)),
  [MSG_WINDOW_STATE]: { from: ['extension-page'], handle: onWindowState },
  [MSG_PREPARE_SITES]: { from: ['extension-page'], handle: onPrepare },
  [MSG_ECHO_REFRESH]: { from: ['extension-page'], handle: onEchoRefresh },
  [MSG_ECHO_RESUME]: { from: ['extension-page'], handle: async () => (STORE_EDITION ? NOT_BY_ITSELF : { ok: true, resumed: await resumeCutOff() }) },
  [MSG_MOODLE_SESSION]: { from: ['extension-page'], handle: onMoodleSession },
  ...(STORE_EDITION ? { [MSG_SITE_ACCESS]: { from: ['extension-page'] as SenderKind[], handle: () => syncSiteScripts().then(() => ({ ok: true })) } } : {}),
  [MSG_SECTION_SEEN]: { from: ['echo-content'], handle: onSectionSeenMsg },
  [MSG_NAV]: { from: ['echo-content'], handle: onNav },
  [MSG_LESSON_CONTEXT]: { from: ['echo-content', 'extension-page'], handle: onLessonContext },
  // The single ChatGPT window (assistant-window.ts): the app's panel, and the lecture overlay's "Ask ChatGPT about this frame".
  [MSG_ASSISTANT_WINDOW]: { from: ['extension-page'], handle: onAssistantWindow },
  [MSG_ASSISTANT_HANDOFF]: { from: ['extension-page', 'echo-content'], handle: onAssistantHandoff },
  [MSG_CAPTURE_TAB]: { from: ['echo-content'], handle: onCaptureTab }, // capture.ts: Ask's screenshot fallback
};

/** Exported for tests: does this route accept this sender kind? */
export function routeAccepts(type: string, kind: SenderKind): boolean {
  return !!ROUTES[type]?.from.includes(kind);
}

function onMessage(msg: unknown, sender: Sender, sendResponse: (r: unknown) => void): boolean | undefined {
  const m = msg as Msg | undefined;
  const route = m && typeof m.type === 'string' ? ROUTES[m.type] : undefined;
  if (!route) return undefined; // not a workspace message
  const kind = classifySender(sender, chrome.runtime.id, chrome.runtime.getURL(''));
  if (!route.from.includes(kind)) {
    sendResponse(bad('sender-not-allowed'));
    return false;
  }
  route.handle(m!, sender).then(sendResponse, (e) => {
    console.warn('[Catch-up] workspace message failed:', m!.type, e);
    sendResponse(bad('error'));
  });
  return true;
}

/** The app restarted the extension (to use new files, or because this part had stopped answering): open it again. */
async function reopenAfterRestart(): Promise<void> {
  const note = (await chrome.storage.local.get(RESTART_KEY))[RESTART_KEY];
  const hash = reopenAt(note, Date.now());
  if (!hash) return;
  // `version` stays, so that the same new version is not restarted for over and over.
  await chrome.storage.local.set({ [RESTART_KEY]: { version: (note as RestartNote).version } });
  await openApp(isAppHash(hash) ? hash : undefined);
}

/** chrome.storage.session: gone once Catch-up is switched off or restarted, kept while this part only slept. */
const ALIVE_KEY = 'lc:alive';

/**
 * Catch-up was switched off, its files were updated, and it is on again. The browser then runs the new files but still
 * goes by the old manifest (version, permissions, content scripts) until the extension restarts, so do that now: its
 * pages were closed when it went off, and nothing can be lost. Only on the first start, and once per version.
 */
export async function finishUpdate(): Promise<boolean> {
  if (STORE_EDITION) return false; // the browser updates that copy
  if ((await chrome.storage.session.get(ALIVE_KEY))[ALIVE_KEY]) return false;
  await chrome.storage.session.set({ [ALIVE_KEY]: true });
  const { version, update_url } = chrome.runtime.getManifest();
  if (update_url) return false;
  const disk = ((await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()) as { version?: unknown }).version;
  if (!isVersion(disk) || disk === version) return false;
  const last = (await chrome.storage.local.get(RESTART_KEY))[RESTART_KEY] as RestartNote | undefined;
  if (last?.version === disk) return false;
  await chrome.storage.local.set({ [RESTART_KEY]: { at: Date.now(), hash: '#/today', version: disk } satisfies RestartNote });
  chrome.runtime.reload();
  return true;
}

/** Register everything at the top level of the service worker (MV3 needs listeners on the first turn). */
export function installWorkspace(): void {
  chrome.runtime.onMessage.addListener(onMessage);
  if (STORE_EDITION) installSiteAccess();
  // "Fetch all transcripts" (our own app page only).
  if (!STORE_EDITION) chrome.runtime.onConnect?.addListener((port) => {
    if (port.name === TRANSCRIPT_RUN_PORT && classifySender(port.sender, chrome.runtime.id, chrome.runtime.getURL('')) === 'extension-page') serveTranscriptRun(port);
  });
  installRegistryCleanup();
  installAssistantWindow();
  installSignInWatcher();
  installCaptureCommand();

  chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') void openApp().catch(() => undefined);
  });

  chrome.runtime.onStartup.addListener(() => {
    void (async () => {
      const state = await readState();
      if (state && prefsOf(state).desktop.openOnBrowserStart) await openApp();
    })().catch(() => undefined);
  });

  chrome.commands?.onCommand.addListener((command) => {
    if (command === 'open-catch-up') void openApp().catch(() => undefined);
  });

  void finishUpdate()
    .catch(() => false)
    .then((restarting) => (restarting ? undefined : reopenAfterRestart()))
    .catch(() => undefined);

  // A worker that stopped mid-refresh leaves its temporary tabs behind; they are ours, so close them. Then carry on.
  void closeOrphanRefreshTabs()
    .catch(() => undefined)
    .then(() => (STORE_EDITION ? undefined : resumeCutOff()))
    .catch(() => undefined);
}
