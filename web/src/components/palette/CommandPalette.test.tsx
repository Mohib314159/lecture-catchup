import { afterEach, describe, expect, it, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CommandPalette } from './CommandPalette';
import { ui } from '../../lib/ui';
import { actions, getState, mutate } from '../../state/store';
import * as backup from '../../state/backup';
import * as toasts from '../../lib/toast';

describe('CommandPalette', () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    actions.resetToSample();
    location.hash = '';
    act(() => ui.close());
  });

  it('opens, filters and runs a navigation command', () => {
    render(<CommandPalette />);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => ui.openPalette());
    const input = screen.getByLabelText('Command');
    fireEvent.change(input, { target: { value: 'go plan' } });
    expect(screen.getByRole('option', { selected: true }).textContent).toContain('Go to Plan');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(location.hash).toBe('#/plan');
    expect(ui.open).toBeNull();
  });

  it('adds lectures through the inline form', () => {
    render(<CommandPalette />);
    act(() => ui.openPalette());
    const mod = getState().modules[0];
    const before = getState().lectures.filter((l) => l.moduleId === mod.id).length;
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: `add lectures ${mod.name}` } });
    fireEvent.keyDown(screen.getByLabelText('Command'), { key: 'Enter' });
    fireEvent.change(screen.getByLabelText('Number of lectures'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Minutes per lecture'), { target: { value: '45' } });
    fireEvent.keyDown(screen.getByLabelText('Minutes per lecture'), { key: 'Enter' });
    const after = getState().lectures.filter((l) => l.moduleId === mod.id);
    expect(after.length).toBe(before + 3);
    expect(after[after.length - 1].durationMin).toBe(45);
  });

  it('reset to sample data needs a second Enter', async () => {
    actions.clearAll();
    render(<CommandPalette />);
    act(() => ui.openPalette());
    const input = screen.getByLabelText('Command');
    fireEvent.change(input, { target: { value: 'reset' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(getState().modules.length).toBe(0);
    fireEvent.keyDown(input, { key: 'Enter' });
    // A backup is stored first, so the reset follows a moment later.
    await vi.waitFor(() => expect(getState().modules.length).toBeGreaterThan(0));
  });

  it('does not say the sample was loaded when no backup could be stored', async () => {
    vi.spyOn(backup, 'withBackup').mockResolvedValue(false);
    const said = vi.spyOn(toasts, 'toast');
    render(<CommandPalette />);
    act(() => ui.openPalette());
    const input = screen.getByLabelText('Command');
    fireEvent.change(input, { target: { value: 'reset' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await act(async () => undefined);
    expect(backup.withBackup).toHaveBeenCalledOnce();
    expect(said).not.toHaveBeenCalledWith('Sample data loaded');
    vi.restoreAllMocks();
  });

  it('finds dark and light, only for the looks that have them', () => {
    const type = (value: string) => {
      act(() => ui.openPalette());
      fireEvent.change(screen.getByLabelText('Command'), { target: { value } });
    };
    const look = (l: 'band' | 'pad' | 'proof' | 'classic') => act(() => mutate((s) => ({ ...s, prefs: { ...s.prefs!, appearance: { ...s.prefs?.appearance, palette: 'stone', look: l } } })));
    render(<CommandPalette />);
    for (const l of ['band', 'classic'] as const) {
      look(l);
      type('dark');
      expect(screen.queryByText('Switch to dark')).toBeNull();
    }
    for (const l of ['pad', 'proof'] as const) {
      look(l);
      type('dark');
      expect(screen.getByRole('option', { selected: true }).textContent).toContain('Switch to dark');
      fireEvent.keyDown(screen.getByLabelText('Command'), { key: 'Enter' });
      expect(getState().prefs?.appearance).toMatchObject({ look: l, palette: 'stone', shade: 'dark' });
      type('light');
      expect(screen.getByRole('option', { selected: true }).textContent).toContain('Switch to light');
      fireEvent.keyDown(screen.getByLabelText('Command'), { key: 'Enter' });
      expect(getState().prefs?.appearance?.shade).toBe('light');
    }
  });

  it('puts the lecture that was typed above commands that only share some letters', async () => {
    mutate((st) => ({ ...st, lectures: st.lectures.map((l, i) => (i === 0 ? { ...l, title: 'Sleep' } : l)) }));
    render(<CommandPalette />);
    act(() => ui.openPalette());
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'sleep' } });
    await waitFor(() => expect(screen.getByRole('option', { selected: true }).textContent).toContain('Sleep'));
    expect(screen.getByRole('option', { selected: true }).textContent).not.toContain('Search everything');
  });
});
