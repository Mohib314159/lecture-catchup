/**
 * Fetch transport that runs requests inside the authenticated Moodle helper tab (the Moodle content
 * script performs a same-origin fetch in the page, which follows Warwick sign-on bounces like a normal
 * navigation). Used as a fallback when the extension page's own fetch cannot follow a redirect. It
 * never reads or stores credentials; the page's own cookies are attached by the browser.
 *
 * Text replies come back in the message reply; bytes arrive over a port as base64 chunks.
 */
import { MOODLE_BYTES_PORT_PREFIX, MSG_MOODLE_FETCH, MSG_MOODLE_SESSION, type MoodleBytesChunk, type MoodleFetchMsg, type MoodleFetchReply, type MoodleSessionReply } from '@core/messages';
import { within } from '@core/limit';
import { TransportSignedOut } from './transport-error';

export interface TabDeps {
  session(interactive: boolean): Promise<MoodleSessionReply | undefined>;
  sendToTab(tabId: number, msg: MoodleFetchMsg): Promise<MoodleFetchReply | undefined>;
  /** Listen for the content script's port with this name. Returns a stop function. */
  listenPort(name: string, onChunk: (c: MoodleBytesChunk) => void, onClose: () => void): () => void;
  newId(): string;
}

/** Reassembles base64 chunks (in any arrival order) into bytes, refusing more than maxBytes. */
export class BytesAssembler {
  private parts = new Map<number, Uint8Array>();
  private lastSeq = -1;
  private total = 0;
  constructor(private maxBytes: number) {}

  add(c: MoodleBytesChunk): void {
    if (!Number.isInteger(c.seq) || c.seq < 0 || typeof c.b64 !== 'string') throw new Error('bad chunk');
    if (this.parts.has(c.seq)) return;
    const bin = atob(c.b64);
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    this.total += b.length;
    if (this.total > this.maxBytes) throw new Error('too-large');
    this.parts.set(c.seq, b);
    if (c.last) this.lastSeq = c.seq;
  }

  get complete(): boolean {
    if (this.lastSeq < 0) return false;
    for (let i = 0; i <= this.lastSeq; i++) if (!this.parts.has(i)) return false;
    return true;
  }

  bytes(): Uint8Array {
    if (!this.complete) throw new Error('incomplete');
    const out = new Uint8Array(this.total);
    let off = 0;
    for (let i = 0; i <= this.lastSeq; i++) {
      const p = this.parts.get(i)!;
      out.set(p, off);
      off += p.length;
    }
    return out;
  }
}

const NO_BODY = new Set([101, 204, 205, 304]);

/** A Response whose `url` is the final URL reported by the page (constructed Responses have an empty url). */
export function buildResponse(reply: MoodleFetchReply, body: string | Uint8Array | null): Response {
  const headers = new Headers();
  if (reply.contentType) headers.set('content-type', reply.contentType);
  const status = reply.status >= 200 && reply.status <= 599 ? reply.status : 502;
  const res = new Response(NO_BODY.has(status) ? null : (body as BodyInit | null), { status, headers });
  Object.defineProperty(res, 'url', { value: reply.url, configurable: true });
  return res;
}

type InitX = RequestInit & { lcBytes?: boolean; lcMaxBytes?: number };

function pickHeaders(h: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  new Headers(h).forEach((v, k) => {
    if (k === 'content-type' || k === 'accept') out[k] = v;
  });
  return out;
}

const abortErr = () => new DOMException('Cancelled', 'AbortError');

