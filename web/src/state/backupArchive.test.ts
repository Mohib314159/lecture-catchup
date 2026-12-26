// @vitest-environment jsdom
/** A backup with PDFs: what goes in comes out, also after a wipe, cut off, in parts, or damaged. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@core';
import { parseImport } from '@core/backup';

const pdf = (text: string) => new File([`%PDF-1.7 ${text} ${'x'.repeat(500)}`], `${text}.pdf`, { type: 'application/pdf' });

/** The app as it is after opening it again with the same (or no) data. */
async function boot() {
  vi.resetModules();
  const store = await import('./store');
  return { ...store, lib: await import('./library'), arc: await import('./backupArchive') };
}
const same = (id: string) => id;
const titles = (app: Awaited<ReturnType<typeof boot>>) => app.lib.getLibrary({ includeHidden: true }).filter((r) => r.cached).map((r) => r.title).sort();

/** An app with three PDFs added by hand, two of the same name, and one from Moodle with an older version. */
async function filled() {
  const app = await boot();
  const m = app.actions.addModule({ name: 'Analysis: III', code: 'MA258', color: '#888', priority: 2, playbackSpeed: 2, overhead: 1 });
  await app.lib.importLocalPdf(pdf('one'), { moduleId: m });
  await app.lib.importLocalPdf(pdf('two'), { moduleId: m });
  await app.lib.importLocalPdf(pdf('three'), { moduleId: m, title: 'two' });
  return app;
}

beforeEach(() => localStorage.clear());

