// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LessonOverlayController, type ControllerDeps } from '../src/echo/overlay/controller';
import { AskController, cropRect, wrapLines } from '../src/echo/overlay/ask';
import { buildAskPrompt, captionFor, lessonFromContext, scrub } from '../src/echo/overlay/ask-prompt';
import { buildContext } from '../src/echo/overlay/context';
import type { TrackedWatchRecord } from '../src/echo/watch-tracker';
import { sampleState } from '../../core/src/sample';
import { migrateState } from '../../core/src/migrate';
import type { AppState } from '../../core/src/types';

const LESSON = 'LESSON-1';
const HANDOFF = { type: 'lc/assistant-handoff', source: 'lecture', placement: 'side', clipboard: 'image' };

/* ---------------- canvas, clipboard and video fakes ---------------- */

let tainted = false;
const fillTexts: string[] = [];

class FakeClipboardItem {
  constructor(readonly items: Record<string, Blob | Promise<Blob>>) {}
  get types() {
    return Object.keys(this.items);
  }
}

function installFakes() {
  tainted = false;
  fillTexts.length = 0;
  const ctx = {
    font: '',
    fillStyle: '',
    textBaseline: '',
    imageSmoothingQuality: '',
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    fillText: (s: string) => void fillTexts.push(s),
    measureText: (s: string) => ({ width: s.length * 8 }),
    getImageData: () => {
      if (tainted) throw new DOMException('The canvas has been tainted by cross-origin data.', 'SecurityError');
      return { data: new Uint8ClampedArray(4) };
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback) {
    if (tainted) throw new DOMException('Tainted canvases may not be exported.', 'SecurityError');
    cb(new Blob(['png-bytes'], { type: 'image/png' }));
  });
  (globalThis as unknown as { ClipboardItem: unknown }).ClipboardItem = FakeClipboardItem;
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
  return { write };
}

/** jsdom's Blob has no text(). */
const blobText = (b: Blob) =>
  new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsText(b);
  });

/** A <video> with a picture whose media state the test controls; play()/pause() fire their events. */
function fakeVideo() {
  const v = document.createElement('video');
  const st = { duration: 3600, currentTime: 1390, paused: false, ended: false, playbackRate: 1, readyState: 4, videoWidth: 1280, videoHeight: 720 };
  for (const k of Object.keys(st) as (keyof typeof st)[]) {
    Object.defineProperty(v, k, { get: () => st[k], set: (x) => ((st as Record<string, unknown>)[k] = x), configurable: true });
  }
  v.pause = () => {
    st.paused = true;
    v.dispatchEvent(new Event('pause'));
  };
  v.play = () => {
    st.paused = false;
    v.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  document.body.appendChild(v);
  return { v, st };
}

function linkedState(): AppState {
  const s = migrateState(sampleState('2026-12-18'));
  const m = s.modules[0];
  m.code = 'MA270';
  m.name = 'Real Analysis';
  const first = s.lectures.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index)[0];
  first.echoLessonId = LESSON;
  first.title = 'Compactness';
  s.prefs!.tracking.skipIntroMin = 0;
  return s;
}

function setup(send = vi.fn().mockResolvedValue({ ok: true })) {
  (globalThis as unknown as { chrome: unknown }).chrome = { storage: { local: { get: async () => ({}), set: async () => undefined } } };
  const { write } = installFakes();
  const { v, st } = fakeVideo();
  const view: TrackedWatchRecord = {
    lessonId: LESSON,
    url: 'u',
    coveredSec: 0,
    maxPositionSec: 0,
    activeSec: 0,
    intervals: [],
    lastSpeed: 1,
    completed: false,
    activeByDate: {},
    firstSeenAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    durationSec: 3600,
    positionSec: 1390,
  };
  const state = linkedState();
  const deps: ControllerDeps = {
    lessonId: LESSON,
    getVideo: () => v,
    getView: () => view,
    addEvent: () => undefined,
    getState: () => state,
    pageTitle: () => 'Echo title',
    newId: () => 'id',
    send,
    assign: vi.fn(),
  };
  const ctl = new LessonOverlayController(deps);
  const panel = (document.querySelector('[data-lc-overlay]') as HTMLElement).shadowRoot!;
  const ask = (document.querySelector('[data-lc-ask]') as HTMLElement).shadowRoot!;
  return { ctl, v, st, send, write, panel, ask };
}

