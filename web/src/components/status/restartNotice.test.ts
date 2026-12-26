import { describe, expect, it } from 'vitest';
import type { Running } from '../../state/restart';
import { updateLine } from '../../views/settings/sections/VersionLine';
import { restartNotice } from './RestartNotice';

const now = Date.parse('2026-12-26T20:00:00Z');
const at = (over: Partial<Running>): Running => ({ version: '0.13.3', updater: null, stuck: false, store: false, ...over });

describe('what the page says about versions', () => {
  it('says nothing when there is nothing to do', () => {
    expect(restartNotice(at({}))).toBeNull();
    expect(restartNotice(at({ updater: { checkedAt: now } }))).toBeNull();
  });

  it('offers a restart for a stuck or a replaced version, before any news of updates', () => {
    const updater = { ready: '0.15.0' };
    expect(restartNotice(at({ stuck: true, onDisk: '0.14.0', updater }))).toMatchObject({ restart: true, text: expect.stringContaining('stopped answering') });
    expect(restartNotice(at({ onDisk: '0.14.0', updater }))).toMatchObject({ restart: true, text: expect.stringContaining('0.14.0') });
  });

  it('never hides a failed update, and a new failure comes back after Hide', () => {
    const one = restartNotice(at({ updater: { failed: { version: '0.14.0', message: 'x' } } }))!;
    const two = restartNotice(at({ updater: { failed: { version: '0.14.1', message: 'x' } } }))!;
    expect(one.text).toContain('you still have 0.13.3');
    expect(one.hide).not.toBe(two.hide);
  });

  it('only calls it the newest version when GitHub answered lately', () => {
    expect(updateLine(at({ updater: { checkedAt: now - 10 * 60_000 } }), now)).toBe('This is the newest version. Checked 10 minutes ago.');
    expect(updateLine(at({ updater: { checkedAt: now - 5 * 86_400_000 } }), now)).toContain('have not reached GitHub since 5 days ago');
    expect(updateLine(at({ updater: {} }), now)).toContain('not been reached yet');
    expect(updateLine(at({}), now)).toContain('Set up updates');
    expect(updateLine(at({ store: true }), now)).toContain('by itself');
    expect(updateLine(at({ updater: { ready: '0.14.0', asks: ['downloads'] } }), now)).toContain('downloads');
    expect(updateLine(at({ updater: { failed: { version: '0.14.0', message: 'The download does not match.' } } }), now)).toContain('The download does not match.');
  });
});
