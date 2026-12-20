// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./store', () => ({ getState: () => ({}), isExtension: true }));

import { listenForAppNavigation, routeFromHash } from './workspace';

describe('routeFromHash', () => {
  it('parses routes, params and queries', () => {
    expect(routeFromHash('#/today')).toEqual({ route: 'today' });
    expect(routeFromHash('#/sheet/s%201')).toEqual({ route: 'sheet', param: 's 1' });
    expect(routeFromHash('#/search?q=a%20b')).toEqual({ route: 'search', query: { q: 'a b' } });
  });
  it('rejects anything else', () => {
    for (const x of ['#/nope', 'today', '', undefined, 5, `#/${'a'.repeat(400)}`]) expect(routeFromHash(x)).toBeNull();
  });
});

describe('listenForAppNavigation', () => {
  const orig = (globalThis as { chrome?: unknown }).chrome;
  afterEach(() => {
    (globalThis as { chrome?: unknown }).chrome = orig;
    location.hash = '';
  });

  function install() {
    let handler!: (m: unknown, s: { id?: string }, r: (x: unknown) => void) => unknown;
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { id: 'me', onMessage: { addListener: (h: typeof handler) => (handler = h), removeListener: vi.fn() } },
    };
    const stop = listenForAppNavigation();
    return { handler, stop };
  }

  it('changes only the hash, in place, and replies ok', () => {
    const { handler } = install();
    const reply = vi.fn();
    const before = location.href.split('#')[0];
    handler({ type: 'lc/app-navigate', hash: '#/sheet/abc' }, { id: 'me' }, reply);
    expect(location.hash).toBe('#/sheet/abc');
    expect(location.href.split('#')[0]).toBe(before);
    expect(reply).toHaveBeenCalledWith({ ok: true });
  });

  it('ignores other messages and other extensions, and refuses bad hashes', () => {
    const { handler } = install();
    const reply = vi.fn();
    expect(handler({ type: 'other' }, { id: 'me' }, reply)).toBeUndefined();
    expect(handler({ type: 'lc/app-navigate', hash: '#/plan' }, { id: 'evil' }, reply)).toBeUndefined();
    expect(location.hash).toBe('');
    handler({ type: 'lc/app-navigate', hash: '#/bogus' }, { id: 'me' }, reply);
    expect(reply).toHaveBeenCalledWith({ ok: false });
  });
});
