/**
 * Runtime messages shared between content scripts, the app pages (chrome-extension://<id>/app/)
 * and the service worker. THIS FILE IS THE CONTRACT: add new messages here first.
 *
 * Rules:
 * - Every message has `type: 'lc/...'`. The service worker validates sender + payload shape.
 * - Content scripts never write `lc:state` (only app pages do). They write their own keys
 *   (lc:watch, lc:captures, lc:echoSections) and the app merges them idempotently.
 * - The service worker keeps its window/tab registry in chrome.storage.session/local
 *   (STORAGE_KEYS.workspace), never only in memory (MV3 workers restart at any time).
 */
import type { TranscriptCue } from './transcripts';

export const MSG_TAB_URL = 'lc/tab-url';
export const MSG_OPEN_DASHBOARD = 'lc/open-dashboard';

/* ---- App window / workspace (owner: workspace agent) ---------------------------------- */

/** Open or focus THE single Catch-up app window (popup type, maximised). Optional hash route, e.g. '#/sheet/s-1'. */
export const MSG_OPEN_APP = 'lc/open-app';
/** Sent by the app page when it loads, so the SW can register/adopt its window. */
export const MSG_APP_HELLO = 'lc/app-hello';
/** Open a lecture recording in the single study window (reused). */
export const MSG_OPEN_LECTURE = 'lc/open-lecture';
/** Open a URL in the managed helper tab for a purpose (reused per purpose), not a new tab each time. */
export const MSG_OPEN_MANAGED = 'lc/open-managed';
/** From the Echo360 overlay: navigation actions. */
export const MSG_NAV = 'lc/nav';
/** Prepare Moodle/Echo360 in the background (managed minimised window, reuse existing tabs). */
export const MSG_PREPARE_SITES = 'lc/prepare-sites';
/** Refresh Echo360 course pages in background helper tabs (bounded concurrency), then close them. */
export const MSG_ECHO_REFRESH = 'lc/echo-refresh';
/** The saved status has said "reading Echo360" for a while: carry on with it if the worker that was doing it is gone. */
export const MSG_ECHO_RESUME = 'lc/echo-resume';
/** Window state of the app window: fullscreen / maximised. */
export const MSG_WINDOW_STATE = 'lc/window-state';
/** Ask the SW for the lecture context of the current Echo360 tab (module, lecture, next task, prefs). */
export const MSG_LESSON_CONTEXT = 'lc/lesson-context';
/**
 * Service worker -> THE app page (chrome.tabs.sendMessage): show this hash route in place. The app
 * calls navigate() (a hashchange), so returning to Catch-up never reloads or re-creates its page.
 * Reply: { ok: true } when the app handled it.
 */
export const MSG_APP_NAVIGATE = 'lc/app-navigate';
export interface AppNavigateMsg {
  type: typeof MSG_APP_NAVIGATE;
  /** '#/today', '#/sheet/<id>', ... */
  hash: string;
}
/**
 * Service worker -> every open app page (chrome.runtime.sendMessage): the player moved on to this task (Next lecture,
 * Next task, the countdown). A running study session follows it, so its timer is never left on the last one.
 */
export const MSG_APP_FOLLOW = 'lc/app-follow';
export interface AppFollowMsg {
  type: typeof MSG_APP_FOLLOW;
  kind: 'lecture' | 'sheet';
  refId: string;
}
/**
 * Extension page -> service worker: make sure a Moodle session exists by loading Moodle in the
 * managed background helper tab (a real navigation renews an expired Moodle session through Warwick
 * single sign-on, which fetch() cannot do). `interactive: true` shows that tab so the user can sign in
 * normally. Reply: MoodleSessionReply. Never handles credentials.
 */
export const MSG_MOODLE_SESSION = 'lc/moodle-session';
/**
 * Extension -> Moodle content script (chrome.tabs.sendMessage to the helper tab): fetch a same-origin
 * Moodle URL in the page's own authenticated context. Text replies come back directly; bytes stream
 * over a port named MOODLE_BYTES_PORT_PREFIX + id as base64 chunks (runtime messages are JSON).
 */
export const MSG_MOODLE_FETCH = 'lc/moodle-fetch';
export const MOODLE_BYTES_PORT_PREFIX = 'lc-moodle-bytes:';
/**
 * Copy-and-focus handoff to the user's own ChatGPT window (no page automation, no tokens). The sender
 * has already put the prompt (and any image) on the clipboard; the service worker opens or focuses one
 * reusable chatgpt.com window and replies whether it could.
 */
export const MSG_ASSISTANT_HANDOFF = 'lc/assistant-handoff';

