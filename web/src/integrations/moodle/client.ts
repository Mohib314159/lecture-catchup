/**
 * Authenticated Moodle access from the extension's app page (chrome-extension://<id>/app/), which has
 * host permission for the Moodle origin, so fetch(..., { credentials: 'include' }) reuses the browser's
 * normal Moodle session. No tabs, no stored cookies or tokens: the sesskey lives only in memory for the
 * duration of one sync and is never logged or persisted.
 *
 * Signed-out detection: the final response URL leaves the Moodle origin (SSO), the page is a login page,
 * or a cross-origin redirect makes fetch fail and a redirect:'manual' probe shows an opaque redirect.
 * Offline: navigator.onLine is false, or the network fails after retries.
 */
import { AbortedError, withRetry } from './pool';
import { isLoginPage } from './parse';
import { TransportSignedOut } from './transport-error';

export type MoodleErrorKind = 'signed-out' | 'offline' | 'http' | 'foreign' | 'aborted' | 'parse' | 'ajax';

export class MoodleError extends Error {
  constructor(
    public kind: MoodleErrorKind,
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = 'MoodleError';
  }
}

export const SIGNED_OUT_MESSAGE = 'Moodle needs you to sign in. Open Moodle in this browser, sign in, then press Sync now.';

export interface RequestLog {
  /** Path only (no query values except ids), safe for diagnostics. */
  path: string;
  status?: number;
  ms: number;
  /** e.g. '-> /login/index.php' or 'network error'. (Not called "note": redaction blanks that key.) */
  detail?: string;
}

export interface ClientOptions {
  /** e.g. 'https://moodle.warwick.ac.uk' */
  origin: string;
  fetchFn?: typeof fetch;
  isOnline?: () => boolean;
  retries?: number;
  baseDelayMs?: number;
  signal?: AbortSignal;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  log?: (entry: RequestLog) => void;
}

/** Path plus an allowlisted numeric `id`, never the sesskey or other query values. */
export function safePath(url: string): string {
  try {
    const u = new URL(url);
    const id = u.searchParams.get('id');
    const info = u.searchParams.get('info');
    const q = [id && /^\d{1,9}$/.test(id) ? `id=${id}` : '', info && /^[a-z_]+$/.test(info) ? `info=${info}` : ''].filter(Boolean).join('&');
    return `${u.pathname}${q ? `?${q}` : ''}`;
  } catch {
    return '[invalid url]';
  }
}

function isAbort(e: unknown): boolean {
  return e instanceof AbortedError || (e instanceof DOMException && e.name === 'AbortError') || (e as { name?: string })?.name === 'AbortError';
}

export class MoodleClient {
  readonly origin: string;
  private fetchFn: typeof fetch;
  private o: ClientOptions;

  constructor(o: ClientOptions) {
    this.o = o;
    this.origin = new URL(o.origin).origin;
    this.fetchFn = o.fetchFn ?? ((input, init) => fetch(input, init));
  }

  url(pathOrUrl: string): string {
    const u = new URL(pathOrUrl, this.origin);
    if (u.origin !== this.origin) throw new MoodleError('foreign', 'Refusing to fetch a page outside Moodle.');
    return u.href;
  }

  private online(): boolean {
    return this.o.isOnline ? this.o.isOnline() : typeof navigator === 'undefined' || navigator.onLine !== false;
  }

