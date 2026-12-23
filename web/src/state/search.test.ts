import { beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateState, sampleState, type AppState, type LibraryResource } from '@core';
import { Indexer, LocalEngine, hiddenSolutionIds, openSearchTarget, withoutHiddenPages, type TextStore } from './search';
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

  it('reads one file at a time, smallest first, and tells the index in few steps', async () => {
    const engine = new LocalEngine();
    const apply = vi.spyOn(engine, 'apply');
    const order: string[] = [];
    let busy = 0;
    let most = 0;
    const extract = vi.fn(async () => {
      most = Math.max(most, ++busy);
      await new Promise((r) => setTimeout(r, 1));
      busy--;
      return [{ page: 1, text: 'orbit stabiliser' }];
    });
    const store = memStore();
    for (let i = 0; i < 60; i++) store.data.set(`old${i}`, [{ page: 1, text: 'read before' }]);
    const sized = (id: string, size: number) => ({ ...res(id, id), cached: { hash: id, size, mimeType: 'application/pdf', cachedAt: '' } });
    const ix = new Indexer({ engine: () => engine, texts: store, blob: async (id) => (order.push(id), new Blob(['x'])), extract });
    await ix.sync(state, [sized('big', 900), sized('small', 10), sized('middle', 50), ...Array.from({ length: 60 }, (_, i) => res(`old${i}`, `old${i}`))]);
    await vi.waitFor(() => expect(ix.status.pdfsIndexed).toBe(63));
    await vi.waitFor(() => expect(ix.status.working).toBe(false));
    expect(order).toEqual(['small', 'middle', 'big']);
    expect(most).toBe(1);
    expect(apply.mock.calls.length).toBeLessThanOrEqual(6); // was one per file
    expect((await ix.query('stabiliser', { types: ['page'] })).length).toBe(3);
  });

  it('reads files before Search is opened, without building the index, and hands over when it is', async () => {
    const store = memStore();
    store.data.set('h1', [{ page: 1, text: 'read before' }]);
    const extract = vi.fn(async () => [{ page: 1, text: 'orbit' }]);
    const engine = new LocalEngine();
    const apply = vi.spyOn(engine, 'apply');
    const ix = new Indexer({ engine: () => engine, texts: store, blob: async () => new Blob(['x']), extract, restMs: 5 });
    const resources = [res('r1', 'h1'), res('r2', 'h2'), res('r3', 'h3'), res('r4', 'h4')];
    const ahead = ix.readAhead(resources);
    await vi.waitFor(() => expect(store.data.has('h2')).toBe(true));
    expect(apply).not.toHaveBeenCalled();
    await ix.sync(state, resources);
    await ahead;
    await vi.waitFor(() => expect(ix.status.pdfsIndexed).toBe(4));
    expect(extract).toHaveBeenCalledTimes(3); // each once, whoever read it
    await ix.readAhead([...resources, res('r5', 'h5')]);
    await vi.waitFor(() => expect(ix.status.pdfsIndexed).toBe(5));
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

describe('hidden solutions', () => {
  const setup = async (over: Partial<LibraryResource> = {}) => {
    const state: AppState = migrateState(JSON.parse(JSON.stringify(sampleState())));
    state.prefs!.library.hideSolutions = true;
    const sheet = state.sheets[0];
    sheet.title = 'Problem Sheet 3';
    delete sheet.solutionRevealedAt;
    delete sheet.solutionResourceId;
    delete sheet.solutionLink;
    const sol: LibraryResource = { ...res('sol', 'hs'), title: 'Sheet 3 solutions', kind: 'solutions', moduleId: sheet.moduleId, ...over };
    const store = memStore();
    store.data.set('hs', [{ page: 1, text: 'zebrafish lemma' }]);
    const ix = new Indexer({ engine: () => new LocalEngine(), texts: store, blob: async () => null, extract: async () => [] });
    const pages = async (s: AppState, r: LibraryResource[] = [sol]) => {
      await ix.sync(s, r);
      await vi.waitFor(() => expect(ix.status.working).toBe(false));
      return ix.query('zebrafish', {});
    };
    return { state, sheet, sol, ix, pages };
  };
  const show = (s: AppState): AppState => ({ ...s, prefs: { ...s.prefs!, library: { ...s.prefs!.library, hideSolutions: false } } });

  it('keeps page text out, keeps the title, and follows the preference both ways', async () => {
    const { state, ix, pages } = await setup();
    expect(await pages(state)).toEqual([]);
    const title = await ix.query('solutions', { types: ['resource'] });
    expect(title[0].doc.source).toContain('solutions');
    expect((await pages(show(state))).map((h) => h.doc.type)).toEqual(['page']);
    expect(await pages(state)).toEqual([]); // turning it back on removes the indexed page
  });

  it('shows text after a reveal, for an automatically matched file with no solutionResourceId', async () => {
    const { state, sheet, pages } = await setup();
    expect(await pages(state)).toEqual([]);
    const revealed = { ...state, sheets: state.sheets.map((s) => (s.id === sheet.id ? { ...s, solutionRevealedAt: '2026-01-01T00:00:00Z' } : s)) };
    expect((await pages(revealed)).length).toBe(1);
  });

  it('follows a kind edit, a sheet linked to the file, and a chosen solutions file of another kind', async () => {
    const { state, sheet, sol, pages } = await setup({ kind: 'notes', title: 'Handout' });
    expect((await pages(state)).length).toBe(1);
    const edited: AppState = { ...state, resourceEdits: { sol: { kind: 'solutions' } } };
    expect(await pages(edited)).toEqual([]);
    sheet.resourceId = sol.id;
    expect(await pages({ ...edited })).toEqual([]);
    delete sheet.resourceId;
    sheet.solutionResourceId = sol.id;
    expect(await pages({ ...state })).toEqual([]);
  });

  it('hides identical copies and filters hits the index has not dropped yet', async () => {
    const { state, sol, ix, pages } = await setup();
    const copy = { ...res('copy', 'hs'), title: 'Handout' };
    expect(await pages(state, [sol, copy])).toEqual([]);
    expect((await pages(show(state))).length).toBeGreaterThan(0);
    expect(withoutHiddenPages(await ix.query('zebrafish', {}), hiddenSolutionIds(state, [sol]))).toEqual([]);
  });
});