export interface AssistantHandoffMsg {
  type: typeof MSG_ASSISTANT_HANDOFF;
  source: 'panel' | 'lecture';
  /** 'side': a compact window docked to the top-right of the sender's window (above a full-screen lecture). */
  placement?: 'default' | 'side';
  /** What the clipboard holds now, so the window cue can say what to paste. */
  clipboard: 'text' | 'image' | 'image+text';
}

export interface AssistantHandoffReply {
  ok: boolean;
  reason?: 'no-window' | 'error';
}

export interface OpenAppMsg {
  type: typeof MSG_OPEN_APP;
  /** Hash route to show, e.g. '#/today' or '#/sheet/<id>'. */
  hash?: string;
  /** Why the app is opening: 'startup' (Windows/browser start), 'manual', 'return' (back from a lecture). */
  reason?: 'startup' | 'manual' | 'return';
}

export interface AppHelloMsg {
  type: typeof MSG_APP_HELLO;
  /** True if this page was opened by the Windows launcher in an ordinary tab (?launch=startup). */
  launch?: 'startup' | 'manual';
}

export interface OpenLectureMsg {
  type: typeof MSG_OPEN_LECTURE;
  lectureId: string;
  url: string;
  /** Resume position in seconds, if known. */
  resumeSec?: number;
  /** Jump to this moment once the player is ready, even if the lesson is already open. */
  seekSec?: number;
}

export interface OpenManagedMsg {
  type: typeof MSG_OPEN_MANAGED;
  url: string;
  purpose: 'moodle' | 'echo' | 'original' | 'chatgpt';
}

export type NavAction =
  /** Focus the app window (study window stays, so you can finish the lecture). */
  | 'back'
  /** Open the next lecture of the same module in the study window. */
  | 'next-lecture'
  /** Go back to the lecture that was open before this one (toLessonId), else the one before it in the module. */
  | 'previous-lecture'
  /** Open the next planned task for today (lecture -> study window, sheet -> app workspace). */
  | 'next-task'
  /** Open the problem sheet this lecture unlocks, in the app's sheet workspace. */
  | 'sheet';

export interface NavMsg {
  type: typeof MSG_NAV;
  action: NavAction;
  /** The Echo360 lesson the overlay is on. */
  lessonId?: string;
  /** previous-lecture: the lesson that was open in this tab before it. */
  toLessonId?: string;
  /** When it was pressed (epoch ms). After NAV_LIMIT_MS the page has moved on by itself, and this would open it twice. */
  at?: number;
}

export interface PrepareSitesMsg {
  type: typeof MSG_PREPARE_SITES;
  /** Run even if it ran in the last 30 min or prefs.desktop.prepareSitesOnLaunch is off. */
  force?: boolean;
}

export interface EchoRefreshMsg {
  type: typeof MSG_ECHO_REFRESH;
  /**
   * Section URLs to refresh; default = every known Echo360 section (Moodle EchoVideo links,
   * module.echoSectionId, lc:echoSections). Echo360 /section/ URLs and Moodle LTI
   * (/mod/lti/view.php) links are accepted; anything else is ignored.
   */
  sectionUrls?: string[];
  /** Run even if a full refresh ran in the last 30 min or Echo360 looks signed out. */
  force?: boolean;
}

export interface WindowStateMsg {
  type: typeof MSG_WINDOW_STATE;
  state: 'fullscreen' | 'maximized' | 'normal';
}

export interface LessonContextMsg {
  type: typeof MSG_LESSON_CONTEXT;
  lessonId: string;
}

/** Reply to MSG_LESSON_CONTEXT. */
export interface LessonContext {
  lectureId?: string;
  moduleId?: string;
  moduleName?: string;
  moduleColor?: string;
  lectureTitle?: string;
  /** Speed to apply (module speed or global fallback), if prefs.playback.applyModuleSpeed. */
  speed?: number;
  /** Planned minutes for this lecture (estimate incl. overhead), for "actual vs estimated". */
  estimateMin?: number;
  /** Learned overhead multiplier used for the study-finish estimate (1 + overhead) × velocity. */
  studyFactor?: number;
  resumeSec?: number;
  done?: boolean;
  next?: { lecture?: { id: string; title: string }; task?: { kind: 'lecture' | 'sheet'; refId: string; title: string }; sheet?: { id: string; title: string } };
}

export type RuntimeMsg =
  | OpenAppMsg
  | AppHelloMsg
  | OpenLectureMsg
  | OpenManagedMsg
  | NavMsg
  | PrepareSitesMsg
  | EchoRefreshMsg
  | { type: typeof MSG_ECHO_RESUME }
  | WindowStateMsg
  | LessonContextMsg
  | MoodleSessionMsg
  | MoodleFetchMsg
  | AssistantHandoffMsg
  | AssistantWindowMsg
  | TranscriptHaveMsg
  | TranscriptSaveMsg
  | TranscriptFetchMsg
  | TranscriptPullMsg
  | TranscriptReadMsg
  | TranscriptOpenMsg
  | SeekMsg
  | { type: typeof MSG_TAB_URL }
  | { type: typeof MSG_SITE_ACCESS }
  | { type: typeof MSG_OPEN_DASHBOARD };


