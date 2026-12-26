// @vitest-environment jsdom
/** A PDF added by hand whose file is not here (after importing a backup): it says so and takes the file again. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { bringBackFiles, getLibrary, importLocalPdf, removeCached } from '../../state/library';
import { actions, getState } from '../../state/store';
import { hasNotes } from '../../state/notesLinks';
import type { LibraryItem } from '@core/library';
import LibraryView from './LibraryView';
import { importMessage, ownPdfsGone } from './present';

vi.mock('../../lib/pdf', () => ({}));
vi.mock('../../components/pdf/PdfViewer', () => ({ PdfViewer: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const pdf = (text: string, name = `${text}.pdf`) => new File([`%PDF-1.7 ${text} ${'x'.repeat(500)}`], name, { type: 'application/pdf' });

it('is listed as missing, comes back with the same file, and can be deleted', async () => {
  const m = actions.addModule({ name: 'Analysis', color: '#888', priority: 2, playbackSpeed: 2, overhead: 1 });
  const { id } = await importLocalPdf(pdf('My notes'), { moduleId: m });
  const list = { resources: { [id]: { ...getLibrary()[0], cached: undefined } } };
  await removeCached(id);
  await bringBackFiles(list);
  expect(hasNotes(m, getLibrary())).toBe(false);

  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  act(() => root.render(<LibraryView />));
  await tick();
  const row = () => el.querySelector(`[data-resource-id="${id}"]`)!;
  expect(row().textContent).toContain('File missing');
  expect(row().querySelector('[aria-label="Open on Moodle"]')).toBeNull();

  act(() => row().querySelector<HTMLButtonElement>('[aria-label="Add the file again"]')!.click());
  const input = [...el.querySelectorAll<HTMLInputElement>('input[type="file"]')].find((x) => !x.multiple)!;
  Object.defineProperty(input, 'files', { value: [pdf('My notes', 'renamed since.pdf')], configurable: true });
  await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
  await tick();
  expect(row().textContent).toContain('Offline');
  expect(row().textContent).toContain('My notes');
  act(() => root.unmount());

  await removeCached(id);
  await bringBackFiles(list);
  await removeCached(id);
  expect(getLibrary()).toEqual([]);
  expect(getState().modules).toHaveLength(1);
});

it('says what became of every file that was picked', () => {
  const r = (title: string, more = {}) => ({ id: title, title, moduleId: 'm', ...more }) as LibraryItem;
  const name = () => 'Analysis';
  expect(importMessage([r('A')], [], [], name)).toEqual({ text: 'Imported A.', open: 'A' });
  expect(importMessage([], [r('A', { hidden: true })], [], name)).toEqual({ text: 'A is already in Library, under Analysis, hidden.', open: 'A' });
  expect(importMessage([], [], [{ name: 'x.docx', why: 'That file is not a PDF.' }, { name: 'y.pdf', why: 'too large.' }], name).text).toBe('Not added: x.docx (not a PDF), y.pdf (too large).');
  expect(importMessage([r('A'), r('B')], [r('C'), r('D')], [], name).text).toBe('Imported 2 PDFs. 2 PDFs were already in Library.');
  expect(ownPdfsGone(0)).toBe('');
  expect(ownPdfsGone(2)).toContain('2 of them are PDFs you added yourself');
});
