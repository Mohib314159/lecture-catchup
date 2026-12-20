/** web/src/state/library.ts in website mode (no extension): imports, blobs, links, edits, suggestions. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ProblemSheet } from '@core';
import { pdfBytes } from './fixtures/pages';
import {
  cacheResource,
  clearCached,
  editResource,
  getLibrary,
  getResource,
  getResourceBlob,
  importLocalPdf,
  linkSheet,
  removeCached,
  resourceForSheet,
  suggestionsForSheet,
} from '../../state/library';
import { actions, getState } from '../../state/store';

const pdfFile = (name: string, extra: string) => new File([pdfBytes(extra) as BlobPart], name, { type: 'application/pdf' });

describe('library state (website build)', () => {
  // A fresh install starts empty; these tests use the sample's modules and sheets.
  beforeAll(() => actions.resetToSample());

  it('imports a PDF once (dedupe by content), serves its bytes offline and deletes it', async () => {
    const moduleId = getState().modules[0].id;
    const a = await importLocalPdf(pdfFile('MA270 Problem Sheet 3.pdf', 'A'), { moduleId });
    expect(a.id).toMatch(/^local:[0-9a-f]{64}$/);
    expect(a).toMatchObject({ kind: 'sheet', moduleId, title: 'MA270 Problem Sheet 3' });
    const again = await importLocalPdf(pdfFile('copy.pdf', 'A'));
    expect(again.id).toBe(a.id);
    expect(getLibrary().filter((r) => r.id === a.id)).toHaveLength(1);

    const blob = await getResourceBlob(a.id);
    expect(blob?.size).toBe(pdfBytes('A').length);
    // The workspace passes a bare progress callback; a cached copy resolves straight away.
    const viaWorkspace = await cacheResource(a.id, () => undefined);
    expect(viaWorkspace.size).toBe(blob?.size);

    await removeCached(a.id);
    expect(getResource(a.id)).toBeUndefined();
    expect(await getResourceBlob(a.id)).toBeNull();
  });

  it('rejects files that are not PDFs and explains Moodle downloads need the extension', async () => {
    await expect(importLocalPdf(new File(['<html>login</html>'], 'x.pdf'))).rejects.toThrow(/not a PDF/);
    await expect(cacheResource('moodle:1:2')).rejects.toThrow(/not in your library/);
  });

  it('suggests the matching PDF for a sheet object, links by hand and clears links when the PDF is deleted', async () => {
    const st = getState();
    const moduleId = st.modules[1].id;
    const r = await importLocalPdf(pdfFile('Example Sheet 7.pdf', 'B'), { moduleId });
    await importLocalPdf(pdfFile('Example Sheet 7 solutions.pdf', 'C'), { moduleId });
    const draft: ProblemSheet = { id: 'draft-sheet', moduleId, title: 'Sheet 7', estMin: 60, progress: 0, done: false, source: 'manual' };
    const sugg = suggestionsForSheet(draft);
    expect(sugg[0]?.resource.id).toBe(r.id);
    expect(sugg.every((x) => x.resource.kind !== 'solutions')).toBe(true);

    const real = st.sheets.find((s) => s.moduleId === moduleId) ?? st.sheets[0];
    linkSheet(real.id, r.id);
    expect(getState().sheets.find((s) => s.id === real.id)).toMatchObject({ resourceId: r.id, resourceLink: 'manual' });
    expect(resourceForSheet(real.id)?.id).toBe(r.id);

    editResource(r.id, { title: 'Sheet 7 (scan)' });
    expect(getResource(r.id)).toMatchObject({ title: 'Sheet 7 (scan)', edited: true });
    editResource(r.id, null);
    expect(getResource(r.id)?.title).toBe('Example Sheet 7');

    await removeCached(r.id);
    expect(getState().sheets.find((s) => s.id === real.id)?.resourceId).toBeUndefined();
  });

  it('clears only the given ids, or one module', async () => {
    const [m0, m1] = getState().modules;
    const a = await importLocalPdf(pdfFile('Notes A.pdf', 'D'), { moduleId: m0.id });
    const b = await importLocalPdf(pdfFile('Notes B.pdf', 'E'), { moduleId: m1.id });
    const c = await importLocalPdf(pdfFile('Notes C.pdf', 'F'), { moduleId: m1.id });
    expect(await clearCached({ ids: [a.id] })).toBe(1);
    expect(getResource(a.id)).toBeUndefined();
    expect(getResource(b.id)).toBeDefined();
    expect(await clearCached({ moduleId: m1.id })).toBeGreaterThanOrEqual(2);
    expect(getResource(b.id)).toBeUndefined();
    expect(getResource(c.id)).toBeUndefined();
  });
});