/* ---- Workspace additions (owner: workspace agent; additive) ---------------------------- */

/** Purposes of managed tabs (MSG_OPEN_MANAGED). moodle/echo live in the helper window, the rest in work popups. */
export type ManagedPurpose = OpenManagedMsg['purpose'];

/** A window + tab pair the service worker created and owns. */
export interface ManagedRef {
  windowId: number;
  tabId: number;
}

/**
 * The service worker's registry of windows/tabs it manages, stored in chrome.storage.session
 * (source of truth, cleared when the browser restarts, so stale ids are never trusted) and
 * mirrored to chrome.storage.local under STORAGE_KEYS.workspace for the app and diagnostics.
 * Anything not listed here is the user's and is never closed, moved or navigated.
 */
export interface WorkspaceRegistry {
  v: 1;
  /** THE Catch-up app window (popup type). */
  app?: ManagedRef;
  /** The single study window for Echo360 lectures (popup type), reused for every lecture. */
  study?: ManagedRef & { lectureId?: string };
  /**
   * Minimised normal window that holds the Moodle/Echo360 helper tabs and Echo refresh tabs.
   * `placeholderTabId`: an about:blank tab that keeps the window open between refresh tabs.
   */
  helper?: { windowId: number; placeholderTabId?: number };
  /** One reusable tab per purpose. */
  tabs: Partial<Record<ManagedPurpose, ManagedRef>>;
  /** Temporary Echo360 section tabs opened by an Echo refresh; closed when each section is done. */
  refresh: ManagedRef[];
  updatedAt?: string;
}

/** Reply to MSG_APP_HELLO. `closing` means this page is a launcher tab that is about to be closed. */
export interface AppHelloReply {
  ok: boolean;
  /** 'app' = this page is THE app window; 'tab' = an ordinary tab the user opened (left alone). */
  role?: 'app' | 'tab';
  closing?: boolean;
}

/** Generic reply of the workspace handlers. `reason` is a short machine-readable code. */
export interface WorkspaceReply {
  ok: boolean;
  reason?: string;
  /** Set when the immersive path failed and a plain tab was used instead. */
  fallback?: 'tab';
  /** Set when a throttled job was not run. */
  skipped?: boolean;
}

/** Reply to MSG_NAV: what the service worker did. */
export interface NavReply extends WorkspaceReply {
  target?: { kind: 'app' | 'lecture' | 'sheet'; id?: string; title?: string };
}

/* ---------------- Moodle session and in-page fetch (see MSG_MOODLE_SESSION / MSG_MOODLE_FETCH) ---------------- */

export interface MoodleSessionMsg {
  type: typeof MSG_MOODLE_SESSION;
  /** Show the helper tab to the user (focused, normal window) so they can sign in. */
  interactive?: boolean;
}

export interface MoodleSessionReply {
  ok: boolean;
  state: 'signed-in' | 'signed-out' | 'offline' | 'error';
  /** The helper tab holding a loaded Moodle page (target for MSG_MOODLE_FETCH). */
  tabId?: number;
  detail?: string;
}

export interface MoodleFetchMsg {
  type: typeof MSG_MOODLE_FETCH;
  /** Request id; also names the bytes port. */
  id: string;
  /** Absolute https URL on the same Moodle origin as the page. Anything else is refused. */
  url: string;
  method: 'GET' | 'POST';
  /** POST body as a string (Moodle AJAX JSON). */
  body?: string;
  /** Only Content-Type and Accept are honoured. */
  headers?: Record<string, string>;
  as: 'text' | 'bytes';
  /** For as:'bytes': refuse bodies larger than this (the library's cache cap). */
  maxBytes?: number;
}

export interface MoodleFetchReply {
  ok: boolean;
  status: number;
  /** Final URL after redirects (a sign-on host here means signed out). */
  url: string;
  contentType: string;
  /** For as:'text'. */
  text?: string;
  /** For as:'bytes': total byte length; the bytes arrive on the port. */
  size?: number;
  error?: string;
}

/** One chunk on a MOODLE_BYTES_PORT_PREFIX port. */
export interface MoodleBytesChunk {
  seq: number;
  b64: string;
  last: boolean;
}

/* ---------------- Assistant: the managed ChatGPT window (owner: assistant agent) ---------------- */

/**
 * Extension page -> service worker: open or focus THE single ChatGPT window (a popup docked beside the
 * app), or report what it shows. The worker never reads page content, cookies or storage of
 * chatgpt.com; it only opens URLs and reads the URL of the tab it owns (to remember which ChatGPT
 * conversation belongs to which question). Reply: AssistantWindowReply.
 */
