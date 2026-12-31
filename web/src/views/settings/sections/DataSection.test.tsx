// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { emptyState, STORAGE_KEYS, type AppState, type LibraryResource, type LibrarySnapshot } from '@core';
import { buildExport, crc32, ZipWriter } from '@core/backup';
import DataSection from './DataSection';
import { getState } from '../../../state/store';
import { getLibrary } from '../../../state/library';

const disk = vi.hoisted(() => ({ full: false }));
vi.mock('../../../state/library', async (original) => {
  const real = await original<typeof import('../../../state/library')>();
  return {
    ...real,
    storeBackupFile: (...a: Parameters<typeof real.storeBackupFile>) => (disk.full ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : real.storeBackupFile(...a)),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

const pdf = (id: string, title: string): LibraryResource => ({
  id,
  courseId: 0,
  title,
  kind: 'sheet',
  modType: 'local',
  url: '',
  mimeType: 'application/pdf',
  firstSeenAt: '',
  lastSeenAt: '',
});

const choose = async (el: HTMLElement, content: string, name = 'backup.json') => {
  const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [new File([content], name)], configurable: true });
  await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
  await tick();
};
const press = async (label: string) => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent === label);
  await act(async () => b!.click());
  await tick();
};
const listed = (label: string) => [...(document.querySelector(`[aria-label="${label}"]`)?.children ?? [])].map((x) => x.textContent);

async function open() {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  act(() => root.render(<DataSection />));
  await tick();
  return { el, close: () => act(() => (root.unmount(), el.remove())) };
}

/** The student's own data: one module, a sheet linked to a PDF they added. */
const mine = (): AppState => ({
  ...emptyState('2026-12-18'),
  modules: [{ id: 'm1', name: 'Analysis', color: '#888', priority: 2, playbackSpeed: 2, overhead: 1 }],
  sheets: [{ id: 's1', moduleId: 'm1', title: 'Sheet 1', estMin: 60, progress: 0, done: false, source: 'manual', resourceId: 'local:abc' }],
  settings: { ...emptyState().settings, targetWeeks: 7 },
});
const cached = { hash: 'h', size: 1, mimeType: 'application/pdf', cachedAt: '' };
const library = {
  resources: {
    'local:abc': { ...pdf('local:abc', 'My sheet.pdf'), moduleId: 'm1' },
    'moodle:1:1': { ...pdf('moodle:1:1', 'On Moodle'), modType: 'resource', url: 'https://moodle.warwick.ac.uk/x', cached },
    'moodle:1:2': { ...pdf('moodle:1:2', 'Gone from Moodle'), modType: 'resource', url: 'https://moodle.warwick.ac.uk/y', cached, removed: true },
    'moodle:1:3': { ...pdf('moodle:1:3', 'Never saved'), modType: 'resource', url: 'https://moodle.warwick.ac.uk/z' },
  },
} as unknown as LibrarySnapshot;

describe('DataSection backups', () => {
  it('brings back the list of files and says which PDFs to add or download again', async () => {
    const { el, close } = await open();
    expect(el.textContent).toContain('A backup file does not include your PDFs or saved transcripts.');
    await choose(el, JSON.stringify(buildExport(mine(), { library })));
    // Nothing of the student's own is here yet: everything comes from the file, settings too.
    await press('Import everything');
    expect(getState().settings.targetWeeks).toBe(7);
    expect(listed('PDFs to add again')).toEqual(['My sheet.pdf']);
    expect(listed('PDFs to download again')).toEqual(['On Moodle']);
    expect(listed('PDFs no longer on Moodle')).toEqual(['Gone from Moodle']);
    expect(getState().sheets[0].resourceId).toBe('local:abc');
    // Listed in Library, without claiming a copy.
    const files = getLibrary({ includeHidden: true });
    expect(files).toHaveLength(4);
    expect(files.some((r) => r.cached)).toBe(false);
    await press('Done');
    expect(document.querySelector('[aria-label="PDFs to add again"]')).toBeNull();

    // The same file again: nothing to do.
    await choose(el, JSON.stringify(buildExport(mine(), { library })));
    expect(document.body.textContent).toContain('This file matches your current data. Nothing would change.');
    await press('Cancel');
    close();
  });

  it('names what was damaged, and refuses a file that was cut off', async () => {
    const { el, close } = await open();
    const text = JSON.stringify(buildExport({ ...mine(), notes: [{ id: 'n1' } as never] }));
    await choose(el, text.slice(0, -20));
    expect(el.textContent).toContain('This file is damaged or was cut off, so it cannot be read. Nothing has changed.');
    await choose(el, text);
    expect(document.body.textContent).toContain('not 1 note.');
    await press('Cancel');
    close();
  });

  it('changes nothing when there is no room for a backup, until asked again', async () => {
    const { el, close } = await open();
    const orig = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === STORAGE_KEYS.backups) throw new DOMException('full', 'QuotaExceededError');
      return orig.call(this, k, v);
    });
    const before = getState().modules;
    expect(before).toHaveLength(1);
    await press('Clear');
    await press('Back up and clear');
    expect(getState().modules).toBe(before);
    expect(document.body.textContent).toContain('There is no room to save a backup');
    await press('Go on without a backup');
    expect(getState().modules).toEqual([]);
    spy.mockRestore();
    close();
  });

  it('does not say a PDF was never in the file when it was the disk that was full', async () => {
    disk.full = true;
    const zip = new ZipWriter();
    const file = { ...buildExport(mine(), { library }), files: [{ path: 'PDFs/a.pdf', hash: 'abc', size: 4 }] };
    const json = new TextEncoder().encode(JSON.stringify(file));
    const bytes = new TextEncoder().encode('%PDF');
    const parts = [zip.header('catch-up-backup.json', crc32(json), json.length), json, zip.header('PDFs/a.pdf', crc32(bytes), 4), bytes, ...zip.end()];
    const { el, close } = await open();
    await choose(el, new Blob(parts as BlobPart[]) as unknown as string, 'full.zip');
    await press('Import everything');
    expect(document.body.textContent).toContain('not back yet, because there was no room');
    expect(document.body.textContent).not.toContain('only you have the');
    await press('Done');
    close();
    disk.full = false;
  });
});
