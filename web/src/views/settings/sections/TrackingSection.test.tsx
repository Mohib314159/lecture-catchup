// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { prefsOf } from '@core';
import TrackingSection from './TrackingSection';
import { actions, getState, mutate } from '../../../state/store';

const tracking = () => prefsOf(getState()).tracking;

beforeEach(() => {
  localStorage.clear();
  actions.resetToSample();
});
afterEach(cleanup);

describe('Lecture tracking settings: intro and outro', () => {
  it('switches the intro between skipping, a button and off', () => {
    render(<TrackingSection />);
    fireEvent.click(screen.getByText('Show a button'));
    expect(tracking().introMode).toBe('button');
    fireEvent.click(screen.getByText('Skip it'));
    expect(tracking()).toMatchObject({ introMode: 'auto', skipIntroMin: 5 });
  });

  it('turning the intro on from the old "0 minutes" setting gives it a length again', () => {
    mutate((s) => ({ ...s, prefs: { ...prefsOf(s), tracking: { ...prefsOf(s).tracking, skipIntroMin: 0, introMode: undefined } } }));
    render(<TrackingSection />);
    fireEvent.click(screen.getByText('Show a button'));
    expect(tracking()).toMatchObject({ introMode: 'button', skipIntroMin: 5 });
  });

  it('has no outro, no jump to the next lecture and no minutes on the dot until they are switched on', () => {
    render(<TrackingSection />);
    expect(tracking().finalWindowMin).toBe(0);
    const row = (label: string) => screen.getByText(label).parentElement!.parentElement!;
    const chosen = (label: string) => Array.from(row(label).querySelectorAll('[aria-selected="true"]')).map((x) => x.textContent);
    expect(chosen('Outro length')).toEqual(['Off']);
    expect(chosen('Go to the next lecture automatically')).toEqual(['Off']);
    expect(chosen('Minutes left on the lecture dot')).toEqual(['Off']);
    expect(screen.queryByText('Offer Mark complete in the outro')).toBeNull();
    fireEvent.click(Array.from(row('Outro length').querySelectorAll('button')).find((b) => b.textContent === '5 min')!);
    fireEvent.click(Array.from(row('Minutes left on the lecture dot').querySelectorAll('button')).find((b) => b.textContent === 'On')!);
    expect(tracking()).toMatchObject({ finalWindowMin: 5, minutesOnDot: true });
    expect(screen.getByText('Offer Mark complete in the outro')).toBeTruthy();
  });

  it('sets and clears one module\'s intro and outro', () => {
    const m = getState().modules[0];
    render(<TrackingSection />);
    const intro = screen.getByLabelText(`Intro length for ${m.name}`);
    fireEvent.change(intro, { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText(`Outro length for ${m.name}`), { target: { value: '2' } });
    expect(tracking().moduleOverrides).toEqual({ [m.id]: { introMin: 8, outroMin: 2 } });
    fireEvent.change(intro, { target: { value: '' } });
    expect(tracking().moduleOverrides).toEqual({ [m.id]: { outroMin: 2 } });
    fireEvent.change(screen.getByLabelText(`Outro length for ${m.name}`), { target: { value: '' } });
    expect(tracking().moduleOverrides).toEqual({});
  });
});
