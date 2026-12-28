/**
 * Authorised PDF download with strict validation. Nothing is cached unless ALL of these hold:
 *  - the request URL is on the Moodle origin, and the FINAL (post-redirect) URL is on the Moodle origin
 *    or on one of Warwick Moodle's exact file-storage hosts (TRUSTED_FILE_HOSTS; Moodle redirects file
 *    downloads there with a short-lived signed URL, which is never stored or logged),
 *  - the content type is not HTML/XML (otherwise only advisory: Moodle force-downloads use odd types),
 *  - the bytes start with the %PDF- signature (within the first 1024 bytes, as the spec allows),
 *  - the size is under the cap (checked from Content-Length first, then while streaming).
 * Login/SSO HTML is recognised and reported as signed-out; anything else is "open the original".
 * Conditional requests (If-None-Match / If-Modified-Since) power "check for updates".
 */
import type { LibraryResource } from '@core';
import { TransportSignedOut } from './transport-error';

/**
 * Exact hosts Warwick Moodle hands file downloads to (signed S3 redirects from pluginfile.php). Exact
 * match only, https only: no wildcards, no other bucket, no other host. Must match the extension's
 * host_permissions so the redirected request is readable.
 */
export const TRUSTED_FILE_HOSTS: readonly string[] = ['uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com'];

/** True for an https URL on an exact trusted file-storage host (default port, no embedded credentials). */
export function isTrustedFileUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && TRUSTED_FILE_HOSTS.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export type DownloadFailure = 'signed-out' | 'not-pdf' | 'foreign-origin' | 'too-large' | 'http' | 'offline' | 'aborted' | 'not-file' | 'cache-full' | 'timeout';

/** What a failed download looked like, safe to share: no URLs with queries, no cookies, no body text. */
export interface DownloadReport {
  reason: DownloadFailure;
  status?: number;
  /** Host only (e.g. 'moodle.warwick.ac.uk'); for a cross-host redirect this is where it went. */
  finalHost?: string;
  /** Final URL path without query (pluginfile paths contain no secrets once the query is dropped). */
  finalPath?: string;
  contentType?: string;
  /** First bytes of the body as hex (max 16), to tell a PDF from an HTML page. */
  headHex?: string;
  /** Which fetch route produced it. */
  via?: string;
}

export class DownloadError extends Error {
  report?: DownloadReport;
  constructor(
    public reason: DownloadFailure,
    message: string,
    public status?: number,
    report?: Partial<DownloadReport>,
  ) {
    super(message);
    this.name = 'DownloadError';
    this.report = { reason, status, ...report };
  }
}

/** Plain reason shown next to a failed resource (adds the host for a cross-host redirect). */
export function failureDetail(reason: DownloadFailure, report?: Partial<DownloadReport>): string {
  switch (reason) {
    case 'not-pdf':
      return /html|xml/i.test(report?.contentType ?? '') ? 'Moodle sent a web page instead of a PDF' : 'The file is not a PDF';
    case 'foreign-origin':
      return report?.finalHost ? `Moved to another server (${report.finalHost})` : 'Moved to another server';
    case 'http':
      return report?.status ? `Moodle answered HTTP ${report.status}` : 'Moodle did not send the file';
    case 'signed-out':
      return 'Signed out of Moodle';
    case 'too-large':
      return 'Larger than your offline storage limit';
    default:
      return FAILURE_TEXT[reason];
  }
}

