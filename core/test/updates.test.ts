import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { within } from '../src/limit';
import { isVersion, readUpdaterStatus, reopenAt } from '../src/updates';

describe('within', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('gives the value when it comes in time, and passes on a failure', async () => {
    await expect(within(Promise.resolve(7), 50, 'late')).resolves.toBe(7);
    await expect(within(Promise.reject(new Error('no')), 50, 'late')).rejects.toThrow('no');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends a wait that never ends by itself', async () => {
    const p = within(new Promise(() => undefined), 50, 'late');
    await vi.advanceTimersByTimeAsync(51);
    await expect(p).resolves.toBe('late');
  });
});

describe('reopenAt', () => {
  const now = 1_000_000;
  it('brings the app back to its page after a restart', () => {
    expect(reopenAt({ at: now - 2000, hash: '#/sheet/abc' }, now)).toBe('#/sheet/abc');
    expect(reopenAt({ at: now - 2000, hash: 'https://evil.example' }, now)).toBe('#/today');
  });
  it('does nothing without a restart just now', () => {
    for (const v of [undefined, null, {}, { version: '0.13.3' }, { at: now - 61_000, hash: '#/today' }, { at: 'x' }]) expect(reopenAt(v, now)).toBeNull();
  });
});

describe('readUpdaterStatus', () => {
  it('reads what the updater writes', () => {
    expect(readUpdaterStatus({ checkedAt: '2026-12-26T20:00:00Z', ready: '0.14.0', asks: null, failed: null })).toEqual({ checkedAt: Date.parse('2026-12-26T20:00:00Z'), ready: '0.14.0' });
    expect(readUpdaterStatus({ checkedAt: null, ready: '0.14.0', asks: ['downloads'], failed: null })).toEqual({ ready: '0.14.0', asks: ['downloads'] });
    // PowerShell can write a list of one as plain text.
    expect(readUpdaterStatus({ ready: '0.14.0', asks: 'downloads' })?.asks).toEqual(['downloads']);
    expect(readUpdaterStatus({ failed: { version: '0.14.0', message: 'The download\n does not match.' } })?.failed).toEqual({ version: '0.14.0', message: 'The download does not match.' });
  });
  it('takes nothing on trust', () => {
    for (const v of [undefined, null, 'x', 3, []]) expect(readUpdaterStatus(v)).toBeNull();
    expect(readUpdaterStatus({ ready: '<b>1</b>', asks: [1, {}], failed: { version: 5 }, checkedAt: 'soon' })).toEqual({});
    expect(readUpdaterStatus({ failed: { version: '1.0.0', message: 'x'.repeat(5000) } })?.failed?.message.length).toBe(300);
  });
  it('knows a version when it sees one', () => {
    expect(['0.13.3', '1.0', '10.2.3.4'].every(isVersion)).toBe(true);
    expect(['', '1', 'v1.0.0', '1.0.0-beta', 1].some(isVersion)).toBe(false);
  });
});
