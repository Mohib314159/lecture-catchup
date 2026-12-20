// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { installBridge, isValidState, MOODLE_SYNC_URL } from '../src/bridge/handler';

const st = (updatedAt?: string): any => ({
  version: 1, modules: [], lectures: [], sheets: [], sessions: [], availability: {}, settings: {}, updatedAt,
});

function setup(opts: { meta?: boolean; store?: Record<string, any> } = {}) {
  document.head.innerHTML = opts.meta === false ? '' : '<meta name="catch-up-app" content="1">';
  const data: Record<string, any> = { ...(opts.store ?? {}) };
  let changed: ((c: any, a: string) => void) | null = null;
  const posted: any[] = [];
  const win = {
    location: { origin: 'https://catch-up.onrender.com' },
    addEventListener: vi.fn(),
    postMessage: vi.fn((m: any, o: string) => posted.push({ m, o })),
  } as any;
  let handler: (e: any) => void = () => {};
  win.addEventListener.mockImplementation((_t: string, h: any) => (handler = h));
  const open = vi.fn();
  const set = vi.fn(async (o: any) => void Object.assign(data, o));
  const b = installBridge({
    win,
    doc: document,
    storage: { get: async (ks) => Object.fromEntries(ks.filter((k) => k in data).map((k) => [k, data[k]])), set },
    onChanged: { addListener: (cb) => (changed = cb) },
    open,
  });
  const send = (d: any, over: any = {}) => handler({ source: win, origin: win.location.origin, data: d, ...over });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { b, win, data, posted, open, set, send, flush, fire: (c: any, a = 'local') => changed!(c, a) };
}

describe('bridge content script', () => {
  it('does nothing without the meta tag', async () => {
    const t = setup({ meta: false });
    expect(await t.b.ready).toBe(false);
    expect(t.win.addEventListener).not.toHaveBeenCalled();
  });

  it('replies to hello with ext data and state', async () => {
    const t = setup({ store: { 'lc:state': st('2026-01-01T00:00:00Z'), 'lc:watch': { a: 1 } } });
    await t.b.ready;
    t.send({ source: 'lc-page', type: 'hello' });
    await t.flush();
    expect(t.posted).toHaveLength(1);
    expect(t.posted[0].o).toBe('https://catch-up.onrender.com');
    expect(t.posted[0].m).toMatchObject({ source: 'lc-ext', type: 'data', ext: { echoSections: {}, watch: { a: 1 } }, state: { updatedAt: '2026-01-01T00:00:00Z' } });
  });

  it('ignores foreign frames/origins, bad tags, unknown types', async () => {
    const t = setup();
    await t.b.ready;
    t.send({ source: 'lc-page', type: 'hello' }, { source: {} });
    t.send({ source: 'lc-page', type: 'hello' }, { origin: 'https://evil.example' });
    t.send({ source: 'x', type: 'hello' });
    t.send('hello');
    t.send(null);
    t.send({ source: 'lc-page', type: 'open-moodle-sync' }, { source: {} });
    await t.flush();
    expect(t.posted).toHaveLength(0);
    expect(t.open).not.toHaveBeenCalled();
  });

  it('writes incoming state only if newer', async () => {
    const t = setup({ store: { 'lc:state': st('2026-01-02T00:00:00Z') } });
    await t.b.ready;
    t.send({ source: 'lc-page', type: 'state', state: st('2026-01-01T00:00:00Z') });
    t.send({ source: 'lc-page', type: 'state', state: st('2026-01-02T00:00:00Z') });
    await t.flush();
    expect(t.set).not.toHaveBeenCalled();
    t.send({ source: 'lc-page', type: 'state', state: st('2026-01-03T00:00:00Z') });
    await t.flush();
    expect(t.data['lc:state'].updatedAt).toBe('2026-01-03T00:00:00Z');
  });

  it('writes state when none is stored, rejects malformed', async () => {
    const t = setup();
    await t.b.ready;
    t.send({ source: 'lc-page', type: 'state', state: { version: 1 } });
    t.send({ source: 'lc-page', type: 'state', state: st(undefined) });
    await t.flush();
    expect(t.set).not.toHaveBeenCalled();
    t.send({ source: 'lc-page', type: 'state', state: st('2026-01-01T00:00:00Z') });
    await t.flush();
    expect(t.set).toHaveBeenCalledTimes(1);
  });

  it('accepts schema v2 and refuses future-dated state', async () => {
    const t = setup();
    await t.b.ready;
    t.send({ source: 'lc-page', type: 'state', state: { ...st(new Date(Date.now() + 86_400_000).toISOString()), version: 2 } });
    t.send({ source: 'lc-page', type: 'state', state: { ...st('2026-01-01T00:00:00Z'), version: 4 } });
    await t.flush();
    expect(t.set).not.toHaveBeenCalled();
    t.send({ source: 'lc-page', type: 'state', state: { ...st('2026-01-01T00:00:00Z'), version: 2 } });
    await t.flush();
    expect(t.set).toHaveBeenCalledTimes(1);
  });

  it('opens Moodle sync', async () => {
    const t = setup();
    await t.b.ready;
    t.send({ source: 'lc-page', type: 'open-moodle-sync' });
    expect(t.open).toHaveBeenCalledWith(MOODLE_SYNC_URL);
  });

  it('re-sends on watched storage changes only', async () => {
    const t = setup();
    await t.b.ready;
    t.fire({ 'lc:moodle': {} });
    await t.flush();
    expect(t.posted).toHaveLength(1);
    t.fire({ 'lc:diagnostics': {} });
    t.fire({ 'lc:moodle': {} }, 'sync');
    await t.flush();
    expect(t.posted).toHaveLength(1);
  });

  it('isValidState', () => {
    expect(isValidState(st('2026-01-01T00:00:00Z'))).toBe(true);
    expect(isValidState(null)).toBe(false);
    expect(isValidState({ ...st('2026-01-01T00:00:00Z'), modules: 1 })).toBe(false);
  });
});
