import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import TutorPanel, { recordHint } from './TutorPanel';
import { actions, getState, mutate } from '../../state/store';

function setup(activeSec: number, selectedText?: string) {
  actions.resetToSample();
  const sheet = getState().sheets[0];
  mutate((s) => ({
    ...s,
    sheets: s.sheets.map((x) => (x.id === sheet.id ? { ...x, questions: [{ id: 'q1', label: '1a', status: 'attempting' as const, activeSec }] } : x)),
  }));
  const sh = getState().sheets.find((x) => x.id === sheet.id)!;
  return { sh, q: sh.questions![0] };
}

describe('TutorPanel', () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    vi.spyOn(window, 'open').mockImplementation(() => null);
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  });

  it('is locked with a countdown before the first threshold', () => {
    const { sh, q } = setup(0);
    render(<TutorPanel sheet={sh} question={q} activeSec={240} />);
    expect(screen.getByText(/Unlocks in 6:00/)).toBeTruthy();
    expect(screen.queryByText('Copy and open ChatGPT')).toBeNull();
  });

  it('override needs confirmation', () => {
    const { sh, q } = setup(0);
    render(<TutorPanel sheet={sh} question={q} activeSec={0} />);
    fireEvent.click(screen.getByText('Unlock now'));
    expect(screen.queryByText('Copy and open ChatGPT')).toBeNull();
    fireEvent.click(screen.getAllByText('Unlock now')[0]);
    expect(screen.getByText(/Copy and open ChatGPT/)).toBeTruthy();
  });

  it('copies the exact prompt, opens ChatGPT and records only level and time', async () => {
    const { sh, q } = setup(0);
    render(<TutorPanel sheet={sh} question={q} activeSec={700} selectedText="Prove that H is normal." />);
    fireEvent.change(screen.getByPlaceholderText(/What you tried/), { target: { value: 'Tried cosets' } });
    const shown = screen.getByLabelText('Prompt preview').textContent!;
    expect(shown).toContain('Prove that H is normal.');
    expect(shown).toContain('Tried cosets');
    await act(async () => {
      fireEvent.click(screen.getByText(/Copy and open ChatGPT/));
    });
    expect((navigator.clipboard.writeText as any).mock.calls[0][0]).toBe(shown);
    expect(window.open).toHaveBeenCalledWith('https://chatgpt.com/', '_blank', 'noopener,noreferrer');
    expect(screen.getByText(/Prompt copied, paste it into ChatGPT/)).toBeTruthy();
    const hints = getState().sheets.find((x) => x.id === sh.id)!.questions![0].hints!;
    expect(hints).toHaveLength(1);
    expect(hints[0].level).toBe(1);
    expect(Object.keys(hints[0]).sort()).toEqual(['at', 'level']);
  });

  it('saves a hint to the question', () => {
    const { sh, q } = setup(0);
    render(<TutorPanel sheet={sh} question={q} activeSec={0} />);
    fireEvent.change(screen.getByLabelText('Save a hint'), { target: { value: 'Use the index-2 coset trick' } });
    fireEvent.click(screen.getByText('Save'));
    expect(getState().sheets.find((x) => x.id === sh.id)!.questions![0].savedHint).toBe('Use the index-2 coset trick');
  });

  it('renders nothing when disabled', () => {
    const { sh, q } = setup(0);
    const p = getState().prefs!;
    mutate((s) => ({ ...s, prefs: { ...p, tutor: { ...p.tutor, enabled: false } } }));
    const { container } = render(<TutorPanel sheet={sh} question={q} activeSec={5000} />);
    expect(container.innerHTML).toBe('');
  });

  it('recordHint appends', () => {
    const { sh } = setup(0);
    recordHint(sh.id, 'q1', 2, '2026-01-01T00:00:00.000Z');
    expect(getState().sheets.find((x) => x.id === sh.id)!.questions![0].hints).toEqual([{ level: 2, at: '2026-01-01T00:00:00.000Z' }]);
  });
});
