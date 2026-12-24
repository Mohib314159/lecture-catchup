import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SearchView from './SearchView';
import { actions, getState } from '../../state/store';
import { addNote } from '../../state/notes';

type G = { LanguageModel?: unknown };

function fakeModel(reply: string, availability = 'available', check = 'YES') {
  const session = { prompt: vi.fn(async (text: string) => (text.startsWith('Passage:') ? check : reply)), destroy: vi.fn() };
  const base = { ...session, destroy: vi.fn(), clone: vi.fn(async () => session) };
  const create = vi.fn(async (_opts?: { initialPrompts?: { content: string }[] }) => base);
  (globalThis as G).LanguageModel = { availability: async () => availability, create };
  return { session, base, create };
}

const type = (q: string) => fireEvent.change(screen.getByLabelText('Search everything'), { target: { value: q } });

describe('answer from your material', () => {
  beforeEach(() => {
    actions.resetToSample();
    addNote({ target: { kind: 'general' }, body: 'A subgroup of index two is normal because there are only two cosets.' });
    location.hash = '#/search';
  });
  afterEach(() => {
    cleanup();
    delete (globalThis as G).LanguageModel;
  });

  it('is not there without a model in the browser, and search still finds the note', async () => {
    render(<SearchView />);
    type('why is every subgroup of index two normal?');
    await waitFor(() => expect(document.querySelectorAll('[data-hit]').length).toBeGreaterThan(0));
    expect(screen.getByText(/These come closest/)).toBeTruthy();
    expect(screen.queryByLabelText('Answer from your material')).toBeNull();
  });

  it('writes only when asked, one source at a time, and shuts the model down after', async () => {
    const { session, base, create } = fakeModel('It has only two cosets, so the subgroup is normal.');
    render(<SearchView />);
    type('why is every subgroup of index two normal?');
    const go = await screen.findByRole('button', { name: 'Answer from my material' });
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(go);
    await waitFor(() => expect(screen.getByText(/It has only two cosets/)).toBeTruthy());
    const read = session.prompt.mock.calls.map((c) => c[0]);
    expect(read.filter((p) => p.startsWith('Extract:') && p.includes('only two cosets'))).toHaveLength(1);
    expect(create.mock.calls[0][0]?.initialPrompts?.[0].content).toContain('one short extract');
    // The second look has its own instructions and never sees the answer it is about.
    const checks = read.filter((p) => p.startsWith('Passage:'));
    expect(checks).toHaveLength(1);
    expect(checks[0]).not.toContain('It has only two cosets, so the subgroup is normal.');
    expect(create.mock.calls[1][0]?.initialPrompts?.[0].content).toContain('YES or NO');
    // The exact line it came from is there too, and sources that don't back the sentence show nothing.
    const card = screen.getByLabelText('Answer from your material');
    expect(card.querySelectorAll('li')).toHaveLength(1);
    expect(card.querySelector('li')!.textContent).toContain('A subgroup of index two is normal because there are only two cosets.');
    await waitFor(() => expect(base.destroy).toHaveBeenCalledTimes(2));
    expect(session.destroy).toHaveBeenCalledTimes(read.length);
  });

  it('leaves out an answer when the model, asked again, says the source does not hold it', async () => {
    fakeModel('It has only two cosets, so the subgroup is normal.', 'available', 'NO');
    render(<SearchView />);
    type('why is every subgroup of index two normal?');
    fireEvent.click(await screen.findByRole('button', { name: 'Answer from my material' }));
    await waitFor(() => expect(screen.getByText(/couldn’t find an answer in your saved material/)).toBeTruthy());
    expect(screen.queryByText('It has only two cosets, so the subgroup is normal.')).toBeNull();
  });

  it('says when the material has no answer, and warns about the download first', async () => {
    fakeModel('NONE', 'downloadable');
    render(<SearchView />);
    type('why is every subgroup of index two normal?');
    fireEvent.click(await screen.findByRole('button', { name: 'Download and answer' }));
    await waitFor(() => expect(screen.getByText(/couldn’t find an answer in your saved material/)).toBeTruthy());
  });

  it('offers nothing for a plain name', async () => {
    fakeModel('x');
    render(<SearchView />);
    type(getState().lectures[0].title.split(/\s+/)[0]);
    await waitFor(() => expect(document.querySelectorAll('[data-hit]').length).toBeGreaterThan(0));
    expect(screen.queryByLabelText('Answer from your material')).toBeNull();
  });
});