export const MSG_ASSISTANT_WINDOW = 'lc/assistant-window';

export interface AssistantWindowMsg {
  type: typeof MSG_ASSISTANT_WINDOW;
  /** 'open': open/focus (and navigate if `url` is given); 'status': report only, never opens anything. */
  action: 'open' | 'status';
  /** https://chatgpt.com/ (new chat) or a conversation URL on chatgpt.com to show. Omit to keep the current page. */
  url?: string;
  /** 'side': share the screen with the app window; 'float': place the window at the right, leave the app alone. */
  dock?: 'side' | 'float';
}

export interface AssistantWindowReply {
  ok: boolean;
  /** Whether the managed ChatGPT window exists (after the action). */
  open: boolean;
  /** Current URL of the managed tab, only when it is on chatgpt.com. */
  url?: string;
  reason?: string;
}

/* ---------------- Transcripts (opt-in, stored on this device only; docs/TRANSCRIPTS.md) ---------------- */

/** Echo360 content script -> service worker: is saving on, and is this lesson already stored? */
export const MSG_TRANSCRIPT_HAVE = 'lc/transcript-have';
export interface TranscriptHaveMsg {
  type: typeof MSG_TRANSCRIPT_HAVE;
  lessonId: string;
}
export interface TranscriptHaveReply {
  /** False: the setting is off (or the request was refused); fetch nothing. */
  enabled: boolean;
  /** True when there is nothing to do: stored, or recently confirmed to have none. */
  have?: boolean;
}

/** Echo360 content script -> service worker: store this lesson's transcript (only for the sender's own lesson). */
export const MSG_TRANSCRIPT_SAVE = 'lc/transcript-save';
export interface TranscriptSaveMsg {
  type: typeof MSG_TRANSCRIPT_SAVE;
  lessonId: string;
  status: 'ok' | 'none';
  cues: TranscriptCue[];
}

/** App page -> service worker: the user pressed "Fetch transcript" on a lecture. */
export const MSG_TRANSCRIPT_FETCH = 'lc/transcript-fetch';
export interface TranscriptFetchMsg {
  type: typeof MSG_TRANSCRIPT_FETCH;
  /** The lecture's Echo360 lesson URL. */
  url: string;
  /** Its course's Echo360 section id, if known (a harmless page to fetch from). */
  sectionId?: string;
}
/** 'no-media': the recording's media id could not be read without opening the lecture. */
export type TranscriptFetchStatus = 'ok' | 'none' | 'no-media' | 'signed-out' | 'error' | 'off';
export interface TranscriptFetchReply {
  status: TranscriptFetchStatus;
  cues?: number;
}

/** Service worker -> Echo360 content script (tabs.sendMessage): fetch and reply with a lesson's transcript. */
export const MSG_TRANSCRIPT_PULL = 'lc/transcript-pull';
export interface TranscriptPullMsg {
  type: typeof MSG_TRANSCRIPT_PULL;
  lessonId: string;
}
export interface TranscriptPullReply {
  status: Exclude<TranscriptFetchStatus, 'off'>;
  cues?: TranscriptCue[];
}

/**
 * App page <-> service worker, one long-lived connection for "Fetch all transcripts": the page posts one
 * lecture at a time and gets one reply each. Closing the connection (or the page) closes the background tab.
 */
export const TRANSCRIPT_RUN_PORT = 'lc/transcript-run';
export interface TranscriptRunStep {
  url: string;
  sectionId?: string;
}
export interface TranscriptRunReply extends TranscriptFetchReply {
  /** Nothing was asked: it was saved already, or said "none" this week. */
  skipped?: boolean;
}

/** Service worker -> the study tab's content script: move the player to this moment. */
export const MSG_SEEK = 'lc/seek';
export interface SeekMsg {
  type: typeof MSG_SEEK;
  lessonId: string;
  sec: number;
}

/** App page -> service worker (store copy only): a site was allowed or not any more; put its page scripts in place. */
export const MSG_SITE_ACCESS = 'lc/site-access';

/** Echo360 lecture player -> service worker: this lesson's saved transcript, to copy (only for the sender's own lesson). */
export const MSG_TRANSCRIPT_READ = 'lc/transcript-read';
export interface TranscriptReadMsg {
  type: typeof MSG_TRANSCRIPT_READ;
  lessonId: string;
}
export interface TranscriptReadReply {
  /** 'missing': nothing has been asked for yet. */
  status: 'ok' | 'none' | 'missing';
  cues?: TranscriptCue[];
}

/** Echo360 lecture player -> service worker: show this lesson's transcript page in the app. */
export const MSG_TRANSCRIPT_OPEN = 'lc/transcript-open';
export interface TranscriptOpenMsg {
  type: typeof MSG_TRANSCRIPT_OPEN;
  lessonId: string;
}
