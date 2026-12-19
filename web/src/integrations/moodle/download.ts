/**
 * Authorised PDF download with strict validation. Nothing is cached unless ALL of these hold:
 *  - the request URL and the FINAL (post-redirect) URL are on the Moodle origin,
 *  - the content type is a PDF (or a generic binary type),
 *  - the bytes start with the %PDF- signature (within the first 1024 bytes, as the spec allows),
 *  - the size is under the cap (checked from Content-Length first, then while streaming).
 * Login/SSO HTML is recognised and reported as signed-out; anything else is "open the original".
 * Conditional requests (If-None-Match / If-Modified-Since) power "check for updates".
 */
import type { LibraryResource } from '@core';

export type DownloadFailure = 'signed-out' | 'not-pdf' | 'foreign-origin' | 'too-large' | 'http' | 'offline' | 'aborted' | 'not-file' | 'cache-full';

export class DownloadError extends Error {
  constructor(
    public reason: DownloadFailure,
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = 'DownloadError';
  }
}

/** Messages shown to the user. Plain, no URLs or secrets. */
export const FAILURE_TEXT: Record<DownloadFailure, string> = {
  'signed-out': 'Moodle needs you to sign in. Open Moodle in Edge, sign in, then try again.',
  'not-pdf': 'This is not a PDF, so it cannot be saved offline. Open the original on Moodle instead.',
  'foreign-origin': 'This file is hosted outside Moodle, so Catch-up will not download it. Open the original instead.',
  'too-large': 'This file is bigger than your offline storage limit. Open the original, or raise the limit in Settings.',
  http: 'Moodle did not send the file. Open the original on Moodle instead.',
  offline: 'You are offline. Try again when you are connected.',
  aborted: 'Download cancelled.',
  'not-file': 'This item is a Moodle page, not a file. Open it on Moodle instead.',
  'cache-full': 'Offline storage is full. Clear some files or raise the limit in Settings.',
};

export interface DownloadOptions {
  origin: string;
  maxBytes: number;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total?: number) => void;
  /** For conditional re-checks. */
  etag?: string;
  lastModified?: string;
  isOnline?: () => boolean;
}

export type DownloadResult =
  | { status: 'ok'; bytes: Uint8Array; mimeType: string; etag?: string; lastModified?: string; finalUrl: string }
  | { status: 'not-modified'; etag?: string; lastModified?: string };

