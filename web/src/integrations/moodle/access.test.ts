import { describe, expect, it } from 'vitest';
import { MoodleAccess, type AccessOptions } from './access';
import { BytesAssembler, buildResponse, createTabFetch, type TabDeps } from './tab-transport';
import { withIdleTimeout } from './pool';
import { downloadReportJSON } from './diagnostics';
import { TransportSignedOut } from './transport-error';
import { downloadPdf, DownloadError, failureDetail, pluginfileLinks } from './download';
import { fakeFetch, fakeResponse, html, on, ORIGIN } from './fixtures/fake';
import { pdfBytes } from './fixtures/pages';
import type { MoodleFetchMsg, MoodleFetchReply, MoodleSessionReply } from '@core/messages';

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
class Sym extends Error {}
const opts: AccessOptions = { isSignInSymptom: (e) => e instanceof Sym, fromSession: (st) => (st === 'signed-out' ? new Error('SIGNED-OUT') : undefined) };

function deps(session: MoodleSessionReply, fetchReply?: (m: MoodleFetchMsg) => MoodleFetchReply) {
  const calls: string[] = [];
  const tab: TabDeps = {
    session: async () => (calls.push('session'), session),
    sendToTab: async (_id, m) => (calls.push('tab'), fetchReply?.(m)),
    listenPort: () => () => undefined,
    newId: () => 'id1',
  };
  return { calls, access: new MoodleAccess({ tab, now: () => 1000 }) };
}

describe('MoodleAccess fallback order', () => {
  it('direct fetch works: no warm-up', async () => {
    const d = deps({ ok: true, state: 'signed-in', tabId: 1 });
    expect(await d.access.run(async () => 'ok', opts)).toBe('ok');
    expect(d.calls).toEqual([]);
  });

  it('symptom -> warm-up -> direct retry succeeds', async () => {
    const d = deps({ ok: true, state: 'signed-in', tabId: 1 });
    let n = 0;
    const seen: (typeof fetch | undefined)[] = [];
    const r = await d.access.run(async (f) => (seen.push(f), ++n === 1 ? Promise.reject(new Sym()) : 'ok'), opts);
    expect(r).toBe('ok');
    expect(d.calls).toEqual(['session']);
    expect(seen.every((f) => f === undefined)).toBe(true);
  });

  it('symptom twice -> tab transport, remembered for the next run', async () => {
    const d = deps({ ok: true, state: 'signed-in', tabId: 1 });
    const modes: string[] = [];
    const attempt = async (f: typeof fetch | undefined) => {
      modes.push(f ? 'tab' : 'direct');
      if (!f) throw new Sym();
      return 'ok';
    };
    expect(await d.access.run(attempt, opts)).toBe('ok');
    expect(modes).toEqual(['direct', 'direct', 'tab']);
    modes.length = 0;
    expect(await d.access.run(attempt, opts)).toBe('ok');
    expect(modes).toEqual(['tab']);
  });

  it('signed-out only when the session says so', async () => {
    const d = deps({ ok: false, state: 'signed-out' });
    await expect(d.access.run(async () => Promise.reject(new Sym()), opts)).rejects.toThrow('SIGNED-OUT');
    const e = deps({ ok: false, state: 'error' });
    await expect(e.access.run(async () => Promise.reject(new Sym()), opts)).rejects.toBeInstanceOf(Sym);
  });

  it('non-symptom errors pass straight through', async () => {
    const d = deps({ ok: true, state: 'signed-in', tabId: 1 });
    await expect(d.access.run(async () => Promise.reject(new Error('boom')), opts)).rejects.toThrow('boom');
    expect(d.calls).toEqual([]);
  });
});

describe('tab transport', () => {
  it('reassembles out-of-order chunks and refuses oversize', () => {
    const a = new BytesAssembler(100);
    a.add({ seq: 1, b64: b64(new Uint8Array([4, 5])), last: true });
    expect(a.complete).toBe(false);
    a.add({ seq: 0, b64: b64(new Uint8Array([1, 2, 3])), last: false });
    expect([...a.bytes()]).toEqual([1, 2, 3, 4, 5]);
    expect(() => new BytesAssembler(2).add({ seq: 0, b64: b64(new Uint8Array(3)), last: true })).toThrow('too-large');
  });

  it('text reply becomes a Response with the final url', async () => {
    const d = deps({ ok: true, state: 'signed-in', tabId: 7 }, (m) => ({ ok: true, status: 200, url: m.url + '#final', contentType: 'text/html', text: '<p>hi</p>' }));
    const f = createTabFetch(d.access['deps'].tab);
    const res = await f(`${ORIGIN}/my/`);
    expect(res.url).toBe(`${ORIGIN}/my/#final`);
    expect(await res.text()).toBe('<p>hi</p>');
    expect(res.headers.get('content-type')).toBe('text/html');
  });

  it('bytes arrive over the port', async () => {
    let onChunk: ((c: { seq: number; b64: string; last: boolean }) => void) | undefined;
    const tab: TabDeps = {
      session: async () => ({ ok: true, state: 'signed-in', tabId: 7 }),
      sendToTab: async (_i, m) => {
        onChunk!({ seq: 0, b64: b64(pdfBytes()), last: true });
        return { ok: true, status: 200, url: m.url, contentType: 'application/x-forcedownload', size: pdfBytes().length };
      },
      listenPort: (_n, c) => ((onChunk = c), () => undefined),
      newId: () => 'x',
    };
    const res = await createTabFetch(tab)(`${ORIGIN}/x`, { lcBytes: true } as RequestInit);
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...pdfBytes()]);
  });

  it('signed-out session throws TransportSignedOut; 304 builds without a body', async () => {
    const tab: TabDeps = { session: async () => ({ ok: false, state: 'signed-out' }), sendToTab: async () => undefined, listenPort: () => () => undefined, newId: () => 'x' };
    await expect(createTabFetch(tab)(`${ORIGIN}/x`)).rejects.toBeInstanceOf(TransportSignedOut);
    expect(buildResponse({ ok: false, status: 304, url: ORIGIN, contentType: '' }, null).status).toBe(304);
  });
});

