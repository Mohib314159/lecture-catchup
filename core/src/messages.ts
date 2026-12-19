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
/** Window state of the app window: fullscreen / maximised. */
export const MSG_WINDOW_STATE = 'lc/window-state';
/** Ask the SW for the lecture context of the current Echo360 tab (module, lecture, next task, prefs). */
export const MSG_LESSON_CONTEXT = 'lc/lesson-context';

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
  /** Open the next planned task for today (lecture -> study window, sheet -> app workspace). */
  | 'next-task';

export interface NavMsg {
  type: typeof MSG_NAV;
  action: NavAction;
  /** The Echo360 lesson the overlay is on. */
  lessonId?: string;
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
  next?: { lecture?: { id: string; title: string }; task?: { kind: 'lecture' | 'sheet'; refId: string; title: string } };
}

export type RuntimeMsg =
  | OpenAppMsg
  | AppHelloMsg
  | OpenLectureMsg
  | OpenManagedMsg
  | NavMsg
  | PrepareSitesMsg
  | EchoRefreshMsg
  | WindowStateMsg
  | LessonContextMsg
  | { type: typeof MSG_TAB_URL }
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
