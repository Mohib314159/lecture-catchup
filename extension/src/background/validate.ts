/**
 * Pure URL, sender and payload validation for the workspace manager. No chrome.* calls, so it is
 * unit tested directly. Rule: the service worker never opens a URL that did not pass one of these.
 */
import type { ManagedPurpose } from '@core/messages';

/** Echo360 hosts the extension has host permissions for (see manifest.json). */
const ECHO_ROOTS = ['echo360.org.uk', 'echo360.org', 'echo360.org.au', 'echo360.com'];
export const MOODLE_HOST = 'moodle.warwick.ac.uk';
const CHATGPT_HOSTS = ['chatgpt.com', 'chat.openai.com'];

/** Parse an https URL with no credentials; anything else is undefined. */
export function parseHttps(raw: unknown): URL | undefined {
  if (typeof raw !== 'string' || raw.length > 2048) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return undefined;
  return u;
}

export function isEchoHost(host: string): boolean {
  const h = host.toLowerCase();
  return ECHO_ROOTS.some((r) => h === r || h.endsWith('.' + r));
}

export function isEchoUrl(raw: unknown): boolean {
  const u = parseHttps(raw);
  return !!u && isEchoHost(u.hostname);
}

export function isMoodleUrl(raw: unknown): boolean {
  const u = parseHttps(raw);
  return !!u && u.hostname.toLowerCase() === MOODLE_HOST;
}

export function isChatGptUrl(raw: unknown): boolean {
  const u = parseHttps(raw);
  return !!u && CHATGPT_HOSTS.includes(u.hostname.toLowerCase());
}

/** Which hosts each managed purpose may open. */
export function allowedForPurpose(raw: unknown, purpose: ManagedPurpose): boolean {
  switch (purpose) {
    case 'moodle':
      return isMoodleUrl(raw);
    case 'echo':
      return isEchoUrl(raw) && !isEchoLessonUrl(raw);
    case 'chatgpt':
      return isChatGptUrl(raw);
    case 'original':
      return isMoodleUrl(raw) || isEchoUrl(raw);
    default:
      return false;
  }
}

const PURPOSES: ManagedPurpose[] = ['moodle', 'echo', 'original', 'chatgpt'];
export const isPurpose = (p: unknown): p is ManagedPurpose => typeof p === 'string' && (PURPOSES as string[]).includes(p);

/* ---------------------------------- Echo360 URLs ---------------------------------- */

