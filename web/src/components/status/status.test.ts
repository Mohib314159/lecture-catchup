import { describe, expect, it } from 'vitest';
import { buildLauncher, isExtensionId, launchUrl, launcherFileName, shortcutTarget } from './launcher';
import { stateText } from './SyncStatusPill';
import { echoLinksOf, newEchoLinks } from '../../state/workspace';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

describe('Windows launcher', () => {
  it('embeds the real extension id with Windows line endings', () => {
    const cmd = buildLauncher('cmd', ID);
    expect(cmd).toContain(`start "" msedge "chrome-extension://${ID}/app/index.html?launch=startup"`);
    expect(cmd).not.toContain('__EXTENSION_ID__');
    expect(cmd.split('\r\n').length).toBeGreaterThan(3);
    expect(cmd.replace(/\r\n/g, '')).not.toContain('\n');
    const vbs = buildLauncher('vbs', ID);
    expect(vbs).toContain(`chrome-extension://${ID}/app/index.html?launch=startup`);
    expect(vbs).toContain('WScript.Shell');
    expect(launcherFileName('cmd')).toBe('Catch-up.cmd');
  });

  it('refuses anything that is not an extension id (nothing odd ever reaches a script)', () => {
    expect(isExtensionId(ID)).toBe(true);
    for (const bad of ['', 'ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP', `${ID}" & del *`, 'abc', undefined]) {
      expect(isExtensionId(bad)).toBe(false);
    }
    expect(() => buildLauncher('cmd', 'x" & calc')).toThrow();
    expect(launchUrl(ID)).toBe(`chrome-extension://${ID}/app/index.html?launch=startup`);
    expect(shortcutTarget(ID)).toMatch(/^"C:\\Program Files \(x86\)\\Microsoft\\Edge\\Application\\msedge\.exe" "chrome-extension:/);
  });
});

describe('new Echo360 links from a Moodle sync', () => {
  it('finds links that were not there before', () => {
    const a = { courses: [{ echoLinks: ['u1', 'u2'] }] };
    const b = { courses: [{ echoLinks: ['u1', 'u2'] }, { echoLinks: ['u3'] }] };
    expect(newEchoLinks(a, b)).toEqual(['u3']);
    expect(newEchoLinks(undefined, a)).toEqual(['u1', 'u2']);
    expect(newEchoLinks(b, a)).toEqual([]);
    expect([...echoLinksOf({ courses: 'junk' })]).toEqual([]);
  });
});

describe('status text', () => {
  it('is short and plain', () => {
    expect(stateText({ state: 'syncing', progress: { done: 2, total: 7 } })).toBe('Syncing 2/7');
    expect(stateText({ state: 'signed-out' })).toBe('Sign-in needed');
    expect(stateText({ state: 'ok' })).toBe('Up to date');
  });
});
