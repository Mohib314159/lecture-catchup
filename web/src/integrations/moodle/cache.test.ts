import { describe, expect, it } from 'vitest';
import type { LibraryResource } from '@core';
import { memoryFileStore, sha256Hex } from '../../lib/idb';
import { importPdfBytes, markChecked, orphanHashes, referencedHashes, releaseHashes, saveVersion, withoutCopy, type CacheDeps } from './cache';
import { DownloadError } from './download';
import { ORIGIN } from './fixtures/fake';
import { pdfBytes } from './fixtures/pages';

const T1 = '2026-10-10T10:00:00.000Z';
const T2 = '2026-10-12T10:00:00.000Z';

function deps(cap = 10_000, now = T1) {
  const files = memoryFileStore();
  const d: CacheDeps = { files, now: () => now, capBytes: cap, origin: ORIGIN };
  return { files, d };
}

const resource = (id: string, extra: Partial<LibraryResource> = {}): LibraryResource => ({
  id,
  courseId: 4101,
  title: 'Problem Sheet 2',
  kind: 'sheet',
  modType: 'resource',
  url: `${ORIGIN}/mod/resource/view.php?id=203`,
  firstSeenAt: T1,
  lastSeenAt: T1,
  ...extra,
});

describe('saveVersion', () => {
  it('stores bytes under their SHA-256 and records the copy', async () => {
    const { files, d } = deps();
    const bytes = pdfBytes('v1');
    const out = await saveVersion(resource('moodle:4101:203'), bytes, { etag: '"e1"', finalUrl: `${ORIGIN}/pluginfile.php/88203/mod_resource/content/3/ps2.pdf?forcedownload=1` }, d);
    const hash = await sha256Hex(bytes);
    expect(out.changed).toBe(false);
    expect(out.resource.cached).toEqual({
      hash, size: bytes.length, mimeType: 'application/pdf', cachedAt: T1, checkedAt: T1, etag: '"e1"',
      sourceUrl: `${ORIGIN}/pluginfile.php/88203/mod_resource/content/3/ps2.pdf`,
    });
    expect(files.data.get(hash)?.size).toBe(bytes.length);
  });

  it('dedupes identical files across resources', async () => {
    const { files, d } = deps();
    const bytes = pdfBytes('same');
    await saveVersion(resource('moodle:4101:1'), bytes, {}, d);
    await saveVersion(resource('moodle:4101:2'), bytes, {}, d);
    expect(files.data.size).toBe(1);
  });

  it('keeps the old version (hash in previous, blob kept) when the content changes', async () => {
    const { files, d } = deps();
    const first = await saveVersion(resource('moodle:4101:203'), pdfBytes('v1'), { etag: '"e1"' }, d);
    const later: CacheDeps = { ...d, now: () => T2 };
    const second = await saveVersion(first.resource, pdfBytes('v2'), { etag: '"e2"' }, later);
    expect(second.changed).toBe(true);
    expect(second.resource.cached?.previous).toEqual([first.resource.cached!.hash]);
    expect(second.resource.cached?.cachedAt).toBe(T2);
    expect(second.resource.cached?.etag).toBe('"e2"');
    expect(files.data.size).toBe(2);
    // Same bytes again: not a change, cachedAt and history kept.
    const third = await saveVersion(second.resource, pdfBytes('v2'), {}, { ...d, now: () => '2026-10-13T00:00:00.000Z' });
    expect(third.changed).toBe(false);
    expect(third.resource.cached?.cachedAt).toBe(T2);
    expect(third.resource.cached?.previous).toEqual([first.resource.cached!.hash]);
    expect(third.resource.cached?.etag).toBe('"e2"');
  });

  it('refuses to go over the storage cap', async () => {
    const { d } = deps(100);
    await expect(saveVersion(resource('moodle:4101:203'), pdfBytes('x'.repeat(200)), {}, d)).rejects.toMatchObject({ reason: 'cache-full' });
  });

  it('marks a not-modified check without touching the copy', async () => {
    const { d } = deps();
    const { resource: r } = await saveVersion(resource('moodle:4101:203'), pdfBytes(), {}, d);
    const stale = { ...r, cached: { ...r.cached!, stale: true } };
    const checked = markChecked(stale, { etag: '"e9"' }, T2);
    expect(checked.cached).toMatchObject({ hash: r.cached!.hash, checkedAt: T2, etag: '"e9"' });
    expect(checked.cached?.stale).toBeUndefined();
  });

  it('remembers the link on the course page, so an unchanged file is not called out of date at every sync', async () => {
    const { d } = deps();
    const link = (rev: number) => `https://moodle.warwick.ac.uk/pluginfile.php/9/mod_folder/content/${rev}/a.pdf`;
    const r = { ...resource('moodle:4101:203'), fileUrl: link(1) };
    const saved = (await saveVersion(r, pdfBytes(), { finalUrl: 'https://moodle.warwick.ac.uk/pluginfile.php/9/elsewhere/a.pdf' }, d)).resource;
    expect(saved.cached!.sourceUrl).toBe(link(1));
    const moved = { ...saved, fileUrl: link(2), cached: { ...saved.cached!, stale: true } };
    expect(markChecked(moved, {}, T2).cached).toMatchObject({ sourceUrl: link(2) });
  });
});

describe('removing copies', () => {
  it('deletes a blob only when nothing references it any more', async () => {
    const { files, d } = deps();
    const a = (await saveVersion(resource('moodle:4101:1'), pdfBytes('shared'), {}, d)).resource;
    const b = (await saveVersion(resource('moodle:4101:2'), pdfBytes('shared'), {}, d)).resource;
    const { resource: a2, hashes } = withoutCopy(a);
    expect(a2.cached).toBeUndefined();
    expect(await releaseHashes(hashes, referencedHashes([a2, b]), files)).toEqual([]);
    expect(files.data.size).toBe(1);
    const { resource: b2, hashes: hb } = withoutCopy(b);
    expect(await releaseHashes(hb, referencedHashes([a2, b2]), files)).toHaveLength(1);
    expect(files.data.size).toBe(0);
  });

  it('finds orphaned blobs', async () => {
    const { files, d } = deps();
    const kept = (await saveVersion(resource('moodle:4101:1'), pdfBytes('a'), {}, d)).resource;
    await saveVersion(resource('moodle:4101:2'), pdfBytes('b'), {}, d);
    expect(await orphanHashes([kept], files)).toHaveLength(1);
  });
});

describe('importPdfBytes', () => {
  it('creates a local:<hash> resource and dedupes re-imports', async () => {
    const { files, d } = deps();
    const bytes = pdfBytes('mine');
    const a = await importPdfBytes(bytes, 'MA241_Sheet_4.pdf', { moduleId: 'm4' }, d);
    expect(a.resource).toMatchObject({ id: `local:${await sha256Hex(bytes)}`, title: 'MA241 Sheet 4', kind: 'sheet', modType: 'local', moduleId: 'm4', url: '' });
    const again = await importPdfBytes(bytes, 'copy.pdf', {}, d, a.resource);
    expect(again.existed).toBe(true);
    expect(again.resource).toBe(a.resource);
    expect(files.data.size).toBe(1);
  });
  it('rejects files that are not PDFs or are too big', async () => {
    const { d } = deps(50);
    await expect(importPdfBytes(new TextEncoder().encode('<html>'), 'x.pdf', {}, d)).rejects.toBeInstanceOf(DownloadError);
    await expect(importPdfBytes(pdfBytes('y'.repeat(100)), 'y.pdf', {}, d)).rejects.toMatchObject({ reason: 'too-large' });
  });
});
