/**
 * "Ask ChatGPT about this frame" on the Echo360 player.
 *
 * Press Ask (the overlay's button, or Alt+Shift+W): the video pauses and the CURRENT frame is drawn
 * onto a canvas, in memory only (never on a timer, never in storage). A card at the top right of the
 * player shows exactly what will be copied. "Copy & open ChatGPT" writes ONE ClipboardItem inside that
 * click (image/png only: the frame with a caption band carrying the question),
 * then sends MSG_ASSISTANT_HANDOFF so the service worker opens or focuses the ChatGPT window, and the
 * card says what to press. Playing the video again closes the card (they've understood); so does Esc.
 *
 * Nothing here reads or automates chatgpt.com or the desktop app. The clipboard write and that one
 * runtime message are the only things that leave the page, and only on the explicit click.
 *
 * Capture: drawImage of the <video> (Echo360 plays HLS through MSE blob URLs, so the canvas is normally
 * readable). If the canvas is tainted, the fallback is a screenshot of the visible tab from the service
 * worker (MSG_CAPTURE_TAB), cropped to the video. Chrome allows that only with activeTab, i.e. after the
 * student pressed our keyboard command (or the toolbar icon) on this page; otherwise the card says so.
 */
import { MSG_ASSISTANT_HANDOFF, type AssistantHandoffMsg, type AssistantHandoffReply } from '../../../../core/src/messages';
import { AskCard, type AskCardVM, type AskStatus } from './ask-card';
import { buildAskPrompt, captionFor, DEFAULT_PRESET, QUESTION_MAX, type AskLesson, type AskPreset, type AskPromptInput } from './ask-prompt';
import { MSG_ASK_FRAME, MSG_CAPTURE_TAB, type CaptureTabReply } from './ask-protocol';
import { fmtClock } from './format';

/* ---------------------------------- reply mode ---------------------------------- */

/**
 * How the answer reaches the student. 'handoff' (implemented): clipboard + the ChatGPT window, the
 * student pastes. 'inline' (future seam, not implemented): a reply streamed into this card, e.g. from a
 * local Sign in with ChatGPT helper through an InlineReplySource. No rendering library is bundled.
 */
export type AskReplyMode = 'handoff' | 'inline';

export interface InlineReplySource {
  stream(req: { prompt: string; image: Blob }, onDelta: (text: string) => void, signal: AbortSignal): Promise<void>;
}

/* ------------------------------------ capture ------------------------------------ */

export type CaptureFailure = 'no-video' | 'not-ready' | 'zero-size' | 'tainted' | 'error';

export interface Frame {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  atSec: number;
  via: 'video' | 'tab';
  /** Height the recording was playing at (its own pixels), when known. */
  playingH?: number;
}

export type GrabResult = { ok: true; frame: Frame } | { ok: false; reason: CaptureFailure };

/** Frames wider than this are scaled down (ChatGPT downsizes anyway; slides stay legible). */
export const MAX_FRAME_W = 1920;
/** Below this height, slide writing is soft however it is copied: the recording itself is playing at low quality. */
export const SOFT_FRAME_H = 700;

const fail = (reason: CaptureFailure): GrabResult => ({ ok: false, reason });
const isSecurityError = (e: unknown) => !!e && typeof e === 'object' && (e as { name?: unknown }).name === 'SecurityError';

function area(el: Element): number {
  const r = el.getBoundingClientRect();
  return Math.max(0, r.width) * Math.max(0, r.height);
}

/** The video to capture: the biggest one on screen that has a picture; ties go to the tracked one. */
export function pickFrameVideo(preferred: HTMLVideoElement | null, doc: Document = document): HTMLVideoElement | null {
  const usable = (v: HTMLVideoElement) => v.isConnected && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0;
  let best = preferred && usable(preferred) ? preferred : null;
  let bestArea = best ? area(best) : -1;
  for (const v of Array.from(doc.querySelectorAll('video'))) {
    if (v === best || !usable(v)) continue;
    const a = area(v);
    if (a > bestArea) {
      best = v;
      bestArea = a;
    }
  }
  return best ?? preferred;
}

