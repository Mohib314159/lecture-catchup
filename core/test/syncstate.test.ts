import { describe, expect, it } from 'vitest';
import {
  mergeSourceStatus,
  BACKOFF_CAP_MS, backoffMs, canRetryNow, combineStatus, describeSource, initialStatus, isStale, reduceSource, type MachineStatus,
} from '../src/syncstate';

const T = Date.parse('2026-12-01T10:00:00Z');

describe('reduceSource', () => {
  it('start -> progress -> success', () => {
    let s = reduceSource(initialStatus(), { type: 'start', now: T });
    expect(s.state).toBe('syncing');
    s = reduceSource(s, { type: 'progress', now: T + 1, done: 2, total: 10 });
    expect(s.progress).toEqual({ done: 2, total: 10 });
    s = reduceSource(s, { type: 'success', now: T + 2 });
    expect(s).toMatchObject({ state: 'ok', attempts: 0, lastOkAt: T + 2, progress: undefined });
  });
  it('signed out gives actionable message and blocks retry', () => {
    const s = reduceSource(initialStatus(), { type: 'signedOut', now: T }, 'moodle');
    expect(s.state).toBe('signed-out');
    expect(s.message).toBe('Moodle needs you to sign in. Open Moodle once in this browser, then press Sync now.');
    expect(canRetryNow(s, T + 1e9)).toBe(false);
  });
  it('offline then retry', () => {
    const s = reduceSource(initialStatus(), { type: 'offline', now: T });
    expect(s.state).toBe('offline');
    expect(canRetryNow(s, T)).toBe(true);
    expect(reduceSource(s, { type: 'retry', now: T }).state).toBe('syncing');
  });
  it('error increments attempts and sets backoff; retry waits unless forced', () => {
    let s = reduceSource(initialStatus(), { type: 'error', now: T, detail: 'HTTP 500' }, 'echo');
    expect(s.attempts).toBe(1);
    expect(s.message).toContain('HTTP 500');
    expect(s.nextRetryAt).toBeGreaterThan(T);
    expect(reduceSource(s, { type: 'retry', now: T + 1 })).toBe(s);
    expect(reduceSource(s, { type: 'retry', now: T + 1, force: true }).state).toBe('syncing');
    expect(reduceSource(s, { type: 'retry', now: s.nextRetryAt! }).state).toBe('syncing');
    s = reduceSource(s, { type: 'error', now: T + 10, detail: 'x' });
    expect(s.attempts).toBe(2);
  });
  it('non-retryable error has no nextRetryAt', () => {
    const s = reduceSource(initialStatus(), { type: 'error', now: T, detail: 'bad', retryable: false });
    expect(s.nextRetryAt).toBeUndefined();
    expect(canRetryNow(s, T)).toBe(false);
  });
  it('success clears error state; reset returns initial', () => {
    let s = reduceSource(initialStatus(), { type: 'error', now: T, detail: 'x' });
    s = reduceSource(s, { type: 'success', now: T + 1 });
    expect(s.nextRetryAt).toBeUndefined();
    expect(reduceSource(s, { type: 'reset' })).toEqual(initialStatus());
  });
});

describe('backoff', () => {
  it('grows exponentially and caps', () => {
    const a = [1, 2, 3, 4].map((n) => backoffMs(n, 1));
    expect(a[1]).toBeGreaterThan(a[0]);
    expect(a[3]).toBeGreaterThan(a[1]);
    expect(backoffMs(50, 3)).toBeLessThanOrEqual(BACKOFF_CAP_MS);
    expect(backoffMs(50, 3)).toBeGreaterThan(BACKOFF_CAP_MS * 0.7);
  });
  it('is deterministic per seed and jitter stays within 20%', () => {
    expect(backoffMs(3, 42)).toBe(backoffMs(3, 42));
    for (let seed = 0; seed < 50; seed++) {
      const v = backoffMs(2, seed);
      expect(v).toBeGreaterThanOrEqual(10_000 * 0.8);
      expect(v).toBeLessThanOrEqual(10_000 * 1.2);
    }
    expect(new Set(Array.from({ length: 20 }, (_, i) => backoffMs(2, i))).size).toBeGreaterThan(5);
  });
});

describe('isStale', () => {
  it('never synced is stale; fresh is not; old is', () => {
    expect(isStale({}, T)).toBe(true);
    expect(isStale({ lastOkAt: T - 1000 }, T, 60_000)).toBe(false);
    expect(isStale({ lastOkAt: T - 120_000 }, T, 60_000)).toBe(true);
  });
});

describe('combineStatus', () => {
  const st = (state: any): Pick<MachineStatus, 'state'> => ({ state });
  it('offline flag wins', () => {
    expect(combineStatus(false, { moodle: st('ok') }).state).toBe('offline');
  });
  it('priority order', () => {
    expect(combineStatus(true, { moodle: st('error'), echo: st('signed-out') }).state).toBe('signed-out');
    expect(combineStatus(true, { moodle: st('error'), echo: st('syncing') }).state).toBe('error');
    expect(combineStatus(true, { moodle: st('ok'), echo: st('syncing') }).state).toBe('syncing');
    expect(combineStatus(true, { moodle: st('ok'), echo: st('ok') }).state).toBe('ok');
    expect(combineStatus(true, { moodle: st('ok'), echo: st('offline') }).state).toBe('offline');
  });
  it('empty or all idle is idle; affected lists sources', () => {
    expect(combineStatus(true, {}).state).toBe('idle');
    expect(combineStatus(true, { moodle: st('idle') }).state).toBe('idle');
    expect(combineStatus(true, { moodle: st('signed-out') }).affected).toEqual(['moodle']);
  });
});

describe('describeSource', () => {
  it('defaults when missing', () => {
    expect(describeSource('echo', undefined).message).toContain('Echo360');
  });
});

describe('mergeSourceStatus', () => {
  const echo = { state: 'ok', at: '2026-12-20T10:00:00.000Z', message: 'Echo360 is up to date' } as const;
  const moodle = { state: 'syncing', progress: { done: 1, total: 4 } } as const;

  it('writing moodle keeps an existing echo entry, and vice versa', () => {
    const a = mergeSourceStatus({ echo }, 'moodle', moodle);
    expect(a).toEqual({ echo, moodle });
    const b = mergeSourceStatus(a, 'echo', { state: 'signed-out' });
    expect(b).toEqual({ echo: { state: 'signed-out' }, moodle });
  });
  it('does not touch the input and tolerates junk', () => {
    const cur = { library: { state: 'ok' } } as const;
    mergeSourceStatus(cur, 'moodle', moodle);
    expect(cur).toEqual({ library: { state: 'ok' } });
    expect(mergeSourceStatus(undefined, 'echo', echo)).toEqual({ echo });
    expect(mergeSourceStatus('x', 'echo', echo)).toEqual({ echo });
  });
});
