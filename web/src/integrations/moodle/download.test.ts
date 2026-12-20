import { describe, expect, it } from 'vitest';
import { cleanFileUrl, downloadPdf, DownloadError, hasPdfSignature, isTrustedFileUrl, resourceDownloadUrl, TRUSTED_FILE_HOSTS } from './download';
import manifestRaw from '../../../../extension/manifest.json?raw';
import { fakeFetch, fakeResponse, html, on, ORIGIN, pdf } from './fixtures/fake';
import { LOGIN_HTML, pdfBytes } from './fixtures/pages';

const URL1 = `${ORIGIN}/mod/resource/view.php?id=203&redirect=1`;
const FINAL = `${ORIGIN}/pluginfile.php/88203/mod_resource/content/3/ps2.pdf`;
const MB = 1024 * 1024;

async function fails(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DownloadError);
    return (e as DownloadError).reason;
  }
  throw new Error('expected a DownloadError');
}

describe('downloadPdf validation', () => {
  it('accepts a PDF from the Moodle origin after a same-origin redirect', async () => {
    const f = fakeFetch([on('/mod/resource/view.php', () => pdf(pdfBytes(), { url: FINAL, headers: { etag: '"abc"', 'last-modified': 'Mon, 05 Oct 2026 10:00:00 GMT' } }))]);
    const progress: number[] = [];
    const r = await downloadPdf(URL1, { origin: ORIGIN, maxBytes: 5 * MB, fetchFn: f.fetch, onProgress: (n) => progress.push(n) });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.finalUrl).toBe(FINAL);
    expect(r.etag).toBe('"abc"');
    expect(new TextDecoder().decode(r.bytes.slice(0, 5))).toBe('%PDF-');
    expect(progress.at(-1)).toBe(r.bytes.length);
    expect(f.calls[0].init?.credentials).toBe('include');
  });

  it('accepts application/octet-stream when the bytes are a PDF', async () => {
    const f = fakeFetch([on('/mod/resource/view.php', () => fakeResponse(pdfBytes() as unknown as BodyInit, { url: FINAL, headers: { 'content-type': 'application/octet-stream' } }))]);
    const r = await downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: f.fetch });
    expect(r.status).toBe('ok');
  });

  it('rejects the login page (never caches login HTML), even when it is labelled as a PDF', async () => {
    const asHtml = fakeFetch([on('/mod/resource/view.php', () => html(LOGIN_HTML, { url: `${ORIGIN}/login/index.php` }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: asHtml.fetch }))).toBe('signed-out');
    const mislabelled = fakeFetch([on('/mod/resource/view.php', () => fakeResponse(LOGIN_HTML, { url: FINAL, headers: { 'content-type': 'application/pdf' } }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: mislabelled.fetch }))).toBe('signed-out');
  });

  it('rejects other HTML and non-PDF files as "open the original"', async () => {
    const page = fakeFetch([on('/mod/resource/view.php', () => html('<html><body>Embedded viewer</body></html>'))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: page.fetch }))).toBe('not-pdf');
    const docx = fakeFetch([on('/mod/resource/view.php', () => fakeResponse('PK\u0003\u0004', { url: FINAL, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: docx.fetch }))).toBe('not-pdf');
    const fake = fakeFetch([on('/mod/resource/view.php', () => fakeResponse('not really a pdf', { url: FINAL, headers: { 'content-type': 'application/pdf' } }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: fake.fetch }))).toBe('not-pdf');
  });

  it('rejects a redirect to a foreign origin, and treats a sign-on host as signed out', async () => {
    const foreign = fakeFetch([on('/mod/resource/view.php', () => pdf(pdfBytes(), { url: 'https://files.example.com/ps2.pdf' }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: foreign.fetch }))).toBe('foreign-origin');
    const sso = fakeFetch([on('/mod/resource/view.php', () => html('<form><input type="password"></form>', { url: 'https://websignon.warwick.ac.uk/origin/hs?shire=x' }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: sso.fetch }))).toBe('signed-out');
  });

  it('never requests a URL outside the Moodle origin', async () => {
    const f = fakeFetch([]);
    expect(await fails(downloadPdf('https://evil.example.com/x.pdf', { origin: ORIGIN, maxBytes: MB, fetchFn: f.fetch }))).toBe('foreign-origin');
    expect(f.calls).toHaveLength(0);
  });

  it('rejects files over the cap, from Content-Length or while streaming', async () => {
    const big = pdfBytes('x'.repeat(4000));
    const declared = fakeFetch([on('/mod/resource/view.php', () => pdf(big, { url: FINAL }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: 1000, fetchFn: declared.fetch }))).toBe('too-large');
    const undeclared = fakeFetch([on('/mod/resource/view.php', () => fakeResponse(big as unknown as BodyInit, { url: FINAL, headers: { 'content-type': 'application/pdf' } }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: 1000, fetchFn: undeclared.fetch }))).toBe('too-large');
  });

  it('sends conditional headers and reports not-modified on 304', async () => {
    const f = fakeFetch([on('/mod/resource/view.php', () => fakeResponse(null, { status: 304, url: FINAL, headers: { etag: '"abc"' } }))]);
    const r = await downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: f.fetch, etag: '"abc"', lastModified: 'Mon, 05 Oct 2026 10:00:00 GMT' });
    expect(r).toEqual({ status: 'not-modified', etag: '"abc"', lastModified: 'Mon, 05 Oct 2026 10:00:00 GMT' });
    const headers = f.calls[0].init?.headers as Record<string, string>;
    expect(headers['If-None-Match']).toBe('"abc"');
    expect(headers['If-Modified-Since']).toBe('Mon, 05 Oct 2026 10:00:00 GMT');
  });

  it('tells signed-out from offline when fetch itself fails', async () => {
    const blocked = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      if (init?.redirect === 'manual') return fakeResponse(null, { status: 200, type: 'opaqueredirect' });
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: blocked }))).toBe('signed-out');
    const down = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: down }))).toBe('offline');
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: down, isOnline: () => false }))).toBe('offline');
  });

  it('can be cancelled', async () => {
    const ctrl = new AbortController();
    const f = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      ctrl.abort();
      if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      return pdf(pdfBytes());
    }) as typeof fetch;
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: f, signal: ctrl.signal }))).toBe('aborted');
  });
});

