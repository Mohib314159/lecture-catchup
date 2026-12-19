// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetBridge, getBridgeStatus, isNewer, pushState, startBridge } from './bridge';

const st = (updatedAt?: string): any => ({ version: 1, modules: [], lectures: [], sheets: [], sessions: [], updatedAt });
const ext = { echoSections: {}, watch: {} };

function reply(msg: any, over: Partial<MessageEventInit> = {}) {
  window.dispatchEvent(new MessageEvent('message', { data: { source: 'lc-ext', ...msg }, source: window, origin: location.origin, ...over }));
}

let posted: any[];
beforeEach(() => {
  vi.useFakeTimers();
  posted = [];
  vi.spyOn(window, 'postMessage').mockImplementation(((m: any) => void posted.push(m)) as any);
});
afterEach(() => {
  _resetBridge();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('bridge page side', () => {
  it('says hello and becomes absent after 1.5s, re-hellos every 10s', () => {
    startBridge(() => {});
    expect(posted).toEqual([{ source: 'lc-page', type: 'hello' }]);
    vi.advanceTimersByTime(1499);
    vi.advanceTimersByTime(1);
    expect(getBridgeStatus()).toBe('absent');
    vi.advanceTimersByTime(10_000);
    expect(posted.filter((p) => p.type === 'hello').length).toBe(2);
  });

  it('connects on data, stops re-hello', () => {
    const onData = vi.fn();
    startBridge(onData);
    reply({ type: 'data', ext, state: null });
    expect(getBridgeStatus()).toBe('connected');
    expect(onData).toHaveBeenCalledWith(ext, null);
    vi.advanceTimersByTime(30_000);
    expect(posted.filter((p) => p.type === 'hello').length).toBe(1);
  });

  it('late reply after absent still connects', () => {
    startBridge(() => {});
    vi.advanceTimersByTime(2000);
    reply({ type: 'data', ext, state: null });
    expect(getBridgeStatus()).toBe('connected');
  });

  it('ignores other sources, wrong tags and malformed data', () => {
    const onData = vi.fn();
    startBridge(onData);
    reply({ type: 'data', ext, state: null }, { source: null });
    reply({ type: 'data', ext, state: null }, { origin: 'https://evil.example' });
    reply({ type: 'data', ext, state: null, source: 'other' });
    reply({ type: 'data', ext: 'nope', state: null });
    reply({ type: 'nope' });
    expect(onData).not.toHaveBeenCalled();
    expect(getBridgeStatus()).toBe('absent');
  });

  it('drops a malformed state but keeps the ext data', () => {
    const onData = vi.fn();
    startBridge(onData);
    reply({ type: 'data', ext, state: { version: 2 } });
    expect(onData).toHaveBeenCalledWith(ext, null);
  });

  it('pushState is a no-op until connected', () => {
    startBridge(() => {});
    pushState(st('2026-01-01T00:00:00Z'));
    vi.advanceTimersByTime(1000);
    expect(posted.some((p) => p.type === 'state')).toBe(false);
  });

  it('debounces pushes and sends only the latest', () => {
    startBridge(() => {});
    reply({ type: 'data', ext, state: null });
    pushState(st('2026-01-01T00:00:01Z'));
    vi.advanceTimersByTime(300);
    pushState(st('2026-01-01T00:00:02Z'));
    vi.advanceTimersByTime(499);
    expect(posted.some((p) => p.type === 'state')).toBe(false);
    vi.advanceTimersByTime(1);
    const sent = posted.filter((p) => p.type === 'state');
    expect(sent).toHaveLength(1);
    expect(sent[0].state.updatedAt).toBe('2026-01-01T00:00:02Z');
  });

  it('does not echo state that came from the bridge, nor push the same state twice', () => {
    startBridge(() => {});
    reply({ type: 'data', ext, state: st('2026-02-01T00:00:00Z') });
    pushState(st('2026-02-01T00:00:00Z'));
    vi.advanceTimersByTime(1000);
    expect(posted.some((p) => p.type === 'state')).toBe(false);
    pushState(st('2026-02-02T00:00:00Z'));
    vi.advanceTimersByTime(1000);
    pushState(st('2026-02-02T00:00:00Z'));
    vi.advanceTimersByTime(1000);
    expect(posted.filter((p) => p.type === 'state')).toHaveLength(1);
  });

  it('does not push states without updatedAt (untouched sample data)', () => {
    startBridge(() => {});
    reply({ type: 'data', ext, state: null });
    pushState(st(undefined));
    vi.advanceTimersByTime(1000);
    expect(posted.some((p) => p.type === 'state')).toBe(false);
  });

  it('isNewer: newest wins', () => {
    expect(isNewer('2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z')).toBe(true);
    expect(isNewer('2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')).toBe(false);
    expect(isNewer('2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')).toBe(false);
    expect(isNewer('2026-01-01T00:00:00Z', undefined)).toBe(true);
    expect(isNewer(undefined, '2026-01-01T00:00:00Z')).toBe(false);
    expect(isNewer('garbage', undefined)).toBe(false);
  });
});
