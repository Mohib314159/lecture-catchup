/** Bringing back the list of files a backup holds. */
import { describe, expect, it } from 'vitest';
import type { LibraryResource, LibrarySnapshot } from '../src';
import { filesNotBack, mergeFileList } from '../src/library';

const cached = (hash: string, more = {}) => ({ hash, size: 1, mimeType: 'application/pdf', cachedAt: 'then', ...more });
const res = (id: string, more: Partial<LibraryResource> = {}): LibraryResource => ({ id, courseId: 1, title: id, kind: 'notes', modType: 'resource', url: 'https://m.test/x', firstSeenAt: 'then', lastSeenAt: 'then', ...more });
const lib = (...rs: LibraryResource[]): LibrarySnapshot => ({ resources: Object.fromEntries(rs.map((r) => [r.id, r])) });

describe('mergeFileList', () => {
  it('adds what is missing, claims a copy only when the bytes are here, and changes nothing else', () => {
    const here = lib(res('a', { title: 'Newer title', cached: cached('A2') }));
    const file = lib(res('a', { title: 'Old', cached: cached('A1') }), res('b', { moduleId: 'old', cached: cached('B') }), res('c', { cached: cached('C', { previous: ['C0', 'C1'] }) }), res('d', { modType: 'assign' }));
    const out = mergeFileList({ ...here, syncedAt: 'now' }, file, new Set(['C', 'C1']), (id) => (id === 'old' ? 'new' : id));
    expect(out.resources.a).toBe(here.resources.a);
    expect(out.resources.b).toMatchObject({ moduleId: 'new' });
    expect(out.resources.b.cached).toBeUndefined();
    expect(out.resources.c.cached).toMatchObject({ hash: 'C', previous: ['C1'] });
    expect(out.resources.d).toBeUndefined();
    expect(out.syncedAt).toBe('now');
  });
  it('gives a listed file its copy back once the bytes arrive, marked older if Moodle has moved on', () => {
    const here = lib(res('a', { fileUrl: 'https://m.test/pluginfile.php/1/a/9/x.pdf' }), res('b'));
    const file = lib(res('a', { cached: cached('A', { sourceUrl: 'https://m.test/pluginfile.php/1/a/8/x.pdf' }) }), res('b', { cached: cached('B') }));
    const out = mergeFileList(here, file, new Set(['A', 'B']));
    expect(out.resources.a.cached).toMatchObject({ hash: 'A', stale: true });
    expect(out.resources.b.cached).toEqual(cached('B'));
    expect(mergeFileList(out, file, new Set(['A', 'B']))).toBe(out);
  });
});

describe('filesNotBack', () => {
  it('tells apart what to add again, download again, and what is gone', () => {
    const file = lib(res('local:1', { title: 'Mine' }), res('m1', { cached: cached('1') }), res('m2', { cached: cached('2'), removed: true }), res('m3', { cached: cached('3') }), res('m4'), res('m5', { cached: cached('5') }));
    const now = lib(res('m3', { cached: cached('3') }));
    expect(filesNotBack(file, now, { m1: { title: 'My name' }, m5: { hidden: true } })).toEqual({ add: ['Mine'], download: ['My name'], gone: ['m2'] });
    expect(filesNotBack(undefined, now, {})).toEqual({ add: [], download: [], gone: [] });
  });
});