describe('a backup with PDFs', () => {
  it('brings back every PDF, with its name and module, after everything was wiped', async () => {
    const old = await filled();
    const before = old.lib.getLibrary();
    const { parts, pdfs, unread } = await old.arc.buildArchive(undefined, undefined, '2026-12-24');
    expect([parts.length, pdfs, unread]).toEqual([1, 3, []]);
    expect(parts[0].name).toBe('catch-up-with-pdfs-2026-12-24.zip');

    localStorage.clear();
    const app = await boot();
    expect(app.lib.getLibrary()).toEqual([]);
    const open = (await app.arc.openArchive(parts[0].blob))!;
    expect(open.entries.map((e) => e.name)).toEqual(['PDFs/Analysis III/one.pdf', 'PDFs/Analysis III/two.pdf', 'PDFs/Analysis III/two (2).pdf']);
    const parsed = parseImport(open.text);
    app.actions.importJSON(JSON.stringify(parsed.state));
    const seen: number[] = [];
    const r = await app.arc.bringBackPdfs(open, parsed.files!, parsed.library, same, (p) => seen.push(p.done));
    expect(r).toEqual({ full: false, notBack: { add: [], download: [], gone: [] } });
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(app.lib.getLibrary().map((x) => [x.id, x.title, x.moduleId, x.cached!.hash])).toEqual(before.map((x) => [x.id, x.title, x.moduleId, x.cached!.hash]));
    for (const x of before) expect(await app.lib.getResourceBlob(x.id)).not.toBeNull();
  });

  it('keeps older versions of a file', async () => {
    const old = await filled();
    const [a, b] = old.lib.getLibrary();
    const snap = JSON.parse(localStorage.getItem(STORAGE_KEYS.library)!);
    snap.resources = {
      'moodle:1:2': { ...a, original: undefined, id: 'moodle:1:2', courseId: 1, title: 'Notes', modType: 'resource', url: 'https://moodle.warwick.ac.uk/mod/resource/view.php?id=2', cached: { ...a.cached, previous: [b.cached!.hash] } },
    };
    expect(old.arc.pdfsToExport(snap).map((p) => p.path)).toEqual([expect.stringMatching(/Notes\.pdf$/), expect.stringMatching(/Notes \(older version 1\)\.pdf$/)]);
  });

  it('cut off, still gives back everything before the cut and names the rest', async () => {
    const old = await filled();
    const { blob } = (await old.arc.buildArchive()).parts[0];
    localStorage.clear();
    const app = await boot();
    const whole = (await app.arc.openArchive(blob))!;
    const twoFiles = whole.entries[1].blob.size + blob.size - whole.entries.reduce((n, e) => n + e.blob.size, 0);
    expect(twoFiles).toBeGreaterThan(0);
    // Lose the end of the file: the list of contents and part of the last PDF.
    const open = (await app.arc.openArchive(blob.slice(0, blob.size - 700)))!;
    expect(open.entries).toHaveLength(2);
    const parsed = parseImport(open.text);
    const r = await app.arc.bringBackPdfs(open, parsed.files!, parsed.library, same);
    expect(titles(app)).toHaveLength(2);
    expect(r.notBack.add).toEqual(['two']);
    // Importing the whole file afterwards completes it.
    const again = await app.arc.bringBackPdfs(whole, parsed.files!, parsed.library, same);
    expect(again.notBack.add).toEqual([]);
    expect(titles(app)).toHaveLength(3);
  });

  it('cut off inside the data itself, is not read as a backup', async () => {
    const old = await filled();
    const { blob } = (await old.arc.buildArchive()).parts[0];
    expect(await old.arc.openArchive(blob.slice(0, 400))).toBeNull();
    expect(await old.arc.openArchive(new Blob(['PK nothing here']))).toBeNull();
  });

  it('does not take a PDF whose bytes changed', async () => {
    const old = await filled();
    const { blob } = (await old.arc.buildArchive()).parts[0];
    localStorage.clear();
    const app = await boot();
    const open = (await app.arc.openArchive(blob))!;
    open.entries[0].blob = new Blob(['%PDF-1.7 something else']);
    const parsed = parseImport(open.text);
    const r = await app.arc.bringBackPdfs(open, parsed.files!, parsed.library, same);
    expect(r.notBack.add).toEqual(['one']);
  });

  it('is split when it gets too large, and each part can be imported on its own, in any order', async () => {
    const old = await filled();
    const { parts } = await old.arc.buildArchive(undefined, 1100, '2026-12-24');
    expect(parts.map((p) => p.name)).toEqual(['catch-up-with-pdfs-2026-12-24-1-of-2.zip', 'catch-up-with-pdfs-2026-12-24-2-of-2.zip']);
    localStorage.clear();
    const app = await boot();
    for (const [i, left] of [[1, 2], [0, 0]]) {
      const open = (await app.arc.openArchive(parts[i].blob))!;
      const parsed = parseImport(open.text);
      expect(parsed.part).toEqual({ n: i + 1, of: 2 });
      const r = await app.arc.bringBackPdfs(open, parsed.files!, parsed.library, same);
      expect(r.notBack.add).toHaveLength(left);
    }
  });
});

describe('a PDF added by hand', () => {
  it('gets its copy, name and links back when the same file is added again after a plain backup', async () => {
    const old = await filled();
    const list = await old.lib.storedFileList();
    const state = JSON.stringify(old.getState());
    const id = old.lib.getLibrary().find((r) => r.title === 'one')!.id;
    localStorage.clear();
    const app = await boot();
    app.actions.importJSON(state);
    const back = await app.lib.bringBackFiles(list);
    expect(back.add).toEqual(['one', 'two', 'two']);
    expect(app.lib.getResource(id)!.cached).toBeUndefined();
    await app.lib.importLocalPdf(pdf('one'));
    expect(app.lib.getResource(id)).toMatchObject({ title: 'one', moduleId: list.resources[id].moduleId });
    expect(await app.lib.getResourceBlob(id)).not.toBeNull();
    expect(app.lib.getLibrary()).toHaveLength(3);
  });

  it('is not called saved when the browser had no room for the list', async () => {
    const app = await boot();
    const orig = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === STORAGE_KEYS.library) throw new DOMException('full', 'QuotaExceededError');
      return orig.call(this, k, v);
    });
    await expect(app.lib.importLocalPdf(pdf('one'))).rejects.toThrow(/storage is full/);
    spy.mockRestore();
  });
});
