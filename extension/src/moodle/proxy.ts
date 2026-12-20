/**
 * In-page fetch proxy for the Moodle content script. The extension app can ask the (authenticated)
 * Moodle tab to fetch a same-origin URL in the page's own context, which follows Warwick's sign-on
 * redirects like a normal navigation. Nothing here reads or stores credentials: the page's own
 * cookies are attached by the browser, exactly as for the page's own requests.
 *
 * Validation (refuse otherwise): url is https on EXACTLY this page's origin, method GET/POST, body a
 * string up to 1 MB, only Content-Type / Accept headers are passed on.
 */
// Relative core imports (not @core) so vitest resolves them without an alias.
import { MOODLE_BYTES_PORT_PREFIX, MSG_MOODLE_FETCH, type MoodleBytesChunk, type MoodleFetchMsg, type MoodleFetchReply } from '../../../core/src/messages';

/** Liveness check used by the service worker's session warm-up (extension-local, not part of core). */
export const MSG_MOODLE_PING = 'lc/moodle-ping';

export const MAX_BODY_BYTES = 1_000_000;
export const MAX_TEXT_BYTES = 8_000_000;
export const MAX_BYTES_HARD = 250_000_000;
export const CHUNK_BYTES = 512 * 1024;

const ALLOWED_HEADERS = ['content-type', 'accept'];

export interface ProxyPort {
  postMessage(m: MoodleBytesChunk): void;
  disconnect(): void;
}

export interface ProxyDeps {
  origin: string;
  fetchFn: typeof fetch;
  connect(name: string): ProxyPort;
}

export type Checked = { ok: true; url: string; init: RequestInit } | { ok: false; error: string };

/** Pure validation of an incoming MSG_MOODLE_FETCH. */
export function checkFetchRequest(msg: Partial<MoodleFetchMsg> | undefined, origin: string): Checked {
  if (!msg || msg.type !== MSG_MOODLE_FETCH) return { ok: false, error: 'bad-type' };
  if (typeof msg.id !== 'string' || !/^[\w-]{1,80}$/.test(msg.id)) return { ok: false, error: 'bad-id' };
  if (msg.as !== 'text' && msg.as !== 'bytes') return { ok: false, error: 'bad-as' };
  let u: URL;
  try {
    u = new URL(String(msg.url));
  } catch {
    return { ok: false, error: 'bad-url' };
  }
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) return { ok: false, error: 'foreign-origin' };
  if (msg.method !== 'GET' && msg.method !== 'POST') return { ok: false, error: 'bad-method' };
  if (msg.body !== undefined) {
    if (typeof msg.body !== 'string') return { ok: false, error: 'bad-body' };
    if (new TextEncoder().encode(msg.body).length > MAX_BODY_BYTES) return { ok: false, error: 'body-too-large' };
    if (msg.method === 'GET') return { ok: false, error: 'bad-body' };
  }
  const headers: Record<string, string> = {};
  if (msg.headers && typeof msg.headers === 'object') {
    for (const [k, v] of Object.entries(msg.headers)) {
      if (typeof v === 'string' && v.length < 300 && ALLOWED_HEADERS.includes(k.toLowerCase())) headers[k] = v;
    }
  }
  const init: RequestInit = { method: msg.method, credentials: 'include', redirect: 'follow', cache: 'no-store', headers };
  if (msg.body !== undefined) init.body = msg.body;
  return { ok: true, url: u.href, init };
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const fail = (error: string, status = 0, url = ''): MoodleFetchReply => ({ ok: false, status, url, contentType: '', error });

/** Perform one validated request and build the reply; bytes are streamed over a port as base64 chunks. */
export async function handleMoodleFetch(msg: Partial<MoodleFetchMsg> | undefined, deps: ProxyDeps): Promise<MoodleFetchReply> {
  const chk = checkFetchRequest(msg, deps.origin);
  if (!chk.ok) return fail(chk.error);
  const m = msg as MoodleFetchMsg;
  let res: Response;
  try {
    res = await deps.fetchFn(chk.url, chk.init);
  } catch {
    return fail('network');
  }
  const contentType = res.headers.get('content-type') ?? '';
  const base = { ok: res.ok, status: res.status, url: res.url || chk.url, contentType };
  try {
    if (m.as === 'text') {
      const len = Number(res.headers.get('content-length'));
      if (Number.isFinite(len) && len > MAX_TEXT_BYTES) return { ...base, ok: false, error: 'too-large' };
      let text = await res.text();
      if (text.length > MAX_TEXT_BYTES) text = text.slice(0, MAX_TEXT_BYTES);
      return { ...base, text };
    }
    const cap = Math.min(typeof m.maxBytes === 'number' && m.maxBytes > 0 ? m.maxBytes : MAX_BYTES_HARD, MAX_BYTES_HARD);
    const len = Number(res.headers.get('content-length'));
    if (Number.isFinite(len) && len > cap) return { ...base, ok: false, error: 'too-large' };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > cap) return { ...base, ok: false, error: 'too-large' };
    const port = deps.connect(MOODLE_BYTES_PORT_PREFIX + m.id);
    try {
      if (!bytes.length) port.postMessage({ seq: 0, b64: '', last: true });
      for (let off = 0, seq = 0; off < bytes.length; off += CHUNK_BYTES, seq++) {
        const end = Math.min(off + CHUNK_BYTES, bytes.length);
        port.postMessage({ seq, b64: toBase64(bytes.subarray(off, end)), last: end >= bytes.length });
      }
    } finally {
      port.disconnect();
    }
    return { ...base, size: bytes.length };
  } catch {
    return { ...base, ok: false, error: 'read-failed' };
  }
}

/** Register the listeners in the real content script. Only our own extension may ask. */
export function installMoodleProxy(): void {
  chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return undefined;
    const type = (msg as { type?: unknown } | undefined)?.type;
    if (type === MSG_MOODLE_PING) {
      sendResponse({ ok: true, origin: location.origin, path: location.pathname });
      return false;
    }
    if (type !== MSG_MOODLE_FETCH) return undefined;
    void handleMoodleFetch(msg as Partial<MoodleFetchMsg>, {
      origin: location.origin,
      fetchFn: window.fetch.bind(window),
      connect: (name) => chrome.runtime.connect({ name }),
    }).then(sendResponse, () => sendResponse(fail('error')));
    return true;
  });
}