describe('download URLs', () => {
  it('uses view.php?redirect=1 for file activities and clean pluginfile URLs for folder files', () => {
    expect(resourceDownloadUrl({ modType: 'resource', url: `${ORIGIN}/mod/resource/view.php?id=203`, fileUrl: FINAL }, ORIGIN)).toBe(URL1);
    expect(resourceDownloadUrl({ modType: 'folder', url: `${ORIGIN}/mod/folder/view.php?id=208`, fileUrl: `${ORIGIN}/pluginfile.php/1/mod_folder/content/4/a.pdf?forcedownload=1` }, ORIGIN)).toBe(
      `${ORIGIN}/pluginfile.php/1/mod_folder/content/4/a.pdf`,
    );
    expect(resourceDownloadUrl({ modType: 'url', url: `${ORIGIN}/mod/url/view.php?id=207` }, ORIGIN)).toBeNull();
    expect(resourceDownloadUrl({ modType: 'assign', url: `${ORIGIN}/mod/assign/view.php?id=205` }, ORIGIN)).toBeNull();
    expect(resourceDownloadUrl({ modType: 'folder', url: `${ORIGIN}/mod/folder/view.php?id=208`, fileUrl: 'https://evil.example.com/pluginfile.php/1/a.pdf' }, ORIGIN)).toBeNull();
  });
  it('strips tokens and query strings from file URLs', () => {
    expect(cleanFileUrl(`${ORIGIN}/webservice/pluginfile.php/1/mod_folder/content/0/a.pdf?token=SECRET`, ORIGIN)).toBe(`${ORIGIN}/pluginfile.php/1/mod_folder/content/0/a.pdf`);
    expect(cleanFileUrl(`${ORIGIN}/mod/resource/view.php?id=1`, ORIGIN)).toBeUndefined();
  });
  it('finds the PDF signature within the first 1024 bytes only', () => {
    expect(hasPdfSignature(pdfBytes())).toBe(true);
    expect(hasPdfSignature(new TextEncoder().encode(`\n\n%PDF-1.4`))).toBe(true);
    expect(hasPdfSignature(new TextEncoder().encode(`${' '.repeat(2000)}%PDF-1.4`))).toBe(false);
  });
});

