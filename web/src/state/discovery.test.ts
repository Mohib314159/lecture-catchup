import { beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateState, sampleState, type AppState, type LibraryResource } from '@core';
import { effectiveResources } from '@core/library';
import { _resetDiscovery, compareSeen, discoveryText, linkSolutions, readDiscovery, runDiscovery, type DiscoveryDeps } from './discovery';

function base(sheet: Record<string, unknown> = {}): AppState {
  const s = migrateState(sampleState('2026-12-22'));
  const moduleId = s.modules[0].id;
  return { ...s, isSample: false, lectures: [], sheets: [{ id: 's3', moduleId, title: 'Sheet 3', estMin: 60, progress: 0, done: false, source: 'manual', ...sheet }] as AppState['sheets'] };
}
const res = (id: string, over: Partial<LibraryResource> = {}): LibraryResource => ({
  id, courseId: 100, moduleId: base().modules[0].id, title: id, kind: 'sheet', modType: 'resource', url: 'u', firstSeenAt: '2026-12-01T09:00:00Z', lastSeenAt: '2026-12-22T09:00:00Z', ...over,
});
const items = (...rs: LibraryResource[]) => effectiveResources({ resources: Object.fromEntries(rs.map((r) => [r.id, r])) }, {}, base().modules);
const cached = (hash: string, stale?: boolean) => ({ hash, size: 1, mimeType: 'application/pdf', cachedAt: '2026-12-01T09:00:00Z', ...(stale ? { stale } : {}) });

describe('compareSeen', () => {
  it('seeds on the first run, then finds only unseen ids, once', () => {
    const first = compareSeen(undefined, items(res('a'), res('b')));
    expect(first.added).toEqual([]);
    const second = compareSeen(first.seen, items(res('a'), res('b'), res('c')));
    expect(second.added).toEqual(['c']);
    expect(compareSeen(second.seen, items(res('a'), res('b'), res('c')))).toMatchObject({ added: [], updated: [] });
  });

  it('counts a changed file as updated, once, never as new', () => {
    const s0 = compareSeen(undefined, items(res('a', { cached: cached('h1') })));
    const stale = compareSeen(s0.seen, items(res('a', { cached: cached('h1', true) })));
    expect(stale).toMatchObject({ added: [], updated: ['a'] });
    const redownloaded = compareSeen(stale.seen, items(res('a', { cached: cached('h2') })));
    expect(redownloaded).toMatchObject({ added: [], updated: [] });
    expect(compareSeen(redownloaded.seen, items(res('a', { cached: cached('h3') }))).updated).toEqual(['a']);
  });
});

describe('linkSolutions', () => {
  const sols = res('sol', { title: 'Sheet 3 solutions', kind: 'solutions' });

  it('links a certain match, and is idempotent', () => {
    const linked = linkSolutions(base(), items(sols));
    expect(linked.sheets[0]).toMatchObject({ solutionResourceId: 'sol', solutionLink: 'auto' });
    expect(linkSolutions(linked, items(sols))).toBe(linked);
  });

  it('leaves uncertain matches and manual choices alone', () => {
    const two = items(sols, res('sol2', { title: 'Sheet 3 answers', kind: 'solutions' }));
    const s = base();
    expect(linkSolutions(s, two)).toBe(s);
    const manual = base({ solutionResourceId: 'mine', solutionLink: 'manual' });
    expect(linkSolutions(manual, items(sols))).toBe(manual);
  });
});

describe('runDiscovery', () => {
  let day = new Date(2026, 11, 22, 9, 12);
  let list = items(res('a'));
  const sync = vi.fn<DiscoveryDeps['sync']>();
  const deps = (over: Partial<DiscoveryDeps> = {}): DiscoveryDeps => ({ connected: true, online: () => true, now: () => day, sync, items: () => list, ...over });

  beforeEach(() => {
    localStorage.clear();
    _resetDiscovery();
    day = new Date(2026, 11, 22, 9, 12);
    list = items(res('a'));
    sync.mockReset().mockResolvedValue('ok');
  });

  it('runs once per local day, and again on Check now', async () => {
    await runDiscovery({}, deps());
    await runDiscovery({}, deps());
    expect(sync).toHaveBeenCalledTimes(1);
    list = items(res('a'), res('b'));
    await runDiscovery({ manual: true }, deps());
    expect(sync).toHaveBeenCalledTimes(2);
    expect(discoveryText({ checking: false, store: readDiscovery() }, day)).toBe('Checked today 09:12 · 1 new');
    day = new Date(2026, 11, 23, 0, 5);
    await runDiscovery({}, deps());
    expect(sync).toHaveBeenCalledTimes(3);
    expect(readDiscovery().lastResult).toMatchObject({ status: 'ok', added: 0, updated: 0 });
  });

  it.each([
    [{ connected: false }, 'no-extension'],
    [{ online: () => false }, 'offline'],
  ])('skips without syncing: %o', async (over, reason) => {
    await runDiscovery({}, deps(over));
    expect(sync).not.toHaveBeenCalled();
    expect(readDiscovery().lastResult).toMatchObject({ status: 'skipped', reason });
    expect(readDiscovery().lastCheckedAt).toBeUndefined();
  });

  it('does not seed or use up the day when signed out', async () => {
    sync.mockResolvedValueOnce('signed-out');
    await runDiscovery({}, deps());
    expect(readDiscovery().seen).toBeUndefined();
    expect(discoveryText({ checking: false, store: readDiscovery() }, day)).toBe("Couldn't check: not signed in to Moodle");
    // Signing in reads Moodle itself, so the line must not go on saying nothing was checked.
    const later = new Date(day.getTime() + 5 * 60_000);
    expect(discoveryText({ checking: false, store: readDiscovery() }, later, later.toISOString())).toMatch(/^Checked today .* · nothing new$/);
    expect(discoveryText({ checking: false, store: {} }, later, later.toISOString())).toMatch(/^Checked today/);
    await runDiscovery({}, deps());
    expect(readDiscovery().lastResult).toMatchObject({ status: 'ok' });
  });
});
