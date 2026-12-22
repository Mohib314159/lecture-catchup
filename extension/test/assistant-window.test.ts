import { describe, expect, it } from 'vitest';
import { chatGptTarget, conversationUrl, dockPlan, onAssistantHandoff, onAssistantWindow } from '../src/background/assistant-window';
import { routeAccepts } from '../src/background/router';
import { MSG_ASSISTANT_HANDOFF, MSG_ASSISTANT_WINDOW } from '../../core/src/messages';

describe('ChatGPT window URLs', () => {
  it('accepts only chatgpt.com home and conversation/GPT pages, stripping query and hash', () => {
    expect(chatGptTarget('https://chatgpt.com/')).toBe('https://chatgpt.com/');
    expect(chatGptTarget('https://chatgpt.com/c/6750a1b2-1234-abcd')).toBe('https://chatgpt.com/c/6750a1b2-1234-abcd');
    expect(chatGptTarget('https://chatgpt.com/g/g-abc-maths/c/123?model=x#y')).toBe('https://chatgpt.com/g/g-abc-maths/c/123');
    expect(chatGptTarget('https://chatgpt.com/backend-api/conversation')).toBeUndefined();
    expect(chatGptTarget('https://chatgpt.com/auth/login')).toBeUndefined();
    expect(chatGptTarget('http://chatgpt.com/')).toBeUndefined();
    expect(chatGptTarget('https://chatgpt.com.evil.com/')).toBeUndefined();
    expect(chatGptTarget('https://user:pw@chatgpt.com/')).toBeUndefined();
    expect(chatGptTarget(42)).toBeUndefined();
  });
  it('recognises conversation URLs only', () => {
    expect(conversationUrl('https://chatgpt.com/c/abc-123/')).toBe('https://chatgpt.com/c/abc-123');
    expect(conversationUrl('https://chatgpt.com/g/g-1/c/xyz')).toBe('https://chatgpt.com/g/g-1/c/xyz');
    expect(conversationUrl('https://chatgpt.com/')).toBeUndefined();
    expect(conversationUrl('https://auth.openai.com/c/abc')).toBeUndefined();
    expect(conversationUrl(undefined)).toBeUndefined();
  });
});

describe('dock geometry', () => {
  const app = { left: 0, top: 0, width: 1920, height: 1040, state: 'maximized' };
  it('shares the screen with THE app window in side mode', () => {
    const p = dockPlan(app, 'side', true);
    expect(p.app).toEqual({ left: 0, top: 0, width: 1920 - p.chat.width, height: 1040 });
    expect(p.chat.left + p.chat.width).toBe(1920);
    expect(p.chat.width).toBeGreaterThanOrEqual(420);
    expect(p.chat.width).toBeLessThanOrEqual(680);
  });
  it('never resizes a window it may not touch, a full-screen one or a narrow one', () => {
    expect(dockPlan(app, 'side', false).app).toBeUndefined();
    expect(dockPlan({ ...app, state: 'fullscreen' }, 'side', true).app).toBeUndefined();
    expect(dockPlan({ ...app, width: 900 }, 'side', true).app).toBeUndefined();
    expect(dockPlan(app, 'float', true).app).toBeUndefined();
  });
  it('compact sits inside the sender window at the top right, at most 440 x 720', () => {
    const p = dockPlan({ left: 100, top: 50, width: 1920, height: 1080, state: 'fullscreen' }, 'compact', true);
    expect(p.app).toBeUndefined();
    expect(p.chat).toEqual({ left: 100 + 1920 - 440 - 16, top: 66, width: 440, height: 720 });
    const small = dockPlan({ left: 0, top: 0, width: 400, height: 500 }, 'compact', false);
    expect(small.chat.width).toBeLessThanOrEqual(400 - 32);
    expect(small.chat.height).toBeLessThanOrEqual(500 - 32);
  });
});

