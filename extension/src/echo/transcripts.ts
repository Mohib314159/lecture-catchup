/**
 * Echo360 side of the opt-in transcript library (docs/TRANSCRIPTS.md). Runs inside the Echo360 page,
 * so requests are same-origin with the student's own session; nothing else is contacted and no
 * cookie, token or signed URL is read or stored. Also receives "jump to this moment" requests (seek.ts).
 */
// Relative core imports so vitest resolves them without an alias; esbuild bundles them either way.
import {
  MSG_SEEK,
  MSG_TRANSCRIPT_HAVE,
  MSG_TRANSCRIPT_PULL,
  MSG_TRANSCRIPT_SAVE,
  type TranscriptHaveReply,
  type TranscriptPullReply,
} from '../../../core/src/messages';
import { parseTranscript } from '../../../core/src/transcripts';
import type { send as sendFn } from '../lib/messages';
import { onRouteChange } from './route';
import { seekTo } from './seek';
import { lessonIdFromUrl } from './watch-tracker';

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
/** The player config embeds media ids as (often escaped) JSON. */
const MEDIA_RE = new RegExp(`\\\\?"mediaId\\\\?"\\s*:\\s*\\\\?"(${UUID})`, 'g');

export function mediaIdsInMarkup(html: string): string[] {
  return [...new Set([...html.matchAll(MEDIA_RE)].map((m) => m[1]))];
}

/** Media ids from requests the player itself has already made for this lesson. */
export function mediaIdsInRequests(urls: string[], lessonId: string): string[] {
  const re = new RegExp(`/lessons/([^/]+)/medias/(${UUID})(?:/|$|\\?)`);
  const out: string[] = [];
  for (const u of urls) {
    const m = re.exec(u);
    if (m && safeDecode(m[1]) === lessonId) out.push(m[2]);
  }
  return [...new Set(out)];
}

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export interface FetchDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  origin: string;
  /** Media ids already visible on the current page, if it is this lesson's. */
  pageMediaIds: () => string[];
}

const MAX_MEDIAS = 3;
const signedOut = (r: Response) => r.status === 401 || r.status === 403 || /\/(login|directlogin)\b/i.test(r.url ?? '');

export async function fetchTranscript(lessonId: string, deps: FetchDeps): Promise<TranscriptPullReply> {
  const lesson = encodeURIComponent(lessonId);
  const get = (path: string, accept: string) => deps.fetch(deps.origin + path, { credentials: 'include', headers: { Accept: accept } });
  try {
    let ids = deps.pageMediaIds();
    if (!ids.length) {
      const page = await get(`/lesson/${lesson}/classroom`, 'text/html');
      if (signedOut(page)) return { status: 'signed-out' };
      if (!page.ok) return { status: 'error' };
      ids = mediaIdsInMarkup(await page.text());
    }
    if (!ids.length) return { status: 'no-media' };
    let answered = false;
    for (const id of ids.slice(0, MAX_MEDIAS)) {
      const res = await get(`/api/ui/echoplayer/lessons/${lesson}/medias/${id}/transcript`, 'application/json');
      if (signedOut(res)) return { status: 'signed-out' };
      if (res.status === 404) {
        answered = true;
        continue;
      }
      if (!res.ok) continue;
      const cues = parseTranscript(await res.text());
      if (cues === undefined) continue;
      if (cues.length) return { status: 'ok', cues };
      answered = true;
    }
    return { status: answered ? 'none' : 'error' };
  } catch {
    return { status: 'error' };
  }
}

function pageDeps(lessonId: string): FetchDeps {
  return {
    fetch: (u, i) => fetch(u, i),
    origin: location.origin,
    pageMediaIds: () => {
      if (lessonIdFromUrl(location.href) !== lessonId) return [];
      const made = mediaIdsInRequests(performance.getEntriesByType?.('resource').map((e) => e.name) ?? [], lessonId);
      return made.length ? made : mediaIdsInMarkup(document.documentElement.innerHTML);
    },
  };
}

/** Waits before each automatic attempt: the player needs a moment to load its config. */
const AUTO_DELAYS_MS = [4000, 12_000, 30_000];

/** When a lesson is opened and saving is on, store its transcript once. Off: nothing is requested. */
export async function autoSave(
  lessonId: string,
  deps: {
    send: <T>(msg: Parameters<typeof sendFn>[0]) => Promise<T | undefined>;
    fetch: (lessonId: string) => Promise<TranscriptPullReply>;
    wait: (ms: number) => Promise<void>;
    current: () => boolean;
  },
): Promise<void> {
  for (const ms of AUTO_DELAYS_MS) {
    await deps.wait(ms);
    if (!deps.current()) return;
    const have = await deps.send<TranscriptHaveReply>({ type: MSG_TRANSCRIPT_HAVE, lessonId });
    if (!have?.enabled || have.have) return;
    const r = await deps.fetch(lessonId);
    if (r.status === 'ok' || r.status === 'none') {
      await deps.send({ type: MSG_TRANSCRIPT_SAVE, lessonId, status: r.status, cues: r.cues ?? [] });
      return;
    }
    if (r.status === 'signed-out') return;
  }
}

/* ---------------- wiring ---------------- */

export function installTranscripts(send: typeof sendFn): void {
  chrome.runtime.onMessage?.addListener((msg: unknown, sender, sendResponse) => {
    const m = msg as { type?: unknown; lessonId?: unknown; sec?: unknown };
    if (sender.id !== chrome.runtime.id || typeof m?.lessonId !== 'string') return undefined;
    if (m.type === MSG_SEEK && typeof m.sec === 'number' && Number.isFinite(m.sec) && m.sec >= 0) {
      const mine = lessonIdFromUrl(location.href) === m.lessonId || (window !== window.top && lessonIdFromUrl(document.referrer) === m.lessonId && !!document.querySelector('video'));
      if (!mine) return undefined;
      seekTo(m.lessonId, m.sec);
      sendResponse({ ok: true });
      return false;
    }
    if (m.type === MSG_TRANSCRIPT_PULL && window === window.top) {
      void fetchTranscript(m.lessonId, pageDeps(m.lessonId)).then(sendResponse);
      return true;
    }
    return undefined;
  });

  let current: string | undefined;
  onRouteChange((route) => {
    const lessonId = route.kind === 'lesson' ? route.lessonId : undefined;
    if (lessonId === current) return;
    current = lessonId;
    if (!lessonId) return;
    void autoSave(lessonId, {
      send,
      fetch: (id) => fetchTranscript(id, pageDeps(id)),
      wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      current: () => current === lessonId,
    });
  });
}