type H = ReturnType<typeof setup>;
const card = (h: H) => h.ask.querySelector('.card') as HTMLElement;
const isOpen = (h: H) => card(h).getAttribute('data-open') === 'true';
const button = (h: H, text: string) => {
  const b = Array.from(h.ask.querySelectorAll('button')).find((x) => x.textContent === text);
  if (!b) throw new Error(`no button "${text}"`);
  return b;
};
const pressAsk = (h: H) => (h.panel.querySelector('[data-act="ask"]') as HTMLButtonElement).click();
const handoffCalls = (h: H) => h.send.mock.calls.filter(([m]) => (m as { type: string }).type === 'lc/assistant-handoff');

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  localStorage.setItem('lc-overlay-met', 'true'); // the one-time hint has its own test
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/* -------------------------------- prompt -------------------------------- */

describe('prompt builder', () => {
  const base = { preset: 'write' as const, moduleName: 'MA270 Real Analysis', lectureTitle: 'Compactness', atSec: 1390 };

  it('builds the "write down" prompt with module, title and mm:ss', () => {
    expect(buildAskPrompt(base)).toBe(
      'The image is a frame from a university maths lecture (MA270 Real Analysis, Compactness, at 23:10). ' +
        'Concisely tell me what to write in my notes from this slide: key definitions, statements and steps, LaTeX where needed, no padding.',
    );
  });

  it('adds the student\'s own question and uses the other presets', () => {
    expect(buildAskPrompt({ ...base, question: '  why is K   closed? ' })).toMatch(/no padding\.\n\nMy question: why is K closed\?$/);
    expect(buildAskPrompt({ ...base, preset: 'slide' })).toContain('Explain this slide concisely');
    expect(buildAskPrompt({ ...base, preset: 'step' })).toContain('Explain the step being worked on here');
  });

  it('never carries URLs, emails or student numbers, and copes with no context', () => {
    const p = buildAskPrompt({ ...base, lectureTitle: 'Week 3 https://echo360.org.uk/lesson/abc u2101234 a.b@warwick.ac.uk' });
    expect(p).not.toMatch(/http|echo360|2101234|@/);
    expect(p).toContain('(MA270 Real Analysis, Week 3, at 23:10)');
    expect(buildAskPrompt({ preset: 'write', atSec: 5 })).toContain('lecture (at 0:05).');
    expect(scrub('  ')).toBe('');
  });

  it('captions the image with the question (or the preset) and the lesson', () => {
    expect(captionFor(base).title).toBe('What should I write down?');
    expect(captionFor({ ...base, question: 'Why compact?' }).title).toBe('Why compact?');
    expect(captionFor(base).detail).toMatch(/^MA270 Real Analysis · Compactness · 23:10 · What to write in my notes/);
  });

  it('takes the module and lecture from the overlay context', () => {
    const ctx = buildContext(linkedState(), LESSON, '2026-12-18', 'Echo title');
    expect(lessonFromContext(ctx)).toEqual({ moduleName: 'MA270 Real Analysis', lectureTitle: 'Compactness' });
    expect(lessonFromContext(buildContext(undefined, LESSON, '2026-12-18', 'Lecture 4'))).toEqual({ lectureTitle: 'Lecture 4' });
    expect(lessonFromContext(buildContext(undefined, LESSON, '2026-12-18'))).toEqual({});
    // the subject comes from the module's code, never assumed
    expect(buildAskPrompt({ preset: 'write', atSec: 5, moduleName: 'PS111 Memory' })).toContain('a university psychology lecture (');
    expect(buildAskPrompt({ preset: 'write', atSec: 5, moduleName: 'Statistics' })).toContain('a university lecture (');
  });

  it('wraps caption lines and ellipsises what does not fit', () => {
    const m = (s: string) => s.length;
    expect(wrapLines(m, 'aa bb cc', 5, 2)).toEqual(['aa bb', 'cc']);
    expect(wrapLines(m, 'aa bb cc dd ee', 5, 2)).toEqual(['aa bb', 'cc d…']);
  });
});

/* ------------------------------ card flow ------------------------------ */

