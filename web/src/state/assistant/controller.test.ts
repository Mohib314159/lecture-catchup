import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProblemSheet, SheetQuestion } from '@core';
import { HINT_ONLY_RULES } from '@core/tutor';
import { _resetDesktopSeen, addPastedReply, captureConversation, preparePrompt, sendMessage, type SendInput } from './controller';
import { _setThreadStore, getThread, memoryThreadStore, updateThread } from './history';
import { createHandoffProvider } from './handoff';
import { ProviderError, type AssistantProvider } from './provider';
import { questionThreadKey, type Thread } from './types';

const sheet = { id: 's1', moduleId: 'm1', title: 'Sheet 4' } as ProblemSheet;
const question = { id: 'q2', label: '2(b)', status: 'attempting', activeSec: 0 } as SheetQuestion;
const key = questionThreadKey('s1', 'q2');

function input(over: Partial<SendInput> = {}): SendInput {
  return {
    scope: { threadKey: key, title: 'Q2(b) · Sheet 4', sheet, question, moduleName: 'Analysis 3', studyLevel: 'mathematics', questionText: 'Show f is uniformly continuous.' },
    includeQuestion: true,
    action: 'hint',
    mode: 'hint-only',
    text: 'stuck on delta',
    attachments: [],
    fresh: false,
    target: 'window',
    ...over,
  };
}

function fakeHandoff(over: { copied?: boolean; opened?: boolean } = {}) {
  const calls: { copy: string[]; open: { url?: string; dock: string }[] } = { copy: [], open: [] };
  const provider = createHandoffProvider(() => ({ target: 'window', dock: 'side' }), {
    copy: async (t) => {
      calls.copy.push(t);
      return over.copied ?? true;
    },
    send: async (msg) => {
      calls.open.push({ url: msg.url, dock: msg.dock ?? '' });
      return { ok: over.opened ?? true, open: over.opened ?? true };
    },
  });
  return { provider, calls };
}

describe('preparePrompt', () => {
  it('a new conversation carries the rules, the question and nothing that was not ticked', () => {
    const p = preparePrompt(input(), undefined, false);
    expect(p.followUp).toBe(false);
    expect(p.mode).toBe('hint-only');
    expect(p.handoffText).toContain(HINT_ONLY_RULES[2]);
    expect(p.handoffText).toContain('Question: 2(b)');
    expect(p.handoffText).toContain('Show f is uniformly continuous.');
    expect(p.handoffText).not.toContain('attached');
    expect(p.instructions).toContain('HINT-ONLY');
    expect(p.messages[p.messages.length - 1].role).toBe('user');
  });

  it('removing the question chip removes the question from the prompt', () => {
    const p = preparePrompt(input({ includeQuestion: false }), undefined, false);
    expect(p.handoffText).not.toContain('2(b)');
    expect(p.handoffText).not.toContain('uniformly continuous');
  });

  it('lists attachments only when the user ticked them', () => {
    const p = preparePrompt(input({ attachments: [{ resourceId: 'r1', name: 'Sheet 4.pdf', kind: 'sheet' }] }), undefined, false);
    expect(p.handoffText).toContain('I have attached: Sheet 4.pdf.');
  });

  it('continues a known ChatGPT conversation with a short follow-up', () => {
    const t: Thread = { key, title: '', updatedAt: '', chatUrl: 'https://chatgpt.com/c/1', lastMode: 'hint-only', messages: [{ id: 'a', role: 'user', text: 'first', at: '' }] };
    const p = preparePrompt(input(), t, false);
    expect(p.followUp).toBe(true);
    expect(p.handoffText).not.toContain('Question text');
    expect(p.handoffText).toMatch(/Hint-only mode is still on/);
    const fresh = preparePrompt(input({ fresh: true }), t, false);
    expect(fresh.followUp).toBe(false);
    expect(fresh.handoffText).toContain('Me: first');
  });

  it('desktop follow-ups depend on an earlier handoff in this session', () => {
    expect(preparePrompt(input({ target: 'desktop' }), undefined, true).followUp).toBe(true);
    expect(preparePrompt(input({ target: 'desktop' }), undefined, false).followUp).toBe(false);
  });

  it('a full solution only comes from the solution action', () => {
    expect(preparePrompt(input({ action: 'chat', mode: 'hint-only' }), undefined, false).handoffText).not.toMatch(/^Mode: full solution/m);
    const s = preparePrompt(input({ action: 'solution' }), undefined, false);
    expect(s.mode).toBe('normal');
    expect(s.handoffText).toMatch(/^Mode: full solution/m);
  });
});