/** Draw the video's current frame onto a canvas. Never throws. */
export function grabVideoFrame(video: HTMLVideoElement | null): GrabResult {
  if (!video) return fail('no-video');
  if (video.readyState < 2) return fail('not-ready'); // HAVE_CURRENT_DATA
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!(vw > 0 && vh > 0)) return fail('zero-size');
  const k = Math.min(1, MAX_FRAME_W / vw);
  const w = Math.round(vw * k);
  const h = Math.round(vh * k);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return fail('error');
  try {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, 0, 0, w, h);
    ctx.getImageData(0, 0, 1, 1); // throws SecurityError now if the canvas is tainted, rather than at copy time
  } catch (e) {
    return fail(isSecurityError(e) ? 'tainted' : 'error');
  }
  return { ok: true, frame: { canvas, width: w, height: h, atSec: video.currentTime, via: 'video', playingH: vh } };
}

/** Where the video's picture is inside a screenshot of the tab (device pixels); the whole image if unknown. */
export function cropRect(imgW: number, imgH: number, video: HTMLVideoElement | null, win: Window = window): { x: number; y: number; w: number; h: number } {
  const whole = { x: 0, y: 0, w: imgW, h: imgH };
  // In an iframe our coordinates aren't the tab's; keep the whole screenshot.
  if (!video || win.top !== win || !(win.innerWidth > 0 && win.innerHeight > 0)) return whole;
  const r = video.getBoundingClientRect();
  let { left, top, width, height } = r;
  if (!(width > 0 && height > 0)) return whole;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw > 0 && vh > 0) {
    // object-fit: contain, the player's default: the picture is letterboxed inside the element.
    const k = Math.min(width / vw, height / vh);
    left += (width - vw * k) / 2;
    top += (height - vh * k) / 2;
    width = vw * k;
    height = vh * k;
  }
  const x0 = Math.max(0, left);
  const y0 = Math.max(0, top);
  const x1 = Math.min(win.innerWidth, left + width);
  const y1 = Math.min(win.innerHeight, top + height);
  if (x1 - x0 < 16 || y1 - y0 < 16) return whole;
  const sx = imgW / win.innerWidth;
  const sy = imgH / win.innerHeight;
  return { x: Math.round(x0 * sx), y: Math.round(y0 * sy), w: Math.round((x1 - x0) * sx), h: Math.round((y1 - y0) * sy) };
}

/** Turn the service worker's PNG data URL into a Frame cropped to the video (decoded locally: no fetch, no CSP). */
export async function frameFromTabCapture(dataUrl: string, video: HTMLVideoElement | null, atSec: number): Promise<GrabResult> {
  const m = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m || typeof createImageBitmap !== 'function') return fail('error');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([bytes], { type: m[1] }));
  try {
    const c = cropRect(bmp.width, bmp.height, video);
    const k = Math.min(1, MAX_FRAME_W / c.w);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(c.w * k);
    canvas.height = Math.round(c.h * k);
    const ctx = canvas.getContext('2d');
    if (!ctx) return fail('error');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
    return { ok: true, frame: { canvas, width: canvas.width, height: canvas.height, atSec, via: 'tab', ...(video?.videoHeight ? { playingH: video.videoHeight } : {}) } };
  } finally {
    bmp.close?.();
  }
}

/** Ask the service worker to screenshot this tab. Resolves undefined without an answer. */
export function requestTabCapture(timeoutMs = 4000): Promise<CaptureTabReply | undefined> {
  const sent = new Promise<CaptureTabReply | undefined>((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: MSG_CAPTURE_TAB }, (r: CaptureTabReply | undefined) => {
        void chrome.runtime.lastError;
        resolve(r);
      });
    } catch {
      resolve(undefined); // not in an extension, or the extension was reloaded
    }
  });
  return withTimeout(sent, timeoutMs);
}

