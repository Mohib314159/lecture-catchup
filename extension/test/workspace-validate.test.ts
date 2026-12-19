import { describe, expect, it } from 'vitest';
import {
  allowedForPurpose,
  classifySender,
  classifySiteUrl,
  echoSectionIdFromUrl,
  isAppHash,
  isId,
  isLectureUrl,
  isLoginUrl,
  isMoodleLtiUrl,
  isResumeSec,
  refreshableUrl,
  samePage,
} from '../src/background/validate';
import { routeAccepts } from '../src/background/router';

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${EXT}/`;
const SID = '11111111-2222-3333-4444-555555555555';

describe('managed URL allow-list', () => {
  it('allows only https on the expected hosts per purpose', () => {
    expect(allowedForPurpose('https://moodle.warwick.ac.uk/my/', 'moodle')).toBe(true);
    expect(allowedForPurpose('http://moodle.warwick.ac.uk/my/', 'moodle')).toBe(false);
    expect(allowedForPurpose('https://moodle.warwick.ac.uk.evil.com/', 'moodle')).toBe(false);
    expect(allowedForPurpose('https://echo360.org.uk/home', 'echo')).toBe(true);
    expect(allowedForPurpose('https://eu.echo360.org.uk/home', 'echo')).toBe(true);
    expect(allowedForPurpose('https://notecho360.org.uk/', 'echo')).toBe(false);
    expect(allowedForPurpose('https://chatgpt.com/', 'chatgpt')).toBe(true);
    expect(allowedForPurpose('https://chat.openai.com/', 'chatgpt')).toBe(true);
    expect(allowedForPurpose('https://chatgpt.com.attacker.io/', 'chatgpt')).toBe(false);
    expect(allowedForPurpose('https://moodle.warwick.ac.uk/mod/resource/view.php?id=3', 'original')).toBe(true);
    expect(allowedForPurpose('https://chatgpt.com/', 'original')).toBe(false);
    expect(allowedForPurpose('https://example.com/', 'original')).toBe(false);
  });

  it('refuses credentials, ports, other schemes and junk', () => {
    for (const bad of ['javascript:alert(1)', 'file:///c:/x', 'https://user:pw@moodle.warwick.ac.uk/', 'https://moodle.warwick.ac.uk:8443/', 'chrome://settings', '', 42, null]) {
      expect(allowedForPurpose(bad, 'moodle')).toBe(false);
    }
  });

  it('never lets the echo purpose open a lesson page', () => {
    expect(allowedForPurpose(`https://echo360.org.uk/lesson/G_x/classroom`, 'echo')).toBe(false);
  });

  it('lecture URLs must be https Echo360 and not a login page', () => {
    expect(isLectureUrl('https://echo360.org.uk/lesson/G_abc/classroom')).toBe(true);
    expect(isLectureUrl('https://echo360.org.uk/login')).toBe(false);
    expect(isLectureUrl('https://youtube.com/watch?v=1')).toBe(false);
  });
});

describe('Echo refresh URLs', () => {
  it('extracts section ids and canonicalises section pages', () => {
    expect(echoSectionIdFromUrl(`https://echo360.org.uk/section/${SID.toUpperCase()}/home?x=1`)).toBe(SID);
    expect(echoSectionIdFromUrl('https://echo360.org.uk/section/not-a-uuid/home')).toBeUndefined();
    expect(refreshableUrl(`https://echo360.org.uk/section/${SID}/public`)).toBe(`https://echo360.org.uk/section/${SID}/home`);
  });
  it('accepts Moodle LTI links and rejects lesson pages and other sites', () => {
    expect(isMoodleLtiUrl('https://moodle.warwick.ac.uk/mod/lti/view.php?id=123')).toBe(true);
    expect(refreshableUrl('https://moodle.warwick.ac.uk/mod/lti/view.php?id=123&foo=bar')).toBe('https://moodle.warwick.ac.uk/mod/lti/view.php?id=123');
    expect(refreshableUrl('https://moodle.warwick.ac.uk/mod/lti/view.php?id=abc')).toBeUndefined();
    expect(refreshableUrl('https://echo360.org.uk/lesson/G_abc/classroom')).toBeUndefined();
    expect(refreshableUrl('https://example.com/section/' + SID)).toBeUndefined();
  });
});