describe('assistant routes', () => {
  it('accepts the panel from our pages and the frame handoff from our Echo360 script only', () => {
    expect(routeAccepts(MSG_ASSISTANT_WINDOW, 'extension-page')).toBe(true);
    expect(routeAccepts(MSG_ASSISTANT_WINDOW, 'echo-content')).toBe(false);
    expect(routeAccepts(MSG_ASSISTANT_HANDOFF, 'extension-page')).toBe(true);
    expect(routeAccepts(MSG_ASSISTANT_HANDOFF, 'echo-content')).toBe(true);
    expect(routeAccepts(MSG_ASSISTANT_HANDOFF, 'other-content')).toBe(false);
    expect(routeAccepts(MSG_ASSISTANT_HANDOFF, 'foreign')).toBe(false);
  });
  it('rejects bad payloads before touching any window', async () => {
    expect(await onAssistantWindow({ action: 'open', url: 'https://evil.com/' }, {})).toMatchObject({ ok: false, reason: 'not-allowed' });
    expect(await onAssistantWindow({ action: 'nope' }, {})).toMatchObject({ ok: false });
    expect(await onAssistantHandoff({ source: 'x', clipboard: 'text' }, {})).toEqual({ ok: false, reason: 'error' });
    expect(await onAssistantHandoff({ source: 'lecture', placement: 'side', clipboard: 'audio' }, {})).toEqual({ ok: false, reason: 'error' });
  });
});

/* ------------------------- chrome-level behaviour (fake browser) ------------------------- */

import { afterEach, beforeEach, vi } from 'vitest';
import { installAssistantWindow, openChatWindow, chatWindowStatus } from '../src/background/assistant-window';

type Win = { id: number; type: string; state: string; left: number; top: number; width: number; height: number };
type Tab = { id: number; windowId: number; url: string; active: boolean };

