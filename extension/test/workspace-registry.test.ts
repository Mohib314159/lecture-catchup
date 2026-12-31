import { describe, expect, it } from 'vitest';
import { emptyRegistry, forgetTab, forgetWindow, ownedTabIds, parseRegistry, reconcile, sameRegistry, withNewTabIds, type Snapshot } from '../src/background/registry';
import type { WorkspaceRegistry } from '../../core/src/messages';

const APP = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/app/index.html';

function full(): WorkspaceRegistry {
  return {
    v: 1,
    app: { windowId: 1, tabId: 10 },
    study: { windowId: 2, tabId: 20, lectureId: 'l1' },
    helper: { windowId: 3, placeholderTabId: 33 },
    tabs: { moodle: { windowId: 3, tabId: 30 }, echo: { windowId: 3, tabId: 31 }, chatgpt: { windowId: 4, tabId: 40 } },
    refresh: [{ windowId: 3, tabId: 32 }],
  };
}
function snap(): Snapshot {
  return {
    windows: [
      { id: 1, type: 'popup' },
      { id: 2, type: 'popup' },
      { id: 3, type: 'normal' },
      { id: 4, type: 'popup' },
      { id: 9, type: 'normal' },
    ],
    tabs: [
      { id: 10, windowId: 1, url: APP + '#/today' },
      { id: 20, windowId: 2, url: 'https://echo360.org.uk/lesson/x/classroom' },
      { id: 30, windowId: 3, url: 'https://moodle.warwick.ac.uk/my/' },
      { id: 31, windowId: 3, url: 'https://echo360.org.uk/' },
      { id: 32, windowId: 3, url: 'https://echo360.org.uk/section/s/home' },
      { id: 33, windowId: 3, url: 'about:blank' },
      { id: 40, windowId: 4, url: 'https://chatgpt.com/' },
      { id: 90, windowId: 9, url: 'https://moodle.warwick.ac.uk/course/view.php?id=1' }, // the user's own tab
    ],
  };
}

describe('registry reconcile', () => {
  it('keeps everything that is still alive', () => {
    expect(sameRegistry(reconcile(full(), snap(), APP), full())).toBe(true);
  });

  it('drops refs whose tab or window is gone', () => {
    const s = snap();
    s.tabs = s.tabs.filter((t) => t.id !== 20 && t.id !== 40);
    s.windows = s.windows.filter((w) => w.id !== 4);
    const r = reconcile(full(), s, APP);
    expect(r.study).toBeUndefined();
    expect(r.tabs.chatgpt).toBeUndefined();
    expect(r.tabs.moodle).toEqual({ windowId: 3, tabId: 30 });
  });

  it('forgets a tab the user dragged into their own window (it is theirs now)', () => {
    const s = snap();
    s.tabs = s.tabs.map((t) => (t.id === 30 ? { ...t, windowId: 9 } : t));
    const r = reconcile(full(), s, APP);
    expect(r.tabs.moodle).toBeUndefined();
    expect(ownedTabIds(r).has(30)).toBe(false);
    expect(ownedTabIds(r).has(90)).toBe(false);
  });

  it('drops the app ref if its tab left the app page or the window is not a popup/app window', () => {
    const s = snap();
    s.tabs = s.tabs.map((t) => (t.id === 10 ? { ...t, url: 'https://example.com/' } : t));
    expect(reconcile(full(), s, APP).app).toBeUndefined();
    const s2 = snap();
    s2.windows = s2.windows.map((w) => (w.id === 1 ? { ...w, type: 'normal' } : w));
    expect(reconcile(full(), s2, APP).app).toBeUndefined();
  });

  it('re-discovers an app window after a worker restart, but never an app page in a normal tab', () => {
    const r = reconcile(emptyRegistry(), snap(), APP);
    expect(r.app).toEqual({ windowId: 1, tabId: 10 });
    const s = snap();
    s.windows = s.windows.map((w) => (w.id === 1 ? { ...w, type: 'normal' } : w));
    expect(reconcile(emptyRegistry(), s, APP).app).toBeUndefined();
  });

  it('adopts an Edge --app window (type app)', () => {
    const s: Snapshot = { windows: [{ id: 5, type: 'app' }], tabs: [{ id: 50, windowId: 5, url: APP + '?launch=startup' }] };
    expect(reconcile(emptyRegistry(), s, APP).app).toEqual({ windowId: 5, tabId: 50 });
  });

  it('gives up the helper window once the user has a tab in it (never adds/removes tabs in their window)', () => {
    const s = snap();
    s.tabs.push({ id: 99, windowId: 3, url: 'https://example.com/' });
    const r = reconcile(full(), s, APP);
    expect(r.helper).toBeUndefined();
    expect(r.tabs.moodle).toBeUndefined();
    expect(r.tabs.echo).toBeUndefined();
    expect(r.refresh).toEqual([]);
    expect(r.tabs.chatgpt).toBeDefined();
    expect(r.app).toBeDefined();
  });

  it('forgets helper tabs that are no longer in the helper window', () => {
    const reg = full();
    delete reg.helper;
    const r = reconcile(reg, snap(), APP);
    expect(r.tabs.moodle).toBeUndefined();
    expect(r.tabs.echo).toBeUndefined();
    expect(r.tabs.chatgpt).toBeDefined();
  });
});

describe('tabs the browser put to rest (they come back with another number)', () => {
  it('are still ours, so nothing is opened twice or left behind', () => {
    const s = snap();
    const was = new Map([[20, 21], [30, 301], [301, 302], [90, 91]]); // the lecture, Moodle twice, and one of the user's own
    s.tabs = s.tabs.map((t) => ({ ...t, id: t.id === 30 ? 302 : (was.get(t.id) ?? t.id) }));
    const r = reconcile(withNewTabIds(full(), was), s, APP);
    expect(r.study).toEqual({ windowId: 2, tabId: 21, lectureId: 'l1' });
    expect(r.helper?.windowId).toBe(3);
    expect(r.tabs.moodle).toEqual({ windowId: 3, tabId: 302 });
    expect(ownedTabIds(r).has(91)).toBe(false);
  });
});

describe('registry helpers', () => {
  it('forgetTab / forgetWindow remove only matching refs', () => {
    expect(forgetTab(full(), 20).study).toBeUndefined();
    expect(forgetTab(full(), 32).refresh).toEqual([]);
    expect(forgetTab(full(), 33).helper).toEqual({ windowId: 3 });
    const w = forgetWindow(full(), 3);
    expect(w.helper).toBeUndefined();
    expect(w.tabs.moodle).toBeUndefined();
    expect(w.tabs.chatgpt).toBeDefined();
    expect(w.app).toBeDefined();
  });

  it('parseRegistry drops damaged parts of untrusted storage', () => {
    const r = parseRegistry({ app: { windowId: '1', tabId: 2 }, study: { windowId: 2, tabId: 3, lectureId: 7 }, tabs: { moodle: { windowId: 1, tabId: 1 }, evil: { windowId: 1, tabId: 1 } }, refresh: [{ windowId: 1 }, { windowId: 1, tabId: 2 }] });
    expect(r.app).toBeUndefined();
    expect(r.study).toEqual({ windowId: 2, tabId: 3 });
    expect(Object.keys(r.tabs)).toEqual(['moodle']);
    expect(r.refresh).toEqual([{ windowId: 1, tabId: 2 }]);
    expect(parseRegistry('junk')).toEqual(emptyRegistry());
  });

  it('ownedTabIds lists every managed tab', () => {
    expect([...ownedTabIds(full())].sort((a, b) => a - b)).toEqual([10, 20, 30, 31, 32, 33, 40]);
  });
});
