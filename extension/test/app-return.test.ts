import { describe, expect, it } from 'vitest';
import { hashOf, planAppReturn } from '../src/background/app-return';

const BASE = 'chrome-extension://abc/app/index.html';

describe('planAppReturn', () => {
  it('creates a window only when there is none', () => {
    expect(planAppReturn({ appAlive: false, appBase: BASE })).toMatchObject({ create: true, url: BASE, routeInPlace: false });
    expect(planAppReturn({ appAlive: false, hash: '#/sheet/s1', appBase: BASE })).toMatchObject({ create: true, url: `${BASE}#/sheet/s1` });
  });

  it('plain return focuses the existing window: no create, no route change, no restore', () => {
    const p = planAppReturn({ appAlive: true, windowState: 'maximized', tabUrl: `${BASE}#/plan`, appBase: BASE });
    expect(p).toMatchObject({ create: false, restore: false, routeInPlace: false });
    expect(p.fallbackUrl).toBeUndefined();
  });

  it('only a minimised window is restored (a size the user chose is kept)', () => {
    expect(planAppReturn({ appAlive: true, windowState: 'minimized', appBase: BASE }).restore).toBe(true);
    for (const st of ['normal', 'maximized', 'fullscreen', undefined]) {
      expect(planAppReturn({ appAlive: true, windowState: st, appBase: BASE }).restore).toBe(false);
    }
  });

  it('a different route is applied in place; a fragment-only URL is the fallback', () => {
    const p = planAppReturn({ appAlive: true, windowState: 'normal', hash: '#/sheet/s1', tabUrl: `${BASE}#/today`, appBase: BASE });
    expect(p).toMatchObject({ create: false, routeInPlace: true, fallbackUrl: `${BASE}#/sheet/s1` });
    expect(hashOf(p.fallbackUrl)).toBe('#/sheet/s1');
    expect(p.fallbackUrl!.split('#')[0]).toBe(BASE); // never changes anything but the fragment
  });

  it('already on that route: nothing to do', () => {
    expect(planAppReturn({ appAlive: true, hash: '#/sheet/s1', tabUrl: `${BASE}#/sheet/s1`, appBase: BASE }).routeInPlace).toBe(false);
  });
});