/** Messages shown to the user. Plain, no URLs or secrets. */
export const FAILURE_TEXT: Record<DownloadFailure, string> = {
  'signed-out': 'Moodle needs you to sign in. Open Moodle in this browser, sign in, then try again.',
  'not-pdf': 'This is not a PDF, so it cannot be saved offline. Open the original on Moodle instead.',
  'foreign-origin': 'This file is hosted outside Moodle, so Catch-up will not download it. Open the original instead.',
  'too-large': 'This file is bigger than your offline storage limit. Open the original, or raise the limit in Settings.',
  http: 'Moodle did not send the file. Open the original on Moodle instead.',
  offline: 'You are offline. Try again when you are connected.',
  aborted: 'Download cancelled.',
  'not-file': 'This item is a Moodle page, not a file. Open it on Moodle instead.',
  timeout: 'Moodle took too long to send this file. It will be retried automatically.',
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

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}
export function hexOf(b: Uint8Array): string {
  return Array.from(b.slice(0, 16), (x) => x.toString(16).padStart(2, '0')).join(' ');
}

function looksLikeLogin(html: string): boolean {
  return /id=["']page-login-|class=["'][^"']*\bnotloggedin\b|name=["']password["']|\/login\/index\.php|type=["']password["']/i.test(html);
}

function isAbort(e: unknown): boolean {
  return (e as { name?: string })?.name === 'AbortError';
}

/** pluginfile.php links on a Moodle resource page (embed pages use <object data>, <iframe src>, <a href>). */
export function pluginfileLinks(html: string, origin: string): string[] {
  const out: string[] = [];
  const re = /(?:href|src|data)\s*=\s*["']([^"']*pluginfile\.php[^"']*)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, '&'), origin);
      if (u.origin !== new URL(origin).origin) continue;
      u.hash = '';
      if (!out.includes(u.href)) out.push(u.href);
    } catch {
      /* skip */
    }
  }
  return out;
}

/**
 * Download a file. For a resource's view.php?redirect=1 URL that ends on another host or on an HTML page,
 * also try the resource page itself (no redirect) and follow a pluginfile link found on it.
 */
export async function downloadPdf(url: string, o: DownloadOptions): Promise<DownloadResult> {
  try {
    return await downloadOnce(url, o, 'direct');
  } catch (e) {
    if (!(e instanceof DownloadError) || (e.reason !== 'foreign-origin' && e.reason !== 'not-pdf' && e.reason !== 'http')) throw e;
    if (!/\/mod\/resource\/view\.php/.test(url) || !/[?&]redirect=1/.test(url)) throw e;
    const fetchFn = o.fetchFn ?? ((i: RequestInfo | URL, init?: RequestInit) => fetch(i, init));
    try {
      const page = new URL(url);
      page.searchParams.delete('redirect');
      const res = await fetchFn(page.href, { credentials: 'include', redirect: 'follow', cache: 'no-store', signal: o.signal });
      if (!sameOrigin(res.url || page.href, o.origin) || !res.ok) throw e;
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!/html/.test(ct)) throw e;
      const links = pluginfileLinks(await res.text(), o.origin);
      for (const link of links.slice(0, 3)) {
        try {
          return await downloadOnce(link, o, 'resource-page');
        } catch (e2) {
          if (e2 instanceof DownloadError && (e2.reason === 'aborted' || e2.reason === 'too-large' || e2.reason === 'offline')) throw e2;
        }
      }
    } catch (e3) {
      if (e3 instanceof DownloadError && e3 !== e && (e3.reason === 'aborted' || e3.reason === 'offline')) throw e3;
    }
    throw e;
  }
}

