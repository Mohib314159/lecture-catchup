/**
 * Back to Catch-up / Previous lecture / Next lecture / Next planned task from the player.
 * First asks the service worker (MSG_NAV: it owns the app and study windows). If it does not
 * answer (older worker, or it was restarting), falls back to what a content script can do safely:
 * open the dashboard with the existing MSG_OPEN_DASHBOARD, or load the next Echo360 recording in
 * this tab. Only Echo360 https URLs are ever opened directly.
 */
import { MSG_NAV, MSG_OPEN_DASHBOARD, type NavAction, type RuntimeMsg } from '../../../../core/src/messages';
import { NAV_LIMIT_MS } from '../../../../core/src/limit';

export type NavResult = 'sw' | 'fallback' | 'failed';

export interface NavDeps {
  send: (msg: RuntimeMsg) => Promise<unknown>;
  /** Navigate this tab (location.assign). */
  assign: (url: string) => void;
  timeoutMs?: number;
  /** Called once per navigate() with what the service worker said (reason set only for ok:false replies). */
  onDetail?: (d: { reason?: string; noReply: boolean }) => void;
}

/** Calm, short wording for the service worker's refusal codes (null: no specific wording). `restarted`: this page still runs the old copy. */
export function navFailureMessage(action: NavAction, d: { reason?: string; noReply: boolean }, restarted = true): string | null {
  if (d.noReply) return restarted ? 'Catch-up was updated: reload this page' : 'Catch-up did not answer. Press it again in a moment';
  switch (d.reason) {
    case 'no-next':
      return action === 'next-task' ? 'Nothing else is planned right now' : action === 'sheet' ? 'No open problem sheet for this lecture' : action === 'previous-lecture' ? 'There is no earlier lecture to go back to' : 'That was the last lecture in this module';
    case 'no-url':
      return action === 'previous-lecture' ? "Couldn't find a link for that lecture" : action === 'next-lecture' ? "The next lecture has no Echo360 link" : "Couldn't find a link for the next task";
    case 'no-lecture':
    case 'no-state':
      return "This lecture isn't in your dashboard yet: open the app once to import it";
    default:
      return null;
  }
}

export interface NavTargets {
  lessonId?: string;
  nextLectureUrl?: string;
  /** The lesson to go back to, and its link for when the service worker doesn't answer. */
  previousLessonId?: string;
  previousLectureUrl?: string;
  nextTask?: { kind: 'lecture' | 'sheet'; url?: string };
}

const ECHO_HOST = /(^|\.)echo360\.(org\.uk|org|org\.au|com)$/i;

export function isEchoUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ECHO_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(undefined);
      },
    );
  });
}

function handled(res: unknown): boolean {
  if (res === undefined || res === null) return false;
  if (typeof res === 'object' && (res as { ok?: unknown }).ok === false) return false;
  return true;
}

export async function navigate(action: NavAction, targets: NavTargets, deps: NavDeps): Promise<NavResult> {
  const ms = deps.timeoutMs ?? NAV_LIMIT_MS;
  // A synchronous throw (extension reloaded: "context invalidated") is the same as no reply.
  const sent = (async () => deps.send({ type: MSG_NAV, action, at: Date.now(), ...(targets.lessonId ? { lessonId: targets.lessonId } : {}), ...(action === 'previous-lecture' && targets.previousLessonId ? { toLessonId: targets.previousLessonId } : {}) }))();
  const res = await withTimeout(sent, ms);
  const reason = res && typeof res === 'object' && (res as { ok?: unknown }).ok === false ? (res as { reason?: unknown }).reason : undefined;
  deps.onDetail?.({ ...(typeof reason === 'string' ? { reason } : {}), noReply: res === undefined || res === null });
  if (handled(res)) return 'sw';
  // The worker answered with a definite "nothing to open": that is the truth, not a reason to guess locally.
  if (reason === 'no-next' || reason === 'no-url' || reason === 'no-lecture' || reason === 'no-state') return 'failed';

  const openDashboard = async (): Promise<NavResult> =>
    handled(await withTimeout((async () => deps.send({ type: MSG_OPEN_DASHBOARD }))(), ms)) ? 'fallback' : 'failed';

  if (action === 'next-lecture' || action === 'previous-lecture') {
    const url = action === 'next-lecture' ? targets.nextLectureUrl : targets.previousLectureUrl;
    if (isEchoUrl(url)) {
      deps.assign(url);
      return 'fallback';
    }
    return 'failed';
  }
  if (action === 'next-task') {
    const t = targets.nextTask;
    if (t?.kind === 'lecture' && isEchoUrl(t.url)) {
      deps.assign(t.url);
      return 'fallback';
    }
    // Sheets open in the app's workspace.
    return t ? openDashboard() : 'failed';
  }
  if (action === 'sheet') return openDashboard();
  return openDashboard();
}