describe('sendMessage with the handoff provider', () => {
  beforeEach(() => {
    _setThreadStore(memoryThreadStore());
    _resetDesktopSeen();
  });

  it('copies the exact prompt first, opens a new chat, and records the message', async () => {
    const { provider, calls } = fakeHandoff();
    const out = await sendMessage(input(), provider);
    expect(out).toMatchObject({ ok: true, handoff: { target: 'window', copied: true, opened: true } });
    const t = getThread(key)!;
    expect(t.messages).toHaveLength(1);
    const m = t.messages[0];
    expect(m).toMatchObject({ role: 'user', text: 'stuck on delta', action: 'hint', mode: 'hint-only', via: 'window', copied: true, status: 'done' });
    expect(calls.copy[0]).toBe(m.prompt);
    expect(calls.open[0]).toEqual({ url: 'https://chatgpt.com/', dock: 'side' });
    expect(t.lastMode).toBe('hint-only');
  });

  it('reopens the question’s own ChatGPT conversation next time', async () => {
    updateThread(key, () => ({ key, title: 't' }), (t) => ({ ...t, chatUrl: 'https://chatgpt.com/c/abc' }));
    const { provider, calls } = fakeHandoff();
    await sendMessage(input({ text: 'next' }), provider);
    expect(calls.open[0].url).toBe('https://chatgpt.com/c/abc');
    await sendMessage(input({ text: 'again', fresh: true }), provider);
    expect(calls.open[1].url).toBe('https://chatgpt.com/');
    expect(getThread(key)!.chatUrl).toBeUndefined();
  });

  it('marks the message when the window could not open, and when copying was blocked', async () => {
    const { provider } = fakeHandoff({ opened: false, copied: false });
    const out = await sendMessage(input(), provider);
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe('window-failed');
    expect(getThread(key)!.messages[0]).toMatchObject({ status: 'error', error: 'window-failed', copied: false });
  });

  it('desktop target copies without opening a window', async () => {
    const copy = vi.fn(async () => true);
    const open = vi.fn();
    const provider = createHandoffProvider(() => ({ target: 'desktop', dock: 'side' }), { copy, send: open });
    const out = await sendMessage(input({ target: 'desktop' }), provider);
    expect(out.handoff).toEqual({ target: 'desktop', copied: true, opened: false });
    expect(open).not.toHaveBeenCalled();
    expect(getThread(key)!.messages[0].via).toBe('desktop');
  });

  it('keeps a pasted reply in the thread', async () => {
    const { provider } = fakeHandoff();
    await sendMessage(input(), provider);
    addPastedReply(input().scope, 'Try \\(\\delta = \\varepsilon/2\\)?');
    const t = getThread(key)!;
    expect(t.messages[1]).toMatchObject({ role: 'assistant', via: 'pasted', text: 'Try \\(\\delta = \\varepsilon/2\\)?' });
  });
});

describe('streaming providers', () => {
  beforeEach(() => _setThreadStore(memoryThreadStore()));

  it('streams deltas into one reply', async () => {
    const provider: AssistantProvider = {
      id: 'helper',
      label: 'test',
      streaming: true,
      async send(req, opts) {
        expect(req.instructions).toContain('HINT-ONLY');
        opts?.onDelta?.('Consider ');
        opts?.onDelta?.('compactness.');
        return { kind: 'reply', text: 'Consider compactness.' };
      },
    };
    await sendMessage(input(), provider);
    const [user, reply] = getThread(key)!.messages;
    expect(user.via).toBe('direct');
    expect(reply).toMatchObject({ role: 'assistant', text: 'Consider compactness.', status: 'done' });
  });

  it('cancellation keeps the partial text and marks it stopped', async () => {
    const ctrl = new AbortController();
    const provider: AssistantProvider = {
      id: 'helper',
      label: 'test',
      streaming: true,
      send: (_req, opts) =>
        new Promise((_res, rej) => {
          opts?.onDelta?.('Half an');
          opts?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }),
    };
    const p = sendMessage(input(), provider, { signal: ctrl.signal });
    ctrl.abort();
    const out = await p;
    expect(out.error?.code).toBe('cancelled');
    expect(getThread(key)!.messages[1]).toMatchObject({ text: 'Half an', status: 'cancelled' });
  });

  it('a usage limit stops with a clear code', async () => {
    const provider: AssistantProvider = { id: 'helper', label: 't', streaming: true, send: async () => Promise.reject(new ProviderError('usage-limit')) };
    const out = await sendMessage(input(), provider);
    expect(out.error?.code).toBe('usage-limit');
    expect(getThread(key)!.messages[1]).toMatchObject({ status: 'error', error: 'usage-limit' });
  });
});

describe('captureConversation', () => {
  beforeEach(() => _setThreadStore(memoryThreadStore()));

  it('remembers the ChatGPT conversation after a recent window handoff, once, and never for two threads', async () => {
    const { provider } = fakeHandoff();
    await sendMessage(input(), provider);
    expect(await captureConversation(key, async () => 'https://chatgpt.com/c/new')).toBe('https://chatgpt.com/c/new');
    expect(getThread(key)!.chatUrl).toBe('https://chatgpt.com/c/new');
    // already known: not overwritten by whatever the window shows later
    expect(await captureConversation(key, async () => 'https://chatgpt.com/c/other')).toBeUndefined();
    // another question cannot claim the same conversation
    const k2 = questionThreadKey('s1', 'q3');
    await sendMessage(input({ scope: { ...input().scope, threadKey: k2 } }), provider);
    expect(await captureConversation(k2, async () => 'https://chatgpt.com/c/new')).toBeUndefined();
  });

  it('does nothing without a window handoff', async () => {
    const read = vi.fn(async () => 'https://chatgpt.com/c/x');
    expect(await captureConversation(key, read)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });
});