const SECTION_RE = /^\/section\/([^/?#]+)/;
const LESSON_RE = /^\/lesson\/([^/?#]+)/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const dec = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function isEchoLessonUrl(raw: unknown): boolean {
  const u = parseHttps(raw);
  return !!u && isEchoHost(u.hostname) && LESSON_RE.test(u.pathname);
}

/** Echo360 section id (lower-case UUID) of a /section/<id> URL, else undefined. */
export function echoSectionIdFromUrl(raw: unknown): string | undefined {
  const u = parseHttps(raw);
  if (!u || !isEchoHost(u.hostname)) return undefined;
  const m = SECTION_RE.exec(u.pathname);
  if (!m) return undefined;
  const id = dec(m[1]).toLowerCase();
  return UUID_RE.test(id) ? id : undefined;
}

/** Canonical section page URL that the section content script parses. */
export function echoSectionUrl(host: string, sectionId: string): string | undefined {
  if (!isEchoHost(host) || !UUID_RE.test(sectionId)) return undefined;
  return `https://${host.toLowerCase()}/section/${sectionId.toLowerCase()}/home`;
}

/** A Moodle LTI activity page (EchoVideo block links). Opening it launches the Echo360 section in an iframe. */
export function isMoodleLtiUrl(raw: unknown): boolean {
  const u = parseHttps(raw);
  return !!u && u.hostname.toLowerCase() === MOODLE_HOST && /^\/mod\/lti\/(view|launch)\.php$/.test(u.pathname) && /^\d+$/.test(u.searchParams.get('id') ?? '');
}

/** Same lesson/page, ignoring query and hash (so reopening the current lecture does not reload it). */
export function samePage(a: string | undefined, b: string | undefined): boolean {
  const x = parseHttps(a);
  const y = parseHttps(b);
  return !!x && !!y && x.origin === y.origin && x.pathname.replace(/\/+$/, '') === y.pathname.replace(/\/+$/, '');
}

/* ------------------------------- sign-in detection ------------------------------- */

const LOGIN_HOSTS = ['websignon.warwick.ac.uk', 'login.microsoftonline.com', 'login.live.com', 'login.windows.net', 'sso.warwick.ac.uk', 'idp.warwick.ac.uk'];
const LOGIN_HOST_PARTS = /(^|\.)(okta\.com|onelogin\.com|duosecurity\.com|auth0\.com)$|^(sts|adfs|idp|sso|login|signin)\./;
const LOGIN_PATH = /^\/(login|log-in|signin|sign-in|directlogin|sso|saml|saml2|shibboleth|auth|oauth2?|cas)(\/|\.php|$)|^\/login\/index\.php/i;

/**
 * True if a tab URL is on a sign-in page: an SSO host, Moodle's /login/, or an Echo360 login path.
 * Used to show "sign-in needed"; never to read or store anything from those pages.
 */
export function isLoginUrl(raw: unknown): boolean {
  const u = parseHttps(raw);
  if (!u) return false;
  const host = u.hostname.toLowerCase();
  if (LOGIN_HOSTS.includes(host) || LOGIN_HOST_PARTS.test(host)) return true;
  if (host === MOODLE_HOST || isEchoHost(host)) return LOGIN_PATH.test(u.pathname);
  return false;
}

export type SiteKey = 'moodle' | 'echo';

/** Classify where a site tab ended up. 'unknown' = still loading, blank or another site. */
export function classifySiteUrl(raw: unknown, site: SiteKey): 'signed-in' | 'signed-out' | 'unknown' {
  if (isLoginUrl(raw)) return 'signed-out';
  if (site === 'moodle' ? isMoodleUrl(raw) : isEchoUrl(raw)) return 'signed-in';
  return 'unknown';
}

/* ------------------------------------ senders ------------------------------------ */

export interface SenderLike {
  id?: string;
  url?: string;
  origin?: string;
  tab?: { id?: number; windowId?: number; url?: string };
  frameId?: number;
}

export type SenderKind = 'extension-page' | 'echo-content' | 'other-content' | 'foreign';

/**
 * Who sent a runtime message. `extOrigin` is `chrome-extension://<id>/`.
 * - extension-page: one of our own pages (app, popup); sender.url is on our origin.
 * - echo-content: our content script in a tab whose frame URL is an https Echo360 page.
 */
export function classifySender(sender: SenderLike | undefined, extId: string, extOrigin: string): SenderKind {
  if (!sender || sender.id !== extId) return 'foreign';
  const url = typeof sender.url === 'string' ? sender.url : '';
  if (url.startsWith(extOrigin) && (sender.origin === undefined || extOrigin.startsWith(sender.origin))) return 'extension-page';
  if (sender.tab && isEchoUrl(url)) return 'echo-content';
  return 'other-content';
}

/* ------------------------------------ payloads ------------------------------------ */

const ID_RE = /^[\w:.\-@]{1,200}$/;
export const isId = (x: unknown): x is string => typeof x === 'string' && ID_RE.test(x);

/** App hash route like '#/today' or '#/sheet/sh-1'. */
export function isAppHash(x: unknown): x is string {
  return typeof x === 'string' && x.length <= 300 && /^#\/[\w\-./%?=&]*$/.test(x);
}

export function isResumeSec(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0 && x < 24 * 3600;
}

/** Lecture URL the study window may open: https Echo360, not a login page. */
export function isLectureUrl(x: unknown): x is string {
  return isEchoUrl(x) && !isLoginUrl(x);
}

/** URLs accepted by MSG_ECHO_REFRESH: Echo360 section pages or Moodle LTI links; never lesson/video pages. */
export function refreshableUrl(x: unknown): string | undefined {
  if (typeof x !== 'string') return undefined;
  const sid = echoSectionIdFromUrl(x);
  if (sid) return echoSectionUrl(new URL(x).hostname, sid);
  if (isMoodleLtiUrl(x)) {
    const u = new URL(x);
    return `https://${MOODLE_HOST}/mod/lti/view.php?id=${u.searchParams.get('id')}`;
  }
  return undefined;
}