export function captureMessage(reason: CaptureFailure, shortcut?: string): string {
  switch (reason) {
    case 'no-video':
      return 'There is no video on this page to capture.';
    case 'not-ready':
      return "This frame hasn't loaded yet. Give it a moment, then try again.";
    case 'zero-size':
      return 'The video has no picture yet. Try again once it shows.';
    case 'tainted':
      if (shortcut) return `Echo360 won't let the page read this video. Press ${shortcut} to capture the screen instead.`;
      if (shortcut === '') return "Echo360 won't let the page read this video. Click the Catch-up toolbar icon once, then try again.";
      return "Echo360 won't let the page read this video, so this frame can't be captured.";
    default:
      return "Couldn't capture this frame. Try again.";
  }
}

/* ------------------------------------ the image ------------------------------------ */

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** Greedy word wrap to at most maxLines; the last line gets an ellipsis if text was cut. */
export function wrapLines(measure: (s: string) => number, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  let cut = false;
  for (let i = 0; i < words.length; i++) {
    const next = cur ? `${cur} ${words[i]}` : words[i];
    if (!cur || measure(next) <= maxW) {
      cur = next;
      continue;
    }
    lines.push(cur);
    cur = words[i];
    if (lines.length === maxLines) {
      cut = true;
      cur = '';
      break;
    }
  }
  if (cur) lines.push(cur);
  const ellipsis = (s: string) => {
    let t = s;
    while (t.length > 1 && measure(`${t}…`) > maxW) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };
  return lines.map((l, i) => ((cut && i === lines.length - 1) || measure(l) > maxW ? ellipsis(l) : l));
}

/** The frame with a slim caption band under it: the question, then the lesson and instruction. */
export function composeAskImage(frame: Frame, cap: { title: string; detail: string }): HTMLCanvasElement {
  const w = frame.width;
  const big = Math.max(14, Math.min(30, Math.round(w / 62)));
  const small = Math.round(big * 0.74);
  const pad = Math.round(big * 0.8);
  const out = document.createElement('canvas');
  const ctx = out.getContext('2d');
  if (!ctx) return frame.canvas;
  const measureWith = (font: string) => (s: string) => {
    ctx.font = font;
    return ctx.measureText(s).width;
  };
  const fBig = `600 ${big}px ${FONT}`;
  const fSmall = `400 ${small}px ${FONT}`;
  const tl = wrapLines(measureWith(fBig), cap.title, w - 2 * pad, 2);
  const dl = wrapLines(measureWith(fSmall), cap.detail, w - 2 * pad, 2);
  const lhBig = Math.round(big * 1.3);
  const lhSmall = Math.round(small * 1.4);
  const gap = Math.round(big * 0.3);
  const band = pad * 2 + tl.length * lhBig + (dl.length ? gap + dl.length * lhSmall : 0);
  out.width = w; // resizing resets the context, so fonts are set again below
  out.height = frame.height + band;
  ctx.drawImage(frame.canvas, 0, 0);
  ctx.fillStyle = '#111318';
  ctx.fillRect(0, frame.height, w, band);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, frame.height, w, Math.max(1, Math.round(big / 15)));
  ctx.textBaseline = 'top';
  let y = frame.height + pad;
  ctx.font = fBig;
  ctx.fillStyle = '#FFFFFF';
  for (const l of tl) {
    ctx.fillText(l, pad, y + (lhBig - big) / 2);
    y += lhBig;
  }
  y += gap;
  ctx.font = fSmall;
  ctx.fillStyle = '#B9BDC7';
  for (const l of dl) {
    ctx.fillText(l, pad, y + (lhSmall - small) / 2);
    y += lhSmall;
  }
  return out;
}

export function canvasToPng(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      // A tainted canvas throws SecurityError here.
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('empty image'))), 'image/png');
    } catch (e) {
      reject(e);
    }
  });
}

/* ---------------------------------- controller ---------------------------------- */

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