describe('sign-in detection', () => {
  it('spots SSO hosts and login paths', () => {
    expect(isLoginUrl('https://websignon.warwick.ac.uk/origin/slogin?x')).toBe(true);
    expect(isLoginUrl('https://login.microsoftonline.com/common/oauth2')).toBe(true);
    expect(isLoginUrl('https://moodle.warwick.ac.uk/login/index.php')).toBe(true);
    expect(isLoginUrl('https://echo360.org.uk/directLogin')).toBe(true);
    expect(isLoginUrl('https://moodle.warwick.ac.uk/my/')).toBe(false);
    expect(isLoginUrl(`https://echo360.org.uk/section/${SID}/home`)).toBe(false);
  });
  it('classifies where a site tab ended up', () => {
    expect(classifySiteUrl('https://moodle.warwick.ac.uk/my/', 'moodle')).toBe('signed-in');
    expect(classifySiteUrl('https://websignon.warwick.ac.uk/origin/slogin', 'moodle')).toBe('signed-out');
    expect(classifySiteUrl('about:blank', 'echo')).toBe('unknown');
    expect(classifySiteUrl('https://echo360.org.uk/courses', 'echo')).toBe('signed-in');
  });
});

describe('sender classification', () => {
  it('recognises our own pages', () => {
    expect(classifySender({ id: EXT, url: `${ORIGIN}app/index.html#/today`, origin: `chrome-extension://${EXT}`, tab: { id: 1 } }, EXT, ORIGIN)).toBe('extension-page');
    expect(classifySender({ id: EXT, url: `${ORIGIN}popup/popup.html` }, EXT, ORIGIN)).toBe('extension-page');
  });
  it('recognises our content scripts on Echo360 only', () => {
    expect(classifySender({ id: EXT, url: 'https://echo360.org.uk/lesson/x/classroom', tab: { id: 3 } }, EXT, ORIGIN)).toBe('echo-content');
    expect(classifySender({ id: EXT, url: 'https://moodle.warwick.ac.uk/my/', tab: { id: 3 } }, EXT, ORIGIN)).toBe('other-content');
    expect(classifySender({ id: EXT, url: 'http://echo360.org.uk/lesson/x', tab: { id: 3 } }, EXT, ORIGIN)).toBe('other-content');
  });
  it('rejects other extensions and spoofed origins', () => {
    expect(classifySender({ id: 'zzzz', url: `${ORIGIN}app/index.html` }, EXT, ORIGIN)).toBe('foreign');
    expect(classifySender(undefined, EXT, ORIGIN)).toBe('foreign');
    expect(classifySender({ id: EXT, url: `${ORIGIN}app/index.html`, origin: 'https://evil.com' }, EXT, ORIGIN)).toBe('other-content');
  });
});

describe('payload helpers', () => {
  it('validates ids, hashes and resume positions', () => {
    expect(isId('m1-l-abc123')).toBe(true);
    expect(isId('x'.repeat(201))).toBe(false);
    expect(isId('<script>')).toBe(false);
    expect(isAppHash('#/sheet/sh-1')).toBe(true);
    expect(isAppHash('#/search?q=normal%20subgroup')).toBe(true);
    expect(isAppHash('javascript:alert(1)')).toBe(false);
    expect(isAppHash('#/x"><img')).toBe(false);
    expect(isResumeSec(125.5)).toBe(true);
    expect(isResumeSec(-1)).toBe(false);
    expect(isResumeSec(Number.NaN)).toBe(false);
  });
  it('compares pages ignoring query and hash', () => {
    expect(samePage('https://echo360.org.uk/lesson/A/classroom?t=1', 'https://echo360.org.uk/lesson/A/classroom#x')).toBe(true);
    expect(samePage('https://echo360.org.uk/lesson/A/classroom', 'https://echo360.org.uk/lesson/B/classroom')).toBe(false);
  });
});

describe('route sender rules', () => {
  it('app messages only from our own pages', () => {
    for (const t of ['lc/open-app', 'lc/app-hello', 'lc/open-lecture', 'lc/open-managed', 'lc/prepare-sites', 'lc/echo-refresh', 'lc/window-state']) {
      expect(routeAccepts(t, 'extension-page'), t).toBe(true);
      expect(routeAccepts(t, 'echo-content'), t).toBe(false);
      expect(routeAccepts(t, 'other-content'), t).toBe(false);
      expect(routeAccepts(t, 'foreign'), t).toBe(false);
    }
  });
  it('navigation only from Echo360 content scripts', () => {
    expect(routeAccepts('lc/nav', 'echo-content')).toBe(true);
    expect(routeAccepts('lc/nav', 'extension-page')).toBe(false);
    expect(routeAccepts('lc/nav', 'other-content')).toBe(false);
    expect(routeAccepts('lc/lesson-context', 'echo-content')).toBe(true);
    expect(routeAccepts('lc/open-dashboard', 'echo-content')).toBe(true);
    expect(routeAccepts('lc/open-dashboard', 'other-content')).toBe(false);
  });
});
