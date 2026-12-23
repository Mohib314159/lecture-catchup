// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { migrateState, sampleState, type LibraryResource, type LibrarySnapshot } from '@core';
import { buildExport } from '@core/backup';
import DataSection from './DataSection';
import { getState } from '../../../state/store';
import { getLibrary } from '../../../state/library';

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

describe('DataSection backups', () => {
  it('says PDFs are not included, and lists the ones to add again after an import', async () => {
    const sample = migrateState(sampleState('2026-12-18'));
    const state = { ...sample, sheets: sample.sheets.map((s, i) => (i === 0 ? { ...s, resourceId: 'local:abc' } : s)) };
    const library = {
      resources: { 'local:abc': pdf('local:abc', 'My sheet.pdf'), 'moodle:1': pdf('moodle:1', 'On Moodle.pdf') },
    } as unknown as LibrarySnapshot;
    const file = new File(['x'], 'backup.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify(buildExport(state, { library })) });

    const el = document.body.appendChild(document.createElement('div'));
    const root = createRoot(el);
    act(() => root.render(<DataSection />));
    await tick();
    expect(el.textContent).toContain('Backups do not include PDF files. Keep copies of any you added yourself.');

    const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await tick();
    const press = async (label: string) => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent === label);
      act(() => b!.click());
      await tick();
    };
    await press('Merge into my data');

    const list = document.querySelector('[aria-label="PDFs to add again"]')!;
    expect(list.textContent).toBe('My sheet.pdf');
    // The sheet keeps its link for the re-added file; no record is restored for a file that is not here.
    expect(getState().sheets[0].resourceId).toBe('local:abc');
    expect(getLibrary({ includeHidden: true }).some((r) => r.id === 'local:abc')).toBe(false);
    await press('Done');
    expect(document.querySelector('[aria-label="PDFs to add again"]')).toBeNull();
    act(() => root.unmount());
  });
});