describe('Warwick file-storage redirects', () => {
  const S3 = 'https://uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com';
  const SIGNED = `${S3}/ab/cd/abcd1234?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef&X-Amz-Expires=300`;

  it('accepts a PDF that Moodle redirects to its exact storage host, and never returns the signed URL', async () => {
    const f = fakeFetch([on('/mod/resource/view.php', () => fakeResponse(pdfBytes() as unknown as BodyInit, { url: SIGNED, headers: { 'content-type': 'application/x-forcedownload' } }))]);
    const out = await downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: f.fetch });
    expect(out.status).toBe('ok');
    if (out.status !== 'ok') return;
    expect(hasPdfSignature(out.bytes)).toBe(true);
    expect(out.finalUrl).toBe(URL1);
    expect(out.finalUrl).not.toContain('amazonaws');
    expect(out.finalUrl).not.toContain('Signature');
  });

  it('still validates what storage sends: signature, HTML, size', async () => {
    const notPdf = fakeFetch([on('/mod/resource/view.php', () => fakeResponse('just bytes', { url: SIGNED, headers: { 'content-type': 'application/octet-stream' } }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: notPdf.fetch }))).toBe('not-pdf');
    const page = fakeFetch([on('/mod/resource/view.php', () => html('<html><body>AccessDenied</body></html>', { url: SIGNED }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: page.fetch }))).toBe('not-pdf');
    const big = new Uint8Array(2 * MB);
    big.set(pdfBytes().slice(0, 8));
    const huge = fakeFetch([on('/mod/resource/view.php', () => fakeResponse(big as unknown as BodyInit, { url: SIGNED, headers: { 'content-type': 'application/pdf' } }))]);
    expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: huge.fetch }))).toBe('too-large');
  });

  it('reports storage failures by host only (no path, no query)', async () => {
    const f = fakeFetch([on('/mod/resource/view.php', () => fakeResponse('x', { status: 403, url: SIGNED, headers: { 'content-type': 'application/octet-stream' } }))]);
    try {
      await downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: f.fetch });
      throw new Error('expected failure');
    } catch (e) {
      const r = (e as DownloadError).report!;
      expect(r.reason).toBe('http');
      expect(r.finalHost).toBe('uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com');
      expect(r.finalPath).toBeUndefined();
      expect(JSON.stringify(r)).not.toContain('Signature');
    }
  });

  it('rejects every other destination, including look-alikes', async () => {
    const bad = [
      'https://files.example.com/a.pdf',
      'https://other-bucket.s3.eu-west-2.amazonaws.com/a.pdf',
      'https://s3.eu-west-2.amazonaws.com/uow-main-mdl-prd-sitedata/a.pdf',
      'https://uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com.evil.example/a.pdf',
      'https://evil-uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com/a.pdf',
      'http://uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com/a.pdf',
      'https://uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com:8443/a.pdf',
      'https://user:pw@uow-main-mdl-prd-sitedata.s3.eu-west-2.amazonaws.com/a.pdf',
    ];
    for (const dest of bad) {
      expect(isTrustedFileUrl(dest), dest).toBe(false);
      const f = fakeFetch([on('/mod/resource/view.php', () => pdf(pdfBytes(), { url: dest }))]);
      expect(await fails(downloadPdf(URL1, { origin: ORIGIN, maxBytes: MB, fetchFn: f.fetch })), dest).toBe('foreign-origin');
    }
  });

  it('never starts a download on the storage host itself (only via Moodle)', async () => {
    const f = fakeFetch([on('/ab/cd/', () => pdf(pdfBytes(), { url: SIGNED }))]);
    expect(await fails(downloadPdf(SIGNED, { origin: ORIGIN, maxBytes: MB, fetchFn: f.fetch }))).toBe('foreign-origin');
  });

  it('the trusted host list matches the extension host permission exactly', async () => {
    const manifest = JSON.parse(manifestRaw) as { host_permissions: string[] };
    for (const h of TRUSTED_FILE_HOSTS) expect(manifest.host_permissions).toContain(`https://${h}/*`);
    expect(manifest.host_permissions.filter((p) => /amazonaws/.test(p))).toEqual(TRUSTED_FILE_HOSTS.map((h) => `https://${h}/*`));
  });
});