  /** One request with retries for network errors, 429 and 5xx. Throws MoodleError. */
  async request(pathOrUrl: string, init: RequestInit = {}): Promise<{ res: Response; finalUrl: string }> {
    const url = this.url(pathOrUrl);
    const signal = this.o.signal;
    return withRetry(
      async () => {
        if (!this.online()) throw new MoodleError('offline', 'You are offline.');
        const t0 = Date.now();
        let res: Response;
        try {
          res = await this.fetchFn(url, { credentials: 'include', redirect: 'follow', cache: 'no-store', ...init, signal });
        } catch (e) {
          if (isAbort(e)) throw new MoodleError('aborted', 'Cancelled');
          if (e instanceof TransportSignedOut) throw new MoodleError('signed-out', SIGNED_OUT_MESSAGE);
          // A redirect to the sign-on host is blocked (no CORS), so fetch fails. Tell that apart from a real network error.
          if (await this.redirectsAway(url)) {
            this.o.log?.({ path: safePath(url), ms: Date.now() - t0, detail: 'redirected to sign-in' });
            throw new MoodleError('signed-out', SIGNED_OUT_MESSAGE);
          }
          this.o.log?.({ path: safePath(url), ms: Date.now() - t0, detail: 'network error' });
          throw new MoodleError('offline', 'Moodle could not be reached.');
        }
        const finalUrl = res.url || url;
        this.o.log?.({ path: safePath(url), status: res.status, ms: Date.now() - t0, detail: finalUrl !== url ? `-> ${safePath(finalUrl)}` : undefined });
        let finalOrigin = '';
        try {
          finalOrigin = new URL(finalUrl).origin;
        } catch {
          /* keep empty */
        }
        if (finalOrigin !== this.origin) throw new MoodleError('signed-out', SIGNED_OUT_MESSAGE);
        if (res.status === 401) throw new MoodleError('signed-out', SIGNED_OUT_MESSAGE, 401);
        if (res.status === 429 || res.status >= 500) throw new MoodleError('http', `Moodle answered ${res.status}.`, res.status);
        return { res, finalUrl };
      },
      {
        retries: this.o.retries ?? 2,
        baseMs: this.o.baseDelayMs ?? 600,
        signal,
        sleepFn: this.o.sleepFn,
        shouldRetry: (e) => e instanceof MoodleError && (e.kind === 'http' || (e.kind === 'offline' && this.online())),
      },
    ).catch((e) => {
      if (isAbort(e)) throw new MoodleError('aborted', 'Cancelled');
      throw e;
    });
  }

  /** True if the URL answers with a redirect that fetch could not follow (sign-in). */
  private async redirectsAway(url: string): Promise<boolean> {
    try {
      const probe = await this.fetchFn(url, { credentials: 'include', redirect: 'manual', cache: 'no-store', signal: this.o.signal });
      return probe.type === 'opaqueredirect' || (probe.status >= 300 && probe.status < 400);
    } catch {
      return false;
    }
  }

  /** GET an HTML page and parse it. Throws signed-out for login pages. */
  async page(pathOrUrl: string): Promise<{ doc: Document; html: string; url: string }> {
    const { res, finalUrl } = await this.request(pathOrUrl);
    if (res.status === 403 || res.status === 404) throw new MoodleError('http', `Moodle answered ${res.status}.`, res.status);
    if (!res.ok) throw new MoodleError('http', `Moodle answered ${res.status}.`, res.status);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (isLoginPage(doc, finalUrl)) throw new MoodleError('signed-out', SIGNED_OUT_MESSAGE);
    return { doc, html, url: finalUrl };
  }

  /** Call one ajax-enabled web service function (read-only ones only). */
  async ajax<T = unknown>(sesskey: string, methodname: string, args: Record<string, unknown>): Promise<T> {
    const path = `/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=${encodeURIComponent(methodname)}`;
    const { res } = await this.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{ index: 0, methodname, args }]),
    });
    if (!res.ok) throw new MoodleError('http', `${methodname}: Moodle answered ${res.status}.`, res.status);
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new MoodleError('ajax', `${methodname}: Moodle did not return data (are you signed in?).`);
    }
    const first = Array.isArray(json) ? (json[0] as Record<string, unknown> | undefined) : (json as Record<string, unknown> | undefined);
    const exc = (first?.exception ?? (first?.error && typeof first.error === 'string' ? first : undefined)) as
      | { errorcode?: string; message?: string; error?: string }
      | undefined;
    if (first?.error || exc) {
      const code = exc?.errorcode ?? '';
      if (/servicerequireslogin|requireloginerror|invalidsesskey|sessionerroruser|sesskey/i.test(code)) throw new MoodleError('signed-out', SIGNED_OUT_MESSAGE);
      throw new MoodleError('ajax', `${methodname}: ${exc?.message ?? exc?.error ?? 'Moodle returned an error'}.`);
    }
    return (first?.data ?? null) as T;
  }
}