async function downloadOnce(url: string, o: DownloadOptions, via: string): Promise<DownloadResult> {
  const fetchFn = o.fetchFn ?? ((i: RequestInfo | URL, init?: RequestInit) => fetch(i, init));
  if (!sameOrigin(url, o.origin)) throw new DownloadError('foreign-origin', FAILURE_TEXT['foreign-origin']);
  if (o.isOnline && !o.isOnline()) throw new DownloadError('offline', FAILURE_TEXT.offline);
  if (o.signal?.aborted) throw new DownloadError('aborted', FAILURE_TEXT.aborted);

  const headers: Record<string, string> = {};
  if (o.etag) headers['If-None-Match'] = o.etag;
  if (o.lastModified) headers['If-Modified-Since'] = o.lastModified;

  let res: Response;
  try {
    res = await fetchFn(url, { credentials: 'include', redirect: 'follow', cache: 'no-store', headers, signal: o.signal, lcBytes: true, lcMaxBytes: o.maxBytes } as RequestInit);
  } catch (e) {
    if (isAbort(e) || o.signal?.aborted) throw new DownloadError('aborted', FAILURE_TEXT.aborted);
    if (e instanceof TransportSignedOut) throw new DownloadError('signed-out', FAILURE_TEXT['signed-out']);
    try {
      const probe = await fetchFn(url, { credentials: 'include', redirect: 'manual', cache: 'no-store', signal: o.signal });
      if (probe.type === 'opaqueredirect') throw new DownloadError('signed-out', FAILURE_TEXT['signed-out']);
    } catch (pe) {
      if (pe instanceof DownloadError) throw pe;
    }
    throw new DownloadError('offline', FAILURE_TEXT.offline);
  }

  const finalUrl = res.url || url;
  // A redirect from Moodle to its own file storage is how Warwick serves files: allowed, but only to the
  // exact storage hosts. The signed URL itself is never returned, stored or reported (host only).
  const viaStorage = !sameOrigin(finalUrl, o.origin) && isTrustedFileUrl(finalUrl);
  if (!sameOrigin(finalUrl, o.origin) && !viaStorage) {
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
      throw new DownloadError('signed-out', FAILURE_TEXT['signed-out'], undefined, { finalHost: host, via });
    }
    throw new DownloadError('foreign-origin', FAILURE_TEXT['foreign-origin'], undefined, { finalHost: host, finalPath: pathOf(finalUrl), via });
  }
  const etag = res.headers.get('etag') ?? undefined;
  const lastModified = res.headers.get('last-modified') ?? undefined;
  if (res.status === 304) return { status: 'not-modified', etag: etag ?? o.etag, lastModified: lastModified ?? o.lastModified };
  if (res.status === 401) throw new DownloadError('signed-out', FAILURE_TEXT['signed-out'], 401);
  const ct = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const host = hostOf(finalUrl);
  const base: Partial<DownloadReport> = { finalHost: host, finalPath: viaStorage ? undefined : pathOf(finalUrl), contentType: ct, via: viaStorage ? `${via}+storage` : via };
  if (!res.ok) {
    void res.body?.cancel().catch(() => undefined);
    throw new DownloadError('http', FAILURE_TEXT.http, res.status, base);
  }

  // The %PDF- signature is authoritative; the content type is advisory (Moodle force-downloads send
  // application/x-forcedownload and friends). Only HTML/XML is rejected before reading the bytes.
  if (/html|xml/.test(ct)) {
    const text = await res.text().catch(() => '');
    const login = looksLikeLogin(text);
    throw new DownloadError(login ? 'signed-out' : 'not-pdf', login ? FAILURE_TEXT['signed-out'] : FAILURE_TEXT['not-pdf'], res.status, { ...base, headHex: hexOf(new TextEncoder().encode(text.slice(0, 16))) });
  }
  const lenHeader = res.headers.get('content-length');
  const total = lenHeader && /^\d+$/.test(lenHeader) ? parseInt(lenHeader, 10) : undefined;
  if (total !== undefined && total > o.maxBytes) {
    void res.body?.cancel().catch(() => undefined);
    throw new DownloadError('too-large', FAILURE_TEXT['too-large'], undefined, base);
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
    if (looksLikeLogin(head)) throw new DownloadError('signed-out', FAILURE_TEXT['signed-out'], res.status, base);
    throw new DownloadError('not-pdf', FAILURE_TEXT['not-pdf'], res.status, { ...base, headHex: hexOf(bytes.slice(0, 16)) });
  }
  // Report the Moodle URL that was asked for, never the signed storage URL.
  return { status: 'ok', bytes, mimeType: 'application/pdf', etag, lastModified, finalUrl: viaStorage ? url : finalUrl };
}
