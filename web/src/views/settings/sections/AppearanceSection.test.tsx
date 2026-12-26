// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { prefsOf } from '@core';
import AppearanceSection from './AppearanceSection';
import { actions, getState, mutate } from '../../../state/store';
import type { Look } from '../../../components/shell/appearance';

const saved = () => getState().prefs?.appearance;
const look = (l: Look) => act(() => mutate((s) => ({ ...s, prefs: { ...prefsOf(s), appearance: { look: l, palette: 'stone' } } })));

beforeEach(() => {
  localStorage.clear();
  actions.resetToSample();
});
afterEach(cleanup);

describe('Appearance: light or dark', () => {
  it('the pad and LaTeX start light, and dark is one click', () => {
    look('pad');
    render(<AppearanceSection />);
    const choice = () => within(screen.getByRole('radiogroup', { name: 'Light or dark' }));
    expect(choice().getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    fireEvent.click(choice().getByText('Dark'));
    expect(saved()).toEqual({ look: 'pad', palette: 'stone', shade: 'dark' });
    expect(document.documentElement.dataset.palette).toBe('night');
    expect(choice().getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    fireEvent.click(choice().getByText('Light'));
    expect(saved()?.shade).toBe('light');
  });

  it('the other looks keep their palettes', () => {
    look('band');
    render(<AppearanceSection />);
    expect(screen.queryByRole('radiogroup', { name: 'Light or dark' })).toBeNull();
    expect(within(screen.getByRole('radiogroup', { name: 'Palette' })).getByRole('radio', { checked: true }).textContent).toContain('Stone');
  });
});
