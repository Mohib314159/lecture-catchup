/**
 * Back to Catch-up / Next lecture / Next planned task from the player.
 * First asks the service worker (MSG_NAV: it owns the app and study windows). If it does not
 * answer (older worker, or it was restarting), falls back to what a content script can do safely:
 * open the dashboard with the existing MSG_OPEN_DASHBOARD, or load the next Echo360 recording in
 * this tab. Only Echo360 https URLs are ever opened directly.
 */
import { MSG_NAV, MSG_OPEN_DASHBOARD, type NavAction, type RuntimeMsg } from '../../../../core/src/messages';

export type NavResult = 'sw' | 'fallback' | 'failed';

export interface NavDeps {
  send: (msg: RuntimeMsg) => Promise<unknown>;
  /** Navigate this tab (location.assign). */
  assign: (url: string) => void;
  timeoutMs?: number;
}

export interface NavTargets {
  lessonId?: string;
  nextLectureUrl?: string;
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
  const ms = deps.timeoutMs ?? 2500;
  const res = await withTimeout(deps.send({ type: MSG_NAV, action, ...(targets.lessonId ? { lessonId: targets.lessonId } : {}) }), ms);
  if (handled(res)) return 'sw';

  const openDashboard = async (): Promise<NavResult> =>
    handled(await withTimeout(deps.send({ type: MSG_OPEN_DASHBOARD }), ms)) ? 'fallback' : 'failed';

  if (action === 'next-lecture') {
    if (isEchoUrl(targets.nextLectureUrl)) {
      deps.assign(targets.nextLectureUrl);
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
  return openDashboard();
}
