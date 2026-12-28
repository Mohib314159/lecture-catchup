import { describe, expect, it } from 'vitest';
import { buildLauncher, isExtensionId, launchUrl, launcherFileName, shortcutTarget } from './launcher';
import { stateText } from './SyncStatusPill';
import { browser } from '../../lib/browser';
import { echoLinksOf, newEchoLinks } from '../../state/workspace';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const EDGE = browser(`${UA} Edg/158.0.0.0`);
const CHROME = browser(UA);

describe('Windows launcher', () => {
  it('embeds the real extension id with Windows line endings', () => {
    const cmd = buildLauncher('cmd', ID, EDGE);
    expect(cmd).toContain(`start "" msedge "chrome-extension://${ID}/app/index.html?launch=startup"`);
    expect(cmd).not.toContain('__EXTENSION_ID__');
    expect(cmd.split('\r\n').length).toBeGreaterThan(3);
    expect(cmd.replace(/\r\n/g, '')).not.toContain('\n');
    const vbs = buildLauncher('vbs', ID, EDGE);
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
    expect(shortcutTarget(ID, EDGE)).toMatch(/^"C:\\Program Files \(x86\)\\Microsoft\\Edge\\Application\\msedge\.exe" "chrome-extension:/);
  });

  it('starts the browser it was downloaded in', () => {
    expect(EDGE.name).toBe('Edge');
    expect(CHROME.name).toBe('Chrome');
    for (const kind of ['cmd', 'vbs'] as const) {
      expect(buildLauncher(kind, ID, EDGE)).toMatch(/msedge "+chrome-extension:/);
      const chrome = buildLauncher(kind, ID, CHROME);
      expect(chrome).toMatch(/[ "]chrome "+chrome-extension:/);
      expect(chrome).toContain('Google Chrome');
      expect(chrome).not.toMatch(/edge/i);
    }
    expect(shortcutTarget(ID, CHROME)).toMatch(/^"C:\\Program Files\\Google\\Chrome\\Application\\chrome\.exe" "chrome-extension:/);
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