export function createTabFetch(deps: TabDeps, o: { bytesTimeoutMs?: number } = {}): typeof fetch {
  let tabId: number | undefined;

  async function ensureTab(): Promise<number> {
    if (tabId !== undefined) return tabId;
    const s = await deps.session(false);
    if (!s) throw new TypeError('The Catch-up background worker did not answer.');
    if (s.state === 'signed-out') throw new TransportSignedOut();
    if (s.state === 'offline') throw new TypeError('offline');
    if (!s.ok || s.tabId === undefined) throw new TypeError(s.detail ?? 'Moodle session unavailable');
    tabId = s.tabId;
    return tabId;
  }

  async function once(msg: MoodleFetchMsg): Promise<{ reply: MoodleFetchReply; bytes?: Uint8Array }> {
    const id = await ensureTab();
    let asm: BytesAssembler | undefined;
    let closed = false;
    let wake: (() => void) | undefined;
    let stop: (() => void) | undefined;
    if (msg.as === 'bytes') {
      asm = new BytesAssembler(msg.maxBytes ?? Number.MAX_SAFE_INTEGER);
      stop = deps.listenPort(
        MOODLE_BYTES_PORT_PREFIX + msg.id,
        (c) => {
          try {
            asm!.add(c);
          } catch {
            closed = true;
          }
          wake?.();
        },
        () => {
          closed = true;
          wake?.();
        },
      );
    }
    try {
      const reply = await deps.sendToTab(id, msg);
      if (!reply) {
        tabId = undefined;
        throw new TypeError('no-receiver');
      }
      if (msg.as === 'text' || !reply.ok || reply.size === undefined) return { reply };
      const end = Date.now() + (o.bytesTimeoutMs ?? 60_000);
      while (!asm!.complete && !closed && Date.now() < end) await new Promise<void>((r) => ((wake = r), setTimeout(r, 250)));
      if (!asm!.complete) throw new TypeError('The PDF did not arrive completely.');
      return { reply, bytes: asm!.bytes() };
    } finally {
      stop?.();
    }
  }

  return async (input, init) => {
    const x = (init ?? {}) as InitX;
    if (x.signal?.aborted) throw abortErr();
    const method = (x.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') throw new TypeError('method not allowed');
    const msg: MoodleFetchMsg = {
      type: MSG_MOODLE_FETCH,
      id: deps.newId(),
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url,
      method,
      headers: pickHeaders(x.headers),
      as: x.lcBytes ? 'bytes' : 'text',
      ...(typeof x.body === 'string' ? { body: x.body } : {}),
      ...(x.lcBytes && x.lcMaxBytes ? { maxBytes: x.lcMaxBytes } : {}),
    };
    let r: { reply: MoodleFetchReply; bytes?: Uint8Array };
    try {
      r = await once(msg);
    } catch (e) {
      if (e instanceof TypeError && e.message === 'no-receiver') r = await once({ ...msg, id: deps.newId() });
      else throw e;
    }
    if (x.signal?.aborted) throw abortErr();
    const { reply } = r;
    if (reply.error === 'too-large') return buildResponse({ ...reply, ok: false, status: 413 }, null);
    if (reply.error && reply.status === 0) throw new TypeError(reply.error);
    return buildResponse(reply, r.bytes ?? reply.text ?? '');
  };
}

/**
 * How long a page may take. All far longer than anything takes that is going to work: they are there because a tab the
 * browser has put to sleep never answers, and one such wait stopped every later sync until the extension was reloaded.
 */
const TAB_LIMIT_MS = 2 * 60_000;
const SESSION_LIMIT_MS = 2 * 60_000;
export const SIGN_IN_LIMIT_MS = 7 * 60_000;

/** Real chrome.* wiring (extension app page). */
export function chromeTabDeps(): TabDeps {
  return {
    session: (interactive) =>
      within(new Promise<MoodleSessionReply | undefined>((resolve) => {
        try {
          chrome.runtime.sendMessage({ type: MSG_MOODLE_SESSION, interactive }, (r: MoodleSessionReply | undefined) => {
            void chrome.runtime.lastError;
            resolve(r);
          });
        } catch {
          resolve(undefined);
        }
      }), interactive ? SIGN_IN_LIMIT_MS : SESSION_LIMIT_MS, undefined),
    sendToTab: (tabId, msg) =>
      within(new Promise<MoodleFetchReply | undefined>((resolve) => {
        try {
          chrome.tabs.sendMessage(tabId, msg, (r: MoodleFetchReply | undefined) => {
            void chrome.runtime.lastError;
            resolve(r);
          });
        } catch {
          resolve(undefined);
        }
      }), TAB_LIMIT_MS, undefined),
    listenPort: (name, onChunk, onClose) => {
      const l = (port: chrome.runtime.Port) => {
        if (port.name !== name) return;
        port.onMessage.addListener((m: MoodleBytesChunk) => onChunk(m));
        port.onDisconnect.addListener(() => onClose());
      };
      chrome.runtime.onConnect.addListener(l);
      return () => chrome.runtime.onConnect.removeListener(l);
    },
    newId: () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
  };
}
