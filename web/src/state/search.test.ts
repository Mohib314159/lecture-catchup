import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleState, type AppState, type LibraryResource } from '@core';
import { Indexer, LocalEngine, openSearchTarget, type TextStore } from './search';
import { actions, getState } from '../state/store';

function memStore(): TextStore & { data: Map<string, { page: number; text: string }[]> } {
  const data = new Map<string, { page: number; text: string }[]>();
  return {
    data,
    get: async (h) => data.get(h) ?? null,
    put: async (h, p) => void data.set(h, p),
    keys: async () => [...data.keys()],
    delete: async (h) => void data.delete(h),
  };
}

const res = (id: string, hash?: string): LibraryResource => ({
  id,
  courseId: 1,
  title: `File ${id}`,
  kind: 'notes',
  modType: 'resource',
  url: 'u',
  mimeType: 'application/pdf',
  firstSeenAt: '',
  lastSeenAt: '',
  cached: hash ? { hash, size: 1, mimeType: 'application/pdf', cachedAt: '' } : undefined,
});

describe('Indexer', () => {
  let state: AppState;
  beforeEach(() => {
    state = JSON.parse(JSON.stringify(sampleState()));
  });

  it('indexes app data and finds lectures', async () => {
    const ix = new Indexer({ engine: () => new LocalEngine(), texts: memStore(), blob: async () => null, extract: async () => [] });
    await ix.sync(state, []);
    expect(ix.status.docs).toBeGreaterThan(0);
    const t = state.lectures[0].title.split(/\s+/)[0];
    const hits = await ix.query(t, {});
    expect(hits.some((h) => h.doc.type === 'lecture')).toBe(true);
    expect(await ix.query('zzqqxx', {})).toEqual([]);
  });

  it('extracts text once per hash, reuses the store, reports pages without text, drops removed resources', async () => {
    const store = memStore();
    const extract = vi.fn(async () => [
      { page: 1, text: 'The orbit stabiliser theorem' },
      { page: 2, text: '' },
    ]);
    const mk = () => new Indexer({ engine: () => new LocalEngine(), texts: store, blob: async () => new Blob(['x']), extract });
    const ix = mk();
    const resources = [res('r1', 'h1'), res('r2', 'h1'), res('r3')];
    await ix.sync(state, resources);
    await vi.waitFor(() => expect(ix.status.working).toBe(false));
    expect(extract).toHaveBeenCalledTimes(1); // r1 and r2 share a hash
    expect(ix.status.pdfsIndexed).toBe(2);
    expect(ix.status.pdfsUncached).toBe(1);
    expect(ix.status.pagesNoText).toBe(1);
    const hits = await ix.query('stabiliser', { types: ['page'] });
    expect(hits.length).toBe(2);
    expect(hits[0].doc.target).toMatchObject({ kind: 'resource', page: 1 });

    // A new session reads the stored text and does not extract again.
    const ix2 = mk();
    await ix2.sync(state, resources);
    await vi.waitFor(() => expect(ix2.status.pdfsIndexed).toBe(2));
    expect(extract).toHaveBeenCalledTimes(1);

    // Removing a resource drops its pages; unreferenced stored text is purged.
    await ix.sync(state, [res('r3'), { ...res('r4', 'h2') }]);
    await vi.waitFor(() => expect(ix.status.working).toBe(false));
    const left = await ix.query('stabiliser', { types: ['page'] });
    expect(left.map((h) => (h.doc.target as { resourceId: string }).resourceId)).toEqual(['r4']);
    expect(store.data.has('h1')).toBe(false);
    expect(store.data.has('h2')).toBe(true);
  });

  it('marks unreadable PDFs as failed without retrying forever', async () => {
    const extract = vi.fn(async () => {
      throw new Error('bad pdf');
    });
    const ix = new Indexer({ engine: () => new LocalEngine(), texts: memStore(), blob: async () => new Blob(['x']), extract });
    await ix.sync(state, [res('r1', 'h1')]);
    await vi.waitFor(() => expect(ix.status.working).toBe(false));
    expect(ix.status.pdfsFailed).toBe(1);
    expect(extract).toHaveBeenCalledTimes(1);
  });

  it('only sends changed documents', async () => {
    const engine = new LocalEngine();
    const apply = vi.spyOn(engine, 'apply');
    const ix = new Indexer({ engine: () => engine, texts: memStore(), blob: async () => null, extract: async () => [] });
    await ix.sync(state, []);
    const first = apply.mock.calls[0][0].length;
    await ix.sync(state, []);
    expect(apply).toHaveBeenCalledTimes(1);
    const next = { ...state, notes: [{ id: 'n', target: { kind: 'general' as const }, body: 'hello world', createdAt: '', updatedAt: '' }] };
    await ix.sync(next, []);
    expect(apply.mock.calls[1][0].length).toBe(1);
    expect(first).toBeGreaterThan(1);
  });
});

describe('openSearchTarget', () => {
  beforeEach(() => {
    actions.resetToSample();
    location.hash = '';
  });
  it('sets the resume position for a bookmark', () => {
    const l = getState().lectures[0];
    openSearchTarget({ kind: 'lecture', lectureId: l.id, sec: 321 });
    expect(getState().lectures.find((x) => x.id === l.id)?.positionSec).toBe(321);
  });
  it('sets the last page of a sheet and opens it', () => {
    const sh = getState().sheets[0];
    openSearchTarget({ kind: 'sheet', sheetId: sh.id, page: 4 });
    expect(getState().sheets.find((x) => x.id === sh.id)?.lastPage).toBe(4);
    expect(location.hash).toBe(`#/sheet/${encodeURIComponent(sh.id)}`);
  });
  it('navigates to a library page and to notes', () => {
    openSearchTarget({ kind: 'resource', resourceId: 'moodle:1:2', page: 7 });
    expect(location.hash).toContain('#/library/');
    expect(location.hash).toContain('page=7');
    openSearchTarget({ kind: 'notes' });
    expect(location.hash).toBe('#/notes');
  });
});