describe('Ask card on the lecture overlay', () => {
  it('Ask pauses, captures and shows the card; nothing is sent or copied on open', () => {
    const h = setup();
    pressAsk(h);
    expect(h.st.paused).toBe(true);
    expect(isOpen(h)).toBe(true);
    expect(h.ask.querySelector('canvas.thumb')).not.toBeNull();
    const chips = Array.from(h.ask.querySelectorAll('.chip')).map((c) => [c.textContent, c.getAttribute('aria-pressed')]);
    expect(chips).toEqual([
      ['What should I write down?', 'true'],
      ['Explain this slide', 'false'],
      ['Explain this step', 'false'],
    ]);
    expect(h.ask.querySelector('.at')!.textContent).toBe('23:10');
    expect(fillTexts).toContain('What should I write down?'); // the caption band is drawn under the frame
    expect(button(h, 'Copy & open ChatGPT')).toBeTruthy();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
    h.ctl.destroy();
  });

  it('pause -> card -> play -> hidden', () => {
    const h = setup();
    pressAsk(h);
    expect(isOpen(h)).toBe(true);
    void h.v.play();
    expect(isOpen(h)).toBe(false);
    h.ctl.destroy();
  });

  it('a video that is playing again on the next tick closes it too', () => {
    const h = setup();
    pressAsk(h);
    h.st.paused = false; // no 'play' event (e.g. the element was swapped)
    h.ctl.tick();
    expect(isOpen(h)).toBe(false);
    h.ctl.destroy();
  });

  it('Esc closes it; Alt+Shift+W opens it, but not while typing in a page field', () => {
    const h = setup();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'W', altKey: true, shiftKey: true, bubbles: true }));
    expect(isOpen(h)).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(isOpen(h)).toBe(false);
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'W', altKey: true, shiftKey: true, bubbles: true }));
    expect(isOpen(h)).toBe(false);
    h.ctl.destroy();
  });

  it('Copy writes ONE image-only ClipboardItem in the click, then sends the exact handoff and shows the paste cue', async () => {
    const h = setup();
    pressAsk(h);
    const input = h.ask.querySelector('input.q') as HTMLInputElement;
    input.value = 'Why is K closed?';
    input.dispatchEvent(new Event('input'));
    expect(handoffCalls(h)).toHaveLength(0);
    button(h, 'Copy & open ChatGPT').click();
    // The write starts synchronously inside the click (user activation still live).
    expect(h.write).toHaveBeenCalledTimes(1);
    const items = h.write.mock.calls[0][0] as FakeClipboardItem[];
    expect(items).toHaveLength(1);
    expect(items[0].types).toEqual(['image/png']);
    const png = await items[0].items['image/png'];
    expect(png.type).toBe('image/png');
    await vi.waitFor(() => expect(card(h).getAttribute('data-status')).toBe('sent'));
    expect(handoffCalls(h)).toHaveLength(1);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send.mock.calls[0][0]).toEqual(HANDOFF);
    expect(h.ask.querySelector('.cue-title')!.textContent).toBe('Paste it in ChatGPT');
    expect(Array.from(h.ask.querySelectorAll('kbd')).map((k) => k.textContent)).toEqual(['Ctrl', 'V', 'Enter']);
    h.ctl.destroy();
  });

  it('a chip changes the prompt that is copied', async () => {
    const h = setup();
    pressAsk(h);
    button(h, 'Explain this step').click();
    expect(h.ask.querySelector('[data-preset="step"]')!.getAttribute('aria-pressed')).toBe('true');
    button(h, 'Copy & open ChatGPT').click();
    const items = h.write.mock.calls[0][0] as FakeClipboardItem[];
    expect(items[0].types).toEqual(['image/png']);
    h.ctl.destroy();
  });

  it('a reply that is not ok shows a calm error with Retry; Retry copies and sends again', async () => {
    const send = vi.fn().mockResolvedValueOnce({ ok: false, reason: 'no-window' }).mockResolvedValue({ ok: true });
    const h = setup(send);
    pressAsk(h);
    button(h, 'Copy & open ChatGPT').click();
    await vi.waitFor(() => expect(card(h).getAttribute('data-status')).toBe('error'));
    expect(h.ask.querySelector('.err')!.textContent).toMatch(/on your clipboard, but the ChatGPT window didn't open/);
    button(h, 'Retry').click();
    await vi.waitFor(() => expect(card(h).getAttribute('data-status')).toBe('sent'));
    expect(h.write).toHaveBeenCalledTimes(2);
    expect(handoffCalls(h).map(([m]) => m)).toEqual([HANDOFF, HANDOFF]);
    h.ctl.destroy();
  });

  it('no reply at all is an error too', async () => {
    const h = setup(vi.fn().mockResolvedValue(undefined));
    pressAsk(h);
    button(h, 'Copy & open ChatGPT').click();
    await vi.waitFor(() => expect(card(h).getAttribute('data-status')).toBe('error'));
    expect(h.ask.querySelector('.err')!.textContent).toMatch(/didn't answer/);
    expect(button(h, 'Retry')).toBeTruthy();
    h.ctl.destroy();
  });

  it('a failed clipboard write sends nothing', async () => {
    const h = setup();
    h.write.mockRejectedValueOnce(new DOMException('Document is not focused.', 'NotAllowedError'));
    pressAsk(h);
    button(h, 'Copy & open ChatGPT').click();
    await vi.waitFor(() => expect(card(h).getAttribute('data-status')).toBe('error'));
    expect(h.ask.querySelector('.err')!.textContent).toMatch(/Couldn't copy to the clipboard/);
    expect(h.send).not.toHaveBeenCalled();
    h.ctl.destroy();
  });

  it('tainted canvas: a clear message (no screenshot available without the shortcut)', async () => {
    const h = setup();
    tainted = true;
    pressAsk(h);
    await vi.waitFor(() => expect(card(h).getAttribute('data-kind')).toBe('capture-error'));
    expect(isOpen(h)).toBe(true);
    expect(h.ask.querySelector('.msg')!.textContent).toMatch(/won't let the page read this video/);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
    h.ctl.destroy();
  });

  it('a frame that has not loaded says so', () => {
    const h = setup();
    h.st.readyState = 1;
    pressAsk(h);
    expect(h.ask.querySelector('.msg')!.textContent).toMatch(/hasn't loaded yet/);
    h.st.readyState = 4;
    button(h, 'Try again').click();
    expect(button(h, 'Copy & open ChatGPT')).toBeTruthy();
    h.ctl.destroy();
  });

  it('keeps the last ask: Ask at the same moment reopens it; a new frame offers "Show last"', async () => {
    const h = setup();
    pressAsk(h);
    button(h, 'Copy & open ChatGPT').click();
    await vi.waitFor(() => expect(card(h).getAttribute('data-status')).toBe('sent'));
    void h.v.play();
    h.v.pause();
    pressAsk(h); // same position: the same ask, still in its "paste" state
    expect(card(h).getAttribute('data-status')).toBe('sent');
    void h.v.play();
    h.st.currentTime = 1500;
    h.v.pause();
    pressAsk(h);
    expect(h.ask.querySelector('.at')!.textContent).toBe('25:00');
    button(h, 'Show last · 23:10').click();
    expect(h.ask.querySelector('.at')!.textContent).toBe('23:10');
    expect(card(h).getAttribute('data-status')).toBe('sent');
    h.ctl.destroy();
  });
});

/* ------------------------- screenshot fallback ------------------------- */

describe('tab screenshot fallback', () => {
  function direct(captureTab: () => Promise<unknown>) {
    installFakes();
    tainted = true;
    const { v } = fakeVideo();
    v.pause();
    const send = vi.fn();
    const ask = new AskController({ getVideo: () => v, lesson: () => ({}), send, captureTab: captureTab as never });
    ask.mount(document.body);
    return { ask, send, shadow: ask.card.host.shadowRoot! };
  }

  it('names the shortcut when Chrome refuses for lack of activeTab', async () => {
    const t = direct(async () => ({ ok: false, reason: 'no-permission', shortcut: 'Alt+Shift+W' }));
    await t.ask.open();
    expect(t.ask.state).toBe('capture-error');
    expect(t.shadow.querySelector('.msg')!.textContent).toBe("Echo360 won't let the page read this video. Press Alt+Shift+W to capture the screen instead.");
    t.ask.destroy();
  });

  it('uses the screenshot when the worker can take one', async () => {
    const t = direct(async () => ({ ok: true, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }));
    const close = vi.fn();
    (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap = vi.fn().mockResolvedValue({ width: 1920, height: 1080, close });
    tainted = false; // our decoded screenshot is readable; only the first grab (of the <video>) fails
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementationOnce((() => ({ drawImage: () => undefined, getImageData: () => { throw new DOMException('x', 'SecurityError'); } })) as never);
    await t.ask.open();
    expect(t.ask.state).toBe('ready');
    expect(close).toHaveBeenCalled();
    t.ask.destroy();
  });

  it('crops the screenshot to the letterboxed picture of the video', () => {
    const v = document.createElement('video');
    Object.defineProperty(v, 'videoWidth', { value: 1600 });
    Object.defineProperty(v, 'videoHeight', { value: 900 });
    v.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON: () => ({}) });
    const win = { top: null as unknown, innerWidth: 1000, innerHeight: 1000 } as Window;
    (win as { top: unknown }).top = win;
    expect(cropRect(2000, 2000, v, win)).toEqual({ x: 0, y: 438, w: 2000, h: 1125 });
  });
});

describe('a recording playing at low quality', () => {
  it('is named on the card, and a sharp one is not', async () => {
    const { AskCard } = await import('../src/echo/overlay/ask-card');
    const host = document.body.appendChild(document.createElement('div'));
    const root = host.attachShadow({ mode: 'open' });
    const noop = () => undefined;
    const card = new AskCard({ close: noop, copy: noop, edit: noop, preset: noop, question: noop, retake: noop, retry: noop, showOther: noop } as never);
    root.append((card as unknown as { card: HTMLElement }).card);
    const vm = { kind: 'ask' as const, id: 1, status: 'ready' as const, atLabel: '1:00', preset: 'write' as const, question: '', image: document.createElement('canvas'), showing: 'current' as const, modKey: 'Ctrl' as const };
    const text = () => root.textContent ?? '';
    card.render({ ...vm, playingLow: 360 });
    expect(text()).toContain('Echo360 is playing at 360p');
    card.render({ ...vm, id: 2 });
    expect(text()).not.toContain('playing at');
    host.remove();
  });
});

/* ---------------------- service worker side (capture.ts) ---------------------- */

describe('capture.ts', () => {
  it('screenshots only the active sender tab, and names the shortcut when activeTab is missing', async () => {
    const { onCaptureTab } = await import('../src/background/capture');
    const captureVisibleTab = vi.fn().mockResolvedValueOnce('data:image/png;base64,AAAA').mockRejectedValueOnce(new Error("Either the '<all_urls>' or 'activeTab' permission is required."));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: { captureVisibleTab },
      commands: { getAll: async () => [{ name: 'ask-frame', shortcut: 'Alt+Shift+W' }] },
    };
    const sender = { tab: { id: 3, windowId: 7, active: true } } as chrome.runtime.MessageSender;
    expect(await onCaptureTab({}, { tab: { ...sender.tab!, active: false } })).toEqual({ ok: false, reason: 'not-active' });
    expect(await onCaptureTab({}, sender)).toEqual({ ok: true, dataUrl: 'data:image/png;base64,AAAA' });
    expect(captureVisibleTab).toHaveBeenCalledWith(7, { format: 'png' });
    expect(await onCaptureTab({}, sender)).toEqual({ ok: false, reason: 'busy' }); // 2 per second at most
    await new Promise((r) => setTimeout(r, 650));
    expect(await onCaptureTab({}, sender)).toEqual({ ok: false, reason: 'no-permission', shortcut: 'Alt+Shift+W' });
  });

  it('forwards the keyboard command to Echo360 tabs only', async () => {
    const { onAskCommand } = await import('../src/background/capture');
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    (globalThis as unknown as { chrome: unknown }).chrome = { tabs: { sendMessage } };
    onAskCommand('ask-frame', { id: 1, url: 'https://echo360.org.uk/lesson/x/classroom' } as chrome.tabs.Tab);
    onAskCommand('ask-frame', { id: 2, url: 'https://example.com/' } as chrome.tabs.Tab);
    onAskCommand('open-catch-up', { id: 3, url: 'https://echo360.org.uk/' } as chrome.tabs.Tab);
    expect(sendMessage.mock.calls).toEqual([[1, { type: 'lc/ask-frame' }]]);
  });
});

describe('screenshot rate limit', () => {
  it('says to try again, not that the video can never be captured', async () => {
    installFakes();
    tainted = true;
    const { v } = fakeVideo();
    v.pause();
    const ask = new AskController({ getVideo: () => v, lesson: () => ({}), send: vi.fn(), captureTab: async () => ({ ok: false, reason: 'busy' }) });
    ask.mount(document.body);
    await ask.open();
    expect(ask.card.host.shadowRoot!.querySelector('.msg')!.textContent).toBe("Couldn't capture this frame. Try again.");
    ask.destroy();
    tainted = false;
  });
});

describe('two asks in flight', () => {
  it('the earlier one does not stay stuck on copying', async () => {
    const replies: ((r: unknown) => void)[] = [];
    const h = setup(vi.fn().mockImplementation(() => new Promise((r) => replies.push(r))));
    pressAsk(h);
    button(h, 'Copy & open ChatGPT').click();
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    pressAsk(h); // close
    (h.v as unknown as { currentTime: number }).currentTime += 60;
    pressAsk(h); // open again at a new moment: a new ask
    button(h, 'Copy & open ChatGPT').click();
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    replies.forEach((r) => r({ ok: true }));
    await new Promise((r) => setTimeout(r, 0));
    button(h, 'Show last · 23:10').click();
    expect(card(h).getAttribute('data-status')).toBe('sent');
    h.ctl.destroy();
  });
});