/** Two animation frames (so hidden overlays are off screen before a screenshot), capped at 120 ms. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 120);
    if (typeof requestAnimationFrame !== 'function') return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(t);
        resolve();
      }),
    );
  });
}

function isTypingElement(el: Element | null): boolean {
  if (!el) return false;
  if ((el as HTMLElement).isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName !== 'INPUT') return false;
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image', 'hidden'].includes((el as HTMLInputElement).type);
}

function deepActiveElement(): Element | null {
  let a = document.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
}

export function handoffError(reply: unknown): string {
  if (reply === undefined || reply === null) return "It's on your clipboard, but Catch-up didn't answer. Open ChatGPT and paste, or reload this page.";
  const reason = (reply as AssistantHandoffReply).reason;
  if (reason === 'no-window') return "It's on your clipboard, but the ChatGPT window didn't open. Retry, or paste into ChatGPT yourself.";
  return "It's on your clipboard, but ChatGPT couldn't be opened. Retry, or paste into ChatGPT yourself.";
}

export function clipboardError(e: unknown): string {
  if (isSecurityError(e)) return "This video can't be copied as an image.";
  return "Couldn't copy to the clipboard. Click the page once, then Retry.";
}

/** Re-opening Ask this close to the last frame shows that ask again instead of a new capture. */
export const REOPEN_WITHIN_SEC = 1.5;
/** A video at least this wide gets the card inside its top right; narrower, the window's top right. */
const WIDE_VIDEO_PX = 760;
const INSET = 16;

export interface AskDeps {
  getVideo(): HTMLVideoElement | null;
  /** Module and lecture names, read when the frame is captured. */
  lesson(): AskLesson;
  /** The overlay's runtime messaging helper (never throws; undefined = no reply). */
  send(msg: AssistantHandoffMsg): Promise<unknown>;
  /** The study panel's host: hidden while the card covers it. */
  panelHost?(): HTMLElement | null;
  /** Tab screenshot fallback. Default: MSG_CAPTURE_TAB to the service worker. */
  captureTab?(): Promise<CaptureTabReply | undefined>;
  /** Default: navigator.clipboard. */
  clipboard?(): Pick<Clipboard, 'write'> | undefined;
  replyMode?: AskReplyMode;
  handoffTimeoutMs?: number;
}

interface AskItem {
  id: number;
  frame: Frame;
  preset: AskPreset;
  question: string;
  lesson: AskLesson;
  status: AskStatus;
  error?: string;
  composed?: { key: string; canvas: HTMLCanvasElement };
  png?: { key: string; promise: Promise<Blob>; blob?: Blob };
}

type Phase = { kind: 'closed' } | { kind: 'capturing' } | { kind: 'capture-error'; message: string } | { kind: 'ask'; showing: 'current' | 'last' };

export type AskState = 'closed' | 'capturing' | 'capture-error' | AskStatus;

export class AskController {
  readonly card: AskCard;
  private phase: Phase = { kind: 'closed' };
  /** The ask on screen (or last on screen) and the one before it, this lesson only, memory only. */
  private current: AskItem | null = null;
  private last: AskItem | null = null;
  private nextId = 1;
  private captureGen = 0;
  private watched: HTMLVideoElement[] = [];
  private panelHidden: { el: HTMLElement; prev: string } | null = null;
  private typingTimer: ReturnType<typeof setTimeout> | undefined;
  private destroyed = false;
  private readonly replyMode: AskReplyMode;

