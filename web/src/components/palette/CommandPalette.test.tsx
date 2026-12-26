import { afterEach, describe, expect, it, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CommandPalette } from './CommandPalette';
import { ui } from '../../lib/ui';
import { actions, getState, mutate } from '../../state/store';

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

  it('reset to sample data needs a second Enter', () => {
    actions.clearAll();
    render(<CommandPalette />);
    act(() => ui.openPalette());
    const input = screen.getByLabelText('Command');
    fireEvent.change(input, { target: { value: 'reset' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(getState().modules.length).toBe(0);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(getState().modules.length).toBeGreaterThan(0);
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
