import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_MESSAGES,
  MAX_TEXT,
  _setThreadStore,
  boundThread,
  clearHistory,
  getThread,
  loadHistory,
  memoryThreadStore,
  patchMessage,
  threadsToPrune,
  updateThread,
} from './history';
import { GENERAL_THREAD, questionThreadKey, type ChatMessage, type Thread } from './types';

const msg = (id: string, text = 'hello', role: ChatMessage['role'] = 'user'): ChatMessage => ({ id, role, text, at: new Date().toISOString() });
const init = (key: string) => () => ({ key, title: key });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('assistant history', () => {
  let store: ReturnType<typeof memoryThreadStore>;
  beforeEach(() => {
    store = memoryThreadStore();
    _setThreadStore(store);
  });

  it('keeps a separate thread per question and a general thread, and persists them', async () => {
    const q1 = questionThreadKey('s1', 'q1');
    const q2 = questionThreadKey('s1', 'q2');
    updateThread(q1, init(q1), (t) => ({ ...t, messages: [...t.messages, msg('a', 'about q1')] }));
    updateThread(q2, init(q2), (t) => ({ ...t, messages: [...t.messages, msg('b', 'about q2')] }));
    updateThread(GENERAL_THREAD, init(GENERAL_THREAD), (t) => ({ ...t, messages: [...t.messages, msg('c', 'general')] }));
    updateThread(q1, init(q1), (t) => ({ ...t, messages: [...t.messages, msg('d', 'reply', 'assistant')] }));
    await flush();
    expect(store.data.get(q1)!.messages.map((m) => m.text)).toEqual(['about q1', 'reply']);
    expect(store.data.get(q2)!.messages).toHaveLength(1);

    // A fresh session reads everything back.
    _setThreadStore(store);
    expect(getThread(q1)).toBeUndefined();
    await loadHistory();
    expect(getThread(q1)!.messages.map((m) => m.id)).toEqual(['a', 'd']);
    expect(getThread(GENERAL_THREAD)!.messages[0].text).toBe('general');
  });

  it('patches messages in place (streaming) and saves when asked', async () => {
    const k = GENERAL_THREAD;
    updateThread(k, init(k), (t) => ({ ...t, messages: [msg('r', '', 'assistant')] }));
    await flush();
    patchMessage(k, 'r', { text: 'partial' }, { save: false });
    await flush();
    expect(getThread(k)!.messages[0].text).toBe('partial');
    expect(store.data.get(k)!.messages[0].text).toBe('');
    patchMessage(k, 'r', { text: 'done', status: 'done' });
    await flush();
    expect(store.data.get(k)!.messages[0].text).toBe('done');
  });

  it('bounds messages per thread and the length of stored text', () => {
    const t: Thread = { key: 'k', title: 'k', updatedAt: '', messages: Array.from({ length: MAX_MESSAGES + 30 }, (_, i) => msg(String(i))) };
    const b = boundThread(t);
    expect(b.messages).toHaveLength(MAX_MESSAGES);
    expect(b.messages[0].id).toBe('30');
    const long = boundThread({ ...t, messages: [{ ...msg('x', 'y'.repeat(MAX_TEXT + 500)), prompt: 'p'.repeat(MAX_TEXT + 1) }] });
    expect(long.messages[0].text.length).toBeLessThanOrEqual(MAX_TEXT + 10);
    expect(long.messages[0].prompt!.length).toBeLessThanOrEqual(MAX_TEXT + 10);
  });

  it('drops the least recently used threads beyond the cap, never the one being written', () => {
    const ts = (i: number): Thread => ({ key: `t${i}`, title: '', messages: [], updatedAt: `2026-12-${String(i + 1).padStart(2, '0')}` });
    const list = [ts(0), ts(1), ts(2), ts(3), ts(4)];
    expect(threadsToPrune(list, 3)).toEqual(['t0', 't1']);
    expect(threadsToPrune(list, 3, 't0')).toEqual(['t1', 't2']);
    expect(threadsToPrune(list, 10)).toEqual([]);
  });

  it('clears everything', async () => {
    updateThread('k', init('k'), (t) => ({ ...t, messages: [msg('a')] }));
    await flush();
    await clearHistory();
    expect(getThread('k')).toBeUndefined();
    expect(store.data.size).toBe(0);
  });
});

describe('two windows', () => {
  it('a window with an older copy does not overwrite newer messages', async () => {
    const store = memoryThreadStore();
    _setThreadStore(store);
    updateThread('k', init('k'), (t) => ({ ...t, messages: [msg('a')] }));
    await flush();
    // Another window adds a reply and learns the conversation.
    await store.put({ key: 'k', title: 'k', updatedAt: 'z', chatUrl: 'https://chatgpt.com/c/1', messages: [{ ...msg('b', 'theirs'), at: '2099-01-01' }] });
    updateThread('k', init('k'), (t) => ({ ...t, messages: [...t.messages, msg('c', 'mine')] }));
    await flush();
    expect(store.data.get('k')!.messages.map((m) => m.id)).toEqual(['a', 'c', 'b']);
    expect(getThread('k')!.messages).toHaveLength(3);
    expect(store.data.get('k')!.chatUrl).toBe('https://chatgpt.com/c/1');
    // Starting a new chat still forgets the old conversation.
    updateThread('k', init('k'), (t) => ({ ...t, chatUrl: undefined, chatResetAt: new Date().toISOString() }));
    await flush();
    expect(store.data.get('k')!.chatUrl).toBeUndefined();
  });
});
