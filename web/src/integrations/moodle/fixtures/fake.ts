/** Test helpers: Response objects with a chosen final URL/type, and a routed fake fetch. No real network. */

export const ORIGIN = 'https://moodle.warwick.ac.uk';

export interface FakeResponseInit {
  status?: number;
  /** Final URL after redirects (Response.url). Defaults to the requested URL. */
  url?: string;
  type?: ResponseType;
  headers?: Record<string, string>;
}

export function fakeResponse(body: BodyInit | null, init: FakeResponseInit = {}): Response {
  const status = init.status ?? 200;
  const res = new Response(status === 304 || status === 204 ? null : body, { status, headers: init.headers });
  if (init.url !== undefined) Object.defineProperty(res, 'url', { value: init.url });
  if (init.type) Object.defineProperty(res, 'type', { value: init.type });
  return res;
}

export type Route = (url: URL, init: RequestInit | undefined) => Response | Promise<Response> | undefined;

export interface FakeFetch {
  fetch: typeof fetch;
  calls: { url: string; init?: RequestInit }[];
  /** Highest number of requests in flight at once. */
  maxInFlight: () => number;
}

/** A fetch that answers from `routes` (first match wins); unmatched URLs answer 404. Sets Response.url. */
export function fakeFetch(routes: Route[], opts: { delayMs?: number } = {}): FakeFetch {
  const calls: { url: string; init?: RequestInit }[] = [];
  let inFlight = 0;
  let max = 0;
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    calls.push({ url: url.href, init });
    inFlight++;
    max = Math.max(max, inFlight);
    try {
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      for (const r of routes) {
        const out = await r(url, init);
        if (out) {
          if (!out.url) Object.defineProperty(out, 'url', { value: url.href });
          return out;
        }
      }
      return fakeResponse('not found', { status: 404, url: url.href });
    } finally {
      inFlight--;
    }
  }) as typeof fetch;
  return { fetch: f, calls, maxInFlight: () => max };
}

/** Route helper: match pathname (and optional query predicate). */
export function on(path: string | RegExp, answer: (url: URL, init?: RequestInit) => Response | Promise<Response>, query?: (q: URLSearchParams) => boolean): Route {
  return (url, init) => {
    const ok = typeof path === 'string' ? url.pathname === path : path.test(url.pathname);
    if (!ok || (query && !query(url.searchParams))) return undefined;
    return answer(url, init);
  };
}

export const html = (body: string, init: FakeResponseInit = {}) => fakeResponse(body, { ...init, headers: { 'content-type': 'text/html; charset=utf-8', ...(init.headers ?? {}) } });
export const json = (body: string, init: FakeResponseInit = {}) => fakeResponse(body, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } });
export const pdf = (bytes: Uint8Array, init: FakeResponseInit = {}) =>
  fakeResponse(bytes as unknown as BodyInit, { ...init, headers: { 'content-type': 'application/pdf', 'content-length': String(bytes.length), ...(init.headers ?? {}) } });