  private readonly onPlay = () => this.close();
  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !this.isOpen) return;
    e.preventDefault();
    e.stopPropagation();
    this.close();
  };
  private readonly onResize = () => this.place();
  private readonly onRuntimeMessage = (msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void): boolean | undefined => {
    if (!msg || typeof msg !== 'object' || (msg as { type?: unknown }).type !== MSG_ASK_FRAME) return undefined;
    // The keyboard command, forwarded by the service worker. Like the in-page key, not while typing.
    const active = deepActiveElement();
    if (isTypingElement(active) && !this.card.contains(active)) sendResponse({ ok: false, reason: 'typing' });
    else {
      this.toggle();
      sendResponse({ ok: true });
    }
    return false;
  };

  constructor(private readonly deps: AskDeps) {
    this.replyMode = deps.replyMode ?? 'handoff';
    this.card = new AskCard({
      close: () => this.close(),
      copy: () => void this.copy(),
      retake: () => void this.capture('retake'),
      retry: () => void this.capture('new'),
      preset: (p) => this.setPreset(p),
      question: (q) => this.setQuestion(q),
      showOther: () => this.showOther(),
      edit: () => this.edit(),
    });
    try {
      chrome.runtime?.onMessage?.addListener(this.onRuntimeMessage);
    } catch {
      /* not in an extension (tests) */
    }
  }

  get isOpen(): boolean {
    return this.phase.kind !== 'closed';
  }

  get state(): AskState {
    if (this.phase.kind !== 'ask') return this.phase.kind;
    return this.shown()?.status ?? 'closed';
  }

  mount(container: Element): void {
    this.card.mount(container);
  }

  /** The Ask button and shortcut: open; with the card open, a new frame if the video moved, else close. */
  toggle(): void {
    if (this.destroyed) return;
    if (!this.isOpen) return void this.open();
    const item = this.phase.kind === 'ask' ? this.shown() : null;
    const v = this.deps.getVideo();
    if (item && v && Math.abs(v.currentTime - item.frame.atSec) > 0.5) return void this.capture('retake');
    this.close();
  }

  async open(): Promise<void> {
    if (this.destroyed || this.isOpen) return;
    const v = this.deps.getVideo();
    this.pause(v);
    this.phase = { kind: 'capturing' };
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.onResize);
    document.addEventListener('fullscreenchange', this.onResize);
    if (this.current && v && Math.abs(v.currentTime - this.current.frame.atSec) < REOPEN_WITHIN_SEC) {
      // Same moment as the last ask (e.g. play pressed by accident): show it as it was.
      this.watch([v]);
      this.phase = { kind: 'ask', showing: 'current' };
      this.render();
      return;
    }
    await this.capture('new');
  }

  close(): void {
    if (!this.isOpen) return;
    this.phase = { kind: 'closed' };
    this.captureGen++; // drop a capture still in flight
    clearTimeout(this.typingTimer);
    this.unwatch();
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('fullscreenchange', this.onResize);
    this.restorePanel();
    this.card.setHidden(false);
    this.card.render(null);
  }

  /** Once a second from the overlay: a video that plays again closes the card (in case 'play' was missed). */
  tick(): void {
    if (this.phase.kind !== 'ask' && this.phase.kind !== 'capture-error') return;
    const v = this.deps.getVideo();
    if (v && !v.paused && !v.ended) this.close();
  }

  destroy(): void {
    this.close();
    this.destroyed = true;
    try {
      chrome.runtime?.onMessage?.removeListener(this.onRuntimeMessage);
    } catch {
      /* ignore */
    }
    this.card.destroy();
    this.current = null;
    this.last = null;
  }

  /* ---------------- capture ---------------- */

  private async capture(mode: 'new' | 'retake'): Promise<void> {
    if (this.destroyed || !this.isOpen) return;
    const gen = ++this.captureGen;
    const main = this.deps.getVideo();
    const video = pickFrameVideo(main);
    this.pause(main);
    this.pause(video);
    this.watch([main, video]);
    let res = grabVideoFrame(video);
    let shortcut: string | undefined;
    if (!res.ok && res.reason === 'tainted') {
      this.phase = { kind: 'capturing' };
      const viaTab = await this.captureViaTab(video);
      if (gen !== this.captureGen || !this.isOpen) return;
      res = viaTab.res;
      shortcut = viaTab.shortcut;
    }
    if (!res.ok) {
      this.phase = { kind: 'capture-error', message: captureMessage(res.reason, shortcut) };
      this.render();
      return;
    }
    const lesson = this.deps.lesson();
    if (mode === 'retake' && this.current) {
      this.current = { ...this.current, id: this.nextId++, frame: res.frame, lesson, status: 'ready', error: undefined, composed: undefined, png: undefined };
    } else {
      if (this.current) this.last = this.current;
      this.current = { id: this.nextId++, frame: res.frame, preset: DEFAULT_PRESET, question: '', lesson, status: 'ready' };
    }
    this.phase = { kind: 'ask', showing: 'current' };
    this.render();
    this.pngFor(this.current); // ready before the click, so the clipboard write gets a Blob, not a promise
  }

  private async captureViaTab(video: HTMLVideoElement | null): Promise<{ res: GrabResult; shortcut?: string }> {
    const atSec = video?.currentTime ?? 0;
    const restore = this.hideForScreenshot();
    let reply: CaptureTabReply | undefined;
    try {
      await nextPaint();
      reply = await (this.deps.captureTab ?? requestTabCapture)();
    } finally {
      restore();
    }
    if (!reply?.ok || !reply.dataUrl) {
      // 'busy' is the worker's rate limit: trying again works.
      if (reply?.reason === 'busy') return { res: fail('error') };
      return { res: fail('tainted'), ...(reply?.reason === 'no-permission' ? { shortcut: reply.shortcut ?? '' } : {}) };
    }
    try {
      return { res: await frameFromTabCapture(reply.dataUrl, video, atSec) };
    } catch {
      return { res: fail('error') };
    }
  }

  private pause(v: HTMLVideoElement | null): void {
    try {
      if (v && !v.paused) v.pause();
    } catch {
      /* ignore */
    }
  }

  private watch(videos: (HTMLVideoElement | null)[]): void {
    for (const v of videos) {
      if (v && !this.watched.includes(v)) {
        v.addEventListener('play', this.onPlay);
        this.watched.push(v);
      }
    }
  }

  private unwatch(): void {
    for (const v of this.watched) v.removeEventListener('play', this.onPlay);
    this.watched = [];
  }

  /* ---------------- the card ---------------- */

  private shown(): AskItem | null {
    if (this.phase.kind !== 'ask') return null;
    return this.phase.showing === 'last' ? this.last : this.current;
  }

  private promptInput(item: AskItem): AskPromptInput {
    return { ...item.lesson, preset: item.preset, question: item.question, atSec: item.frame.atSec };
  }

  private composedFor(item: AskItem): HTMLCanvasElement {
    const cap = captionFor(this.promptInput(item));
    const key = `${cap.title}\n${cap.detail}`;
    if (item.composed?.key !== key) item.composed = { key, canvas: composeAskImage(item.frame, cap) };
    return item.composed.canvas;
  }

  private pngFor(item: AskItem): { promise: Promise<Blob>; blob?: Blob } {
    const canvas = this.composedFor(item);
    const key = item.composed!.key;
    if (item.png?.key !== key) {
      const promise = canvasToPng(canvas).then((b) => {
        if (item.png?.key === key) item.png.blob = b;
        return b;
      });
      promise.catch(() => undefined); // reported when the copy uses it
      item.png = { key, promise };
    }
    return item.png;
  }

  private viewModel(): AskCardVM | null {
    const p = this.phase;
    if (p.kind === 'capture-error') return { kind: 'capture-error', message: p.message };
    const item = this.shown();
    if (p.kind !== 'ask' || !item) return null;
    const other = p.showing === 'current' ? this.last : this.current;
    return {
      kind: 'ask',
      id: item.id,
      status: item.status,
      ...(item.error ? { error: item.error } : {}),
      atLabel: fmtClock(item.frame.atSec),
      preset: item.preset,
      question: item.question,
      image: this.composedFor(item),
      ...(item.frame.playingH && item.frame.playingH < SOFT_FRAME_H ? { playingLow: item.frame.playingH } : {}),
      showing: p.showing,
      ...(other ? { other: fmtClock(other.frame.atSec) } : {}),
      modKey: /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'Cmd' : 'Ctrl',
    };
  }

  private render(): void {
    if (this.destroyed) return;
    const vm = this.viewModel();
    this.card.render(vm);
    if (vm) {
      this.place();
      this.coverPanel();
    }
  }

  private place(): void {
    const r = this.deps.getVideo()?.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    let top = INSET;
    let right = INSET;
    if (r && r.width >= WIDE_VIDEO_PX && r.height > 0) {
      top = Math.min(Math.max(INSET, r.top + INSET), Math.max(INSET, vh - 240));
      right = Math.max(INSET, vw - r.right + INSET);
    }
    this.card.place(top, right);
  }

  /** The study panel sits at the top right too: hide it while the card covers it. */
  private coverPanel(): void {
    const panel = this.deps.panelHost?.();
    if (!panel?.isConnected || this.panelHidden) return;
    const a = this.card.rect();
    const b = panel.getBoundingClientRect();
    const overlap = a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    if (!overlap) return;
    this.panelHidden = { el: panel, prev: panel.style.visibility };
    panel.style.visibility = 'hidden';
  }

  private restorePanel(): void {
    if (!this.panelHidden) return;
    this.panelHidden.el.style.visibility = this.panelHidden.prev;
    this.panelHidden = null;
  }

  private hideForScreenshot(): () => void {
    const panel = this.deps.panelHost?.();
    const prev = panel?.style.visibility ?? '';
    if (panel) panel.style.visibility = 'hidden';
    this.card.setHidden(true);
    return () => {
      if (panel) panel.style.visibility = prev;
      this.card.setHidden(false);
    };
  }

  private setPreset(p: AskPreset): void {
    const item = this.shown();
    if (!item || item.status === 'copying') return;
    item.preset = p;
    if (item.status === 'error') {
      item.status = 'ready';
      delete item.error;
    }
    this.render();
    this.pngFor(item);
  }

  private setQuestion(q: string): void {
    const item = this.shown();
    if (!item) return;
    item.question = q.slice(0, QUESTION_MAX);
    // The caret stays put: only the thumbnail redraws, a moment after typing stops.
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => {
      if (this.shown() !== item) return;
      this.render();
      this.pngFor(item);
    }, 150);
  }

  private showOther(): void {
    if (this.phase.kind !== 'ask') return;
    const showing = this.phase.showing === 'current' ? 'last' : 'current';
    if (!(showing === 'last' ? this.last : this.current)) return;
    this.phase = { kind: 'ask', showing };
    this.render();
  }

  private edit(): void {
    const item = this.shown();
    if (!item || item.status !== 'sent') return;
    item.status = 'ready';
    this.render();
  }

  /* ---------------- copy & hand off ---------------- */

  /**
   * The primary button (and Enter in the question field). The clipboard write starts synchronously in
   * the click, while the user activation is live; the handoff message goes only after it succeeded, so
   * the ChatGPT window taking focus can't fail the write.
   */
  copy(): Promise<void> {
    const item = this.shown();
    if (!item || item.status === 'copying') return Promise.resolve();
    clearTimeout(this.typingTimer);
    if (this.replyMode !== 'handoff') {
      item.status = 'error';
      item.error = 'In-card replies are not available yet.';
      this.render();
      return Promise.resolve();
    }
    const prompt = buildAskPrompt(this.promptInput(item));
    let writing: Promise<void>;
    try {
      const png = this.pngFor(item);
      const clip = this.deps.clipboard ? this.deps.clipboard() : navigator.clipboard;
      if (!clip?.write || typeof ClipboardItem === 'undefined') throw new Error('no clipboard');
      // Image only: ChatGPT pastes the text part instead of the picture when both are offered. The caption band carries the question.
      writing = clip.write([new ClipboardItem({ 'image/png': png.blob ?? png.promise })]);
    } catch (e) {
      writing = Promise.reject(e);
    }
    item.status = 'copying';
    delete item.error;
    this.render();
    const msg: AssistantHandoffMsg = { type: MSG_ASSISTANT_HANDOFF, source: 'lecture', placement: 'side', clipboard: 'image' };
    return writing.then(
      async () => {
        const reply = await withTimeout(Promise.resolve().then(() => this.deps.send(msg)), this.deps.handoffTimeoutMs ?? 5000);
        const ok = !!reply && typeof reply === 'object' && (reply as AssistantHandoffReply).ok === true;
        item.status = ok ? 'sent' : 'error';
        if (!ok) item.error = handoffError(reply);
        this.render();
      },
      (e: unknown) => {
        item.status = 'error';
        item.error = clipboardError(e);
        this.render();
      },
    );
  }
}