describe('downloads accept by signature', () => {
  for (const ct of ['application/x-forcedownload', 'application/octet-stream', '', 'application/x-download']) {
    it(`accepts PDF bytes labelled "${ct}"`, async () => {
      const f = fakeFetch([on('/mod/resource/view.php', () => fakeResponse(pdfBytes() as unknown as BodyInit, { headers: ct ? { 'content-type': ct } : {} }))]);
      const r = await downloadPdf(`${ORIGIN}/mod/resource/view.php?id=1&redirect=1`, { origin: ORIGIN, maxBytes: 1e6, fetchFn: f.fetch });
      expect(r.status).toBe('ok');
    });
  }

  it('rejects HTML and records a report', async () => {
    const f = fakeFetch([on('/mod/resource/view.php', () => html('<html>viewer</html>'))]);
    const e = await downloadPdf(`${ORIGIN}/mod/resource/view.php?id=1`, { origin: ORIGIN, maxBytes: 1e6, fetchFn: f.fetch }).catch((x) => x);
    expect(e).toBeInstanceOf(DownloadError);
    expect(e.report.contentType).toBe('text/html');
    expect(failureDetail(e.reason, e.report)).toMatch(/web page/);
  });

  it('falls back to the resource page and its pluginfile link', async () => {
    const f = fakeFetch([
      on('/mod/resource/view.php', (u) =>
        u.searchParams.get('redirect') ? fakeResponse('', { url: 'https://cdn.example.com/x.pdf' }) : html(`<object data="${ORIGIN}/pluginfile.php/1/mod_resource/content/1/a.pdf?forcedownload=1&amp;x=2"></object>`),
      ),
      on(/^\/pluginfile\.php\//, () => fakeResponse(pdfBytes() as unknown as BodyInit, { headers: { 'content-type': 'application/x-forcedownload' } })),
    ]);
    const r = await downloadPdf(`${ORIGIN}/mod/resource/view.php?id=1&redirect=1`, { origin: ORIGIN, maxBytes: 1e6, fetchFn: f.fetch });
    expect(r.status).toBe('ok');
    expect(pluginfileLinks('<a href="https://evil.example/pluginfile.php/1">x</a>', ORIGIN)).toEqual([]);
  });

  it('foreign host is named in the reason', async () => {
    const f = fakeFetch([on('/mod/resource/view.php', () => fakeResponse('x', { url: 'https://files.example.com/a.pdf' }))]);
    const e = await downloadPdf(`${ORIGIN}/mod/resource/view.php?id=1`, { origin: ORIGIN, maxBytes: 1e6, fetchFn: f.fetch }).catch((x) => x);
    expect(failureDetail(e.reason, e.report)).toContain('files.example.com');
  });
});

describe('download report redaction', () => {
  it('keeps the cause, drops queries, file names and secrets', () => {
    const out = downloadReportJSON({
      generatedAt: 'now',
      downloaderVersion: 2,
      failures: [{ failure: 'not-pdf', at: 't', report: { status: 200, finalHost: 'moodle.warwick.ac.uk', finalPath: '/pluginfile.php/1/a/u1234567-name.pdf?sesskey=abcDEF123', contentType: 'text/html', headHex: '3c 21 44 4f' } }],
    });
    expect(out).toContain('"finalHost": "moodle.warwick.ac.uk"');
    expect(out).toContain('3c 21 44 4f');
    expect(out).not.toMatch(/sesskey|abcDEF123|u1234567|name\.pdf/);
  });
});

describe('queue resistance to a hung download', () => {
  it('abandons a download that makes no progress', async () => {
    const t0 = Date.now();
    await expect(withIdleTimeout(30, undefined, () => new Promise(() => undefined), () => new Error('TIMEOUT'))).rejects.toThrow('TIMEOUT');
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('progress keeps it alive; abort signal propagates', async () => {
    const r = await withIdleTimeout(40, undefined, async (_s, touch) => {
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 20));
        touch();
      }
      return 'done';
    }, () => new Error('TIMEOUT'));
    expect(r).toBe('done');
    const c = new AbortController();
    c.abort();
    await expect(withIdleTimeout(1000, c.signal, () => new Promise(() => undefined), () => new Error('TIMEOUT'))).rejects.toThrow();
  });
});