function fakeChrome() {
  const wins = new Map<number, Win>();
  const tabs = new Map<number, Tab>();
  const removed: ((id: number) => void)[] = [];
  let next = 100;
  const area = (o: Record<string, unknown>) => ({
    get: async (k: string) => (k in o ? { [k]: structuredClone(o[k]) } : {}),
    set: async (v: Record<string, unknown>) => void Object.assign(o, structuredClone(v)),
    remove: async (k: string) => void delete o[k],
  });
  const withTabs = (w: Win) => ({ ...w, tabs: [...tabs.values()].filter((t) => t.windowId === w.id) });
  const api = {
    runtime: { getURL: (p: string) => `chrome-extension://ext/${p}`, id: 'ext' },
    storage: { session: area({}), local: area({}) },
    windows: {
      getAll: async () => [...wins.values()].map(withTabs),
      get: async (id: number) => {
        const w = wins.get(id);
        if (!w) throw new Error('no window');
        return withTabs(w);
      },
      create: async (o: { url: string; type: string; left?: number; top?: number; width?: number; height?: number }) => {
        const w: Win = { id: next++, type: o.type, state: 'normal', left: o.left ?? 0, top: o.top ?? 0, width: o.width ?? 800, height: o.height ?? 600 };
        wins.set(w.id, w);
        const t: Tab = { id: next++, windowId: w.id, url: o.url, active: true };
        tabs.set(t.id, t);
        return withTabs(w);
      },
      update: async (id: number, u: Partial<Win>) => {
        const w = wins.get(id);
        if (!w) throw new Error('no window');
        const { focused: _f, ...rest } = u as Partial<Win> & { focused?: boolean };
        Object.assign(w, rest);
        return w;
      },
      onRemoved: { addListener: (f: (id: number) => void) => removed.push(f) },
    },
    tabs: {
      get: async (id: number) => {
        const t = tabs.get(id);
        if (!t) throw new Error('no tab');
        return { ...t };
      },
      update: async (id: number, u: Partial<Tab>) => Object.assign(tabs.get(id)!, u),
      create: async (o: { url: string }) => ({ id: next++, url: o.url }),
    },
  };
  return { api, wins, tabs, fireRemoved: (id: number) => removed.forEach((f) => f(id)) };
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('THE ChatGPT window (fake browser)', () => {
  let b: ReturnType<typeof fakeChrome>;
  const APP_WIN = 1;
  beforeEach(() => {
    b = fakeChrome();
    b.wins.set(APP_WIN, { id: APP_WIN, type: 'popup', state: 'maximized', left: 0, top: 0, width: 1920, height: 1040 });
    b.tabs.set(10, { id: 10, windowId: APP_WIN, url: 'chrome-extension://ext/app/index.html#/today', active: true });
    vi.stubGlobal('chrome', b.api);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('docks beside THE app window, reuses the one window, and maximises the app again on close', async () => {
    installAssistantWindow();
    expect(await openChatWindow({ dock: 'side', senderWindowId: APP_WIN })).toMatchObject({ ok: true, open: true });
    const chat = [...b.wins.values()].find((w) => w.id !== APP_WIN)!;
    const app = b.wins.get(APP_WIN)!;
    expect(chat.left + chat.width).toBe(1920);
    expect(app.width + chat.width).toBe(1920);
    expect(app.state).toBe('normal');

    const tab = [...b.tabs.values()].find((t) => t.windowId === chat.id)!;
    expect(await openChatWindow({ dock: 'side', url: 'https://chatgpt.com/c/abc', senderWindowId: APP_WIN })).toMatchObject({ ok: true, url: 'https://chatgpt.com/c/abc' });
    expect(b.wins.size).toBe(2);
    expect(b.tabs.get(tab.id)!.url).toBe('https://chatgpt.com/c/abc');
    expect(await chatWindowStatus()).toEqual({ ok: true, open: true, url: 'https://chatgpt.com/c/abc' });

    b.wins.delete(chat.id);
    b.tabs.delete(tab.id);
    b.fireRemoved(chat.id);
    await settle();
    expect(b.wins.get(APP_WIN)!.state).toBe('maximized');
  });

  it('places a compact window over a full-screen lecture without resizing anything', async () => {
    b.wins.set(2, { id: 2, type: 'popup', state: 'fullscreen', left: 0, top: 0, width: 1920, height: 1080 });
    b.tabs.set(20, { id: 20, windowId: 2, url: 'https://echo360.org.uk/lesson/x/classroom', active: true });
    await openChatWindow({ dock: 'compact', senderWindowId: 2 });
    const chat = [...b.wins.values()].find((w) => w.id !== APP_WIN && w.id !== 2)!;
    expect(chat).toMatchObject({ left: 1920 - 440 - 16, top: 16, width: 440, height: 720 });
    expect(b.wins.get(2)!.state).toBe('fullscreen');
    expect(b.wins.get(APP_WIN)!.state).toBe('maximized');
  });

  it('never resizes a user window that sent the request', async () => {
    b.wins.set(3, { id: 3, type: 'normal', state: 'maximized', left: 0, top: 0, width: 1600, height: 900 });
    await openChatWindow({ dock: 'side', senderWindowId: 3 });
    expect(b.wins.get(3)).toMatchObject({ state: 'maximized', width: 1600 });
  });
});

describe('re-docking after a full-screen lecture', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not shrink the app window again, and restores a non-maximised one on close', async () => {
    const b = fakeChrome();
    b.wins.set(1, { id: 1, type: 'popup', state: 'normal', left: 0, top: 0, width: 1920, height: 1040 });
    b.tabs.set(10, { id: 10, windowId: 1, url: 'chrome-extension://ext/app/index.html#/today', active: true });
    b.wins.set(2, { id: 2, type: 'popup', state: 'fullscreen', left: 0, top: 0, width: 1920, height: 1080 });
    b.tabs.set(20, { id: 20, windowId: 2, url: 'https://echo360.org.uk/lesson/x/classroom', active: true });
    vi.stubGlobal('chrome', b.api);
    installAssistantWindow();
    await openChatWindow({ dock: 'side', senderWindowId: 1 });
    const shared = b.wins.get(1)!.width;
    const chat = [...b.wins.values()].find((w) => w.id !== 1 && w.id !== 2)!;
    await openChatWindow({ dock: 'compact', senderWindowId: 2 });
    await openChatWindow({ dock: 'side', senderWindowId: 1 });
    expect(b.wins.get(1)!.width).toBe(shared);
    b.wins.delete(chat.id);
    b.fireRemoved(chat.id);
    await settle();
    expect(b.wins.get(1)!.width).toBe(1920);
  });
});