const PDF_TYPES = /^(application\/(pdf|x-pdf|acrobat|octet-stream|force-download|download|binary)|binary\/octet-stream)$/;
const SIG = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/** True if '%PDF-' occurs within the first 1024 bytes. */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length - SIG.length, 1024);
  for (let i = 0; i <= end; i++) {
    let ok = true;
    for (let j = 0; j < SIG.length; j++) {
      if (bytes[i + j] !== SIG[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function cmidOf(url: string): string | undefined {
  try {
    const id = new URL(url).searchParams.get('id');
    return id && /^\d+$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

/** pluginfile URL on the origin with no query (no tokens), or undefined. */
export function cleanFileUrl(url: string | undefined, origin: string): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.origin !== new URL(origin).origin) return undefined;
    const path = u.pathname.replace(/^\/webservice\/pluginfile\.php\//, '/pluginfile.php/');
    if (!/\/pluginfile\.php\//.test(path)) return undefined;
    return `${u.origin}${path}`;
  } catch {
    return undefined;
  }
}

/**
 * The URL that downloads a resource's file, or null when it is not a file (links, pages, hand-ins).
 * File activities always go through view.php?redirect=1, which Moodle resolves to the CURRENT file
 * (so a replaced or renamed file is still found); folder and embedded files use their pluginfile URL.
 */
export function resourceDownloadUrl(r: Pick<LibraryResource, 'modType' | 'url' | 'fileUrl'>, origin: string): string | null {
  if (r.modType === 'resource') {
    const id = cmidOf(r.url);
    if (id && sameOrigin(r.url, origin)) return `${new URL(origin).origin}/mod/resource/view.php?id=${id}&redirect=1`;
  }
  if (r.modType === 'folder' || r.modType === 'file' || r.modType === 'resource') return cleanFileUrl(r.fileUrl, origin) ?? null;
  return null;
}

function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

function looksLikeLogin(html: string): boolean {
  return /id=["']page-login-|class=["'][^"']*\bnotloggedin\b|name=["']password["']|\/login\/index\.php|type=["']password["']/i.test(html);
}

function isAbort(e: unknown): boolean {
  return (e as { name?: string })?.name === 'AbortError';
}

export async function downloadPdf(url: string, o: DownloadOptions): Promise<DownloadResult> {
  const fetchFn = o.fetchFn ?? ((i: RequestInfo | URL, init?: RequestInit) => fetch(i, init));
  if (!sameOrigin(url, o.origin)) throw new DownloadError('foreign-origin', FAILURE_TEXT['foreign-origin']);
  if (o.isOnline && !o.isOnline()) throw new DownloadError('offline', FAILURE_TEXT.offline);
  if (o.signal?.aborted) throw new DownloadError('aborted', FAILURE_TEXT.aborted);

  const headers: Record<string, string> = {};
  if (o.etag) headers['If-None-Match'] = o.etag;
  if (o.lastModified) headers['If-Modified-Since'] = o.lastModified;

  let res: Response;
  try {
    res = await fetchFn(url, { credentials: 'include', redirect: 'follow', cache: 'no-store', headers, signal: o.signal });
  } catch (e) {
    if (isAbort(e) || o.signal?.aborted) throw new DownloadError('aborted', FAILURE_TEXT.aborted);
    try {
      const probe = await fetchFn(url, { credentials: 'include', redirect: 'manual', cache: 'no-store', signal: o.signal });
      if (probe.type === 'opaqueredirect') throw new DownloadError('signed-out', FAILURE_TEXT['signed-out']);
    } catch (pe) {
      if (pe instanceof DownloadError) throw pe;
    }
    throw new DownloadError('offline', FAILURE_TEXT.offline);
  }

  const finalUrl = res.url || url;
  if (!sameOrigin(finalUrl, o.origin)) {
    void res.body?.cancel().catch(() => undefined);
    // Sent to a sign-on host = signed out; sent anywhere else = a file we will not take.
    const host = (() => {
      try {
        return new URL(finalUrl).hostname;
      } catch {
        return '';
      }
    })();
    if (/(^|\.)(websignon|login|sso|idp|auth|shibboleth|adfs)\./i.test(host) || /login|signon|sso|saml/i.test(finalUrl)) {
      throw new DownloadError('signed-out', FAILURE_TEXT['signed-out']);
    }
    throw new DownloadError('foreign-origin', FAILURE_TEXT['foreign-origin']);
  }
  const etag = res.headers.get('etag') ?? undefined;
  const lastModified = res.headers.get('last-modified') ?? undefined;
  if (res.status === 304) return { status: 'not-modified', etag: etag ?? o.etag, lastModified: lastModified ?? o.lastModified };
  if (res.status === 401) throw new DownloadError('signed-out', FAILURE_TEXT['signed-out'], 401);
  if (!res.ok) {
    void res.body?.cancel().catch(() => undefined);
    throw new DownloadError('http', FAILURE_TEXT.http, res.status);
  }

  const ct = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (/html|xml/.test(ct)) {
    const text = await res.text().catch(() => '');
    throw new DownloadError(looksLikeLogin(text) ? 'signed-out' : 'not-pdf', looksLikeLogin(text) ? FAILURE_TEXT['signed-out'] : FAILURE_TEXT['not-pdf']);
  }
  if (ct && !PDF_TYPES.test(ct)) {
    void res.body?.cancel().catch(() => undefined);
    throw new DownloadError('not-pdf', FAILURE_TEXT['not-pdf']);
  }
  const lenHeader = res.headers.get('content-length');
  const total = lenHeader && /^\d+$/.test(lenHeader) ? parseInt(lenHeader, 10) : undefined;
  if (total !== undefined && total > o.maxBytes) {
    void res.body?.cancel().catch(() => undefined);
    throw new DownloadError('too-large', FAILURE_TEXT['too-large']);
  }

  let bytes: Uint8Array;
  try {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        loaded += value.length;
        if (loaded > o.maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new DownloadError('too-large', FAILURE_TEXT['too-large']);
        }
        chunks.push(value);
        o.onProgress?.(loaded, total);
      }
      bytes = new Uint8Array(loaded);
      let off = 0;
      for (const c of chunks) {
        bytes.set(c, off);
        off += c.length;
      }
    } else {
      bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > o.maxBytes) throw new DownloadError('too-large', FAILURE_TEXT['too-large']);
      o.onProgress?.(bytes.length, total);
    }
  } catch (e) {
    if (e instanceof DownloadError) throw e;
    if (isAbort(e) || o.signal?.aborted) throw new DownloadError('aborted', FAILURE_TEXT.aborted);
    throw new DownloadError('offline', FAILURE_TEXT.offline);
  }

  if (!hasPdfSignature(bytes)) {
    const head = new TextDecoder().decode(bytes.slice(0, 4096));
    if (looksLikeLogin(head)) throw new DownloadError('signed-out', FAILURE_TEXT['signed-out']);
    throw new DownloadError('not-pdf', FAILURE_TEXT['not-pdf']);
  }
  return { status: 'ok', bytes, mimeType: 'application/pdf', etag, lastModified, finalUrl };
}
