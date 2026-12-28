/**
 * Handoff to the user's own ChatGPT: copy the prepared prompt, then open/focus THE ChatGPT window
 * (extension: the service worker's single managed popup, docked beside the app; website: one named
 * popup) or, for the desktop app, tell the user to press Alt+Space and paste. Nothing is typed into
 * ChatGPT, nothing is sent for the user, no token or cookie is touched. Approved files are offered as
 * files to save or drag; they are never uploaded by Catch-up.
 */
import { MSG_ASSISTANT_WINDOW, STORE_EDITION, type AssistantWindowReply } from '@core';
import { isExtension } from '../store';
import { sendToWorkerDetailed } from '../workspace';
import { getResourceBlob } from '../library';
import { renderPagePng } from './page-image';
import type { AssistantProvider, ProviderRequest, SendResult } from './provider';
import type { AttachmentRef } from './types';

export const CHATGPT_HOME = 'https://chatgpt.com/';
const WEB_WINDOW_NAME = 'catchup-chatgpt';

/** Copy text: async Clipboard API first, then the selection fallback (works while the page has focus). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Copy the prompt together with the question's page as ONE clipboard item (image/png + text/plain).
 * The write starts synchronously (inside the click's user activation) with the PNG still rendering as a
 * Promise<Blob>. Any failure falls back to the plain text copy.
 */
export async function copyPromptWithImage(
  text: string,
  page: { resourceId: string; page: number },
  deps: { render?: (resourceId: string, page: number) => Promise<Blob>; copy?: (t: string) => Promise<boolean> } = {},
): Promise<{ copied: boolean; withImage: boolean }> {
  try {
    const Item = typeof ClipboardItem !== 'undefined' ? ClipboardItem : undefined;
    if (Item && navigator.clipboard?.write) {
      const png = (deps.render ?? renderPagePng)(page.resourceId, page.page);
      png.catch(() => undefined);
      await navigator.clipboard.write([new Item({ 'image/png': png, 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      return { copied: true, withImage: true };
    }
  } catch {
    // Usually another window took focus while the page was being drawn: take it back, then copy the text alone.
    if (!document.hasFocus()) {
      window.focus();
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return { copied: await (deps.copy ?? copyText)(text), withImage: false };
}

export interface WindowDeps {
  /** Send MSG_ASSISTANT_WINDOW to the service worker. */
  send?: (msg: { action: 'open' | 'status'; url?: string; dock?: 'side' | 'float' }) => Promise<AssistantWindowReply | undefined>;
  /** Website fallback. */
  openWeb?: (url: string) => boolean;
}

function defaultSend(msg: { action: 'open' | 'status'; url?: string; dock?: 'side' | 'float' }): Promise<AssistantWindowReply | undefined> {
  return sendToWorkerDetailed<AssistantWindowReply>({ type: MSG_ASSISTANT_WINDOW, ...msg }).then((r) => r.res);
}

function defaultOpenWeb(url: string): boolean {
  const w = Math.min(640, Math.max(420, Math.round(window.screen.availWidth * 0.36)));
  const left = Math.max(0, window.screen.availWidth - w);
  const win = window.open(url, WEB_WINDOW_NAME, `popup,width=${w},height=${window.screen.availHeight},left=${left},top=0`);
  win?.focus();
  return !!win;
}

/** Open or focus THE ChatGPT window. `url` (a chatgpt.com URL) is shown when given. */
export async function openChatWindow(opts: { url?: string; dock: 'side' | 'float' }, deps: WindowDeps = {}): Promise<AssistantWindowReply> {
  if (isExtension || deps.send) {
    const res = await (deps.send ?? defaultSend)({ action: 'open', url: opts.url, dock: opts.dock });
    return res ?? { ok: false, open: false, reason: 'no-answer' };
  }
  const ok = (deps.openWeb ?? defaultOpenWeb)(opts.url ?? CHATGPT_HOME);
  return { ok, open: ok };
}

/** The ChatGPT conversation the managed window shows, if any (extension only; never opens anything). */
export async function chatWindowConversation(deps: WindowDeps = {}): Promise<string | undefined> {
  if (!isExtension && !deps.send) return undefined;
  const res = await (deps.send ?? defaultSend)({ action: 'status' });
  return res?.open ? res.url : undefined;
}

export interface HandoffSettings {
  target: 'window' | 'desktop';
  dock: 'side' | 'float';
}

/**
 * The store copy cannot see which chat the ChatGPT window shows. It keeps the page as it is for more on the question it
 * was last opened for (everything is in the copied text each time, so nothing depends on it), and starts a new chat otherwise.
 */
let lastThread: string | undefined;
export function chatPageFor(req: Pick<ProviderRequest, 'fresh' | 'resumeUrl' | 'threadKey'>, store = STORE_EDITION): string | undefined {
  const same = store && !req.fresh && !!req.threadKey && req.threadKey === lastThread;
  lastThread = req.threadKey;
  if (same) return undefined;
  return req.fresh || !req.resumeUrl ? CHATGPT_HOME : req.resumeUrl;
}

export function createHandoffProvider(getSettings: () => HandoffSettings, deps: WindowDeps & { copy?: (t: string) => Promise<boolean>; render?: (resourceId: string, page: number) => Promise<Blob> } = {}): AssistantProvider {
  return {
    id: 'handoff',
    label: 'Your ChatGPT',
    streaming: false,
    async send(req: ProviderRequest): Promise<SendResult> {
      const { target, dock } = getSettings();
      // Copy first: once ChatGPT takes focus, this page may no longer write the clipboard.
      const { copied, withImage } = req.pageImage
        ? await copyPromptWithImage(req.handoffText, req.pageImage, deps)
        : { copied: await (deps.copy ?? copyText)(req.handoffText), withImage: false };
      if (target === 'desktop') return { kind: 'handoff', target, copied, opened: false, withImage };
      const url = chatPageFor(req);
      const res = await openChatWindow({ url, dock }, deps).catch(() => ({ ok: false, open: false }) as AssistantWindowReply);
      return { kind: 'handoff', target, copied, opened: res.ok, withImage };
    },
  };
}

/* ------------------------------------------------------------------ */
/* Approved files                                                      */
/* ------------------------------------------------------------------ */

function safeName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

/** Save an approved file to Downloads (from Edge's download bubble it can be dragged into ChatGPT). */
export async function saveAttachment(a: AttachmentRef): Promise<boolean> {
  const blob = await getResourceBlob(a.resourceId);
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName(a.name);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

/** Object URL for dragging a file out of the panel (DownloadURL drag), or null if the copy is gone. */
export async function attachmentUrl(a: AttachmentRef): Promise<{ url: string; name: string; type: string } | null> {
  const blob = await getResourceBlob(a.resourceId);
  if (!blob) return null;
  return { url: URL.createObjectURL(blob), name: safeName(a.name), type: blob.type || 'application/pdf' };
}
