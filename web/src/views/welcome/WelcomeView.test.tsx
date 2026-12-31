// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import WelcomeView from './WelcomeView';
import { actions, getState } from '../../state/store';
import { migrateState, sampleState, today } from '@core';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

function open(path = '#/welcome') {
  location.hash = path;
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  act(() => root.render(<WelcomeView />));
  const press = async (label: string) => {
    const b = [...el.querySelectorAll('button')].find((x) => x.textContent === label || x.getAttribute('aria-label') === label);
    act(() => b!.click());
    await tick();
  };
  const close = () => {
    act(() => root.unmount());
    el.remove();
  };
  return { el, press, close, title: () => el.querySelector('h2')!.textContent };
}

describe('first screens', () => {
  it('picks a look, checks modules, sets hours and ends on Today with the tour', async () => {
    localStorage.clear();
    actions.addModule({ name: 'Algebra', color: '#888', speed: 2, moodleCourseId: 5 } as never);
    const v = open();
    expect(v.title()).toBe('Pick your look');
    act(() => [...v.el.querySelectorAll<HTMLElement>('[role="radio"]')].find((x) => x.textContent!.startsWith('Original'))!.click());
    expect(getState().prefs?.appearance?.look).toBe('classic');
    await v.press('Looks good');
    expect(v.title()).toBe('Connect your uni');
    await v.press('Next');
    expect(v.title()).toBe('Are these yours?');
    await v.press('Hide Algebra');
    expect(getState().modules[0].archived).toBe(true);
    expect(v.title()).toBe('Your modules');
    await v.press('Put back');
    expect(getState().modules[0].archived).toBe(false);
    await v.press('All mine');
    const before = getState();
    await v.press('More: Catch up in');
    expect(getState().settings.targetWeeks).toBe(before.settings.targetWeeks + 1);
    await v.press('Less: Weekends');
    const w = getState().availability.weekly;
    expect(w[0]).toBe(w[6]);
    expect(w.slice(1, 6)).toEqual(before.availability.weekly.slice(1, 6));
    await v.press('Show me round');
    expect(location.hash).toBe('#/today');
    expect(localStorage.getItem('lc:welcomeSeen')).toBe('1');
    v.close();
  });

  it('does not ask whether a module you typed in is yours', async () => {
    actions.clearAll();
    actions.addModule({ name: 'Reading the Past', color: '#888', priority: 2, playbackSpeed: 2, overhead: 0.35 });
    const v = open('#/welcome/3');
    expect(v.title()).toBe('Your modules');
    expect(v.el.textContent).not.toMatch(/Not mine|All mine/);
    await v.press('Take out Reading the Past');
    expect(getState().modules[0].archived).toBe(true);
    await v.press('Put back');
    await v.press('Next');
    expect(location.hash).toBe('#/welcome/4');
    v.close();
  });

  it('can be skipped from the first screen', async () => {
    const v = open();
    await v.press('Skip all this');
    expect(location.hash).toBe('#/today');
    v.close();
  });

  it('answers with a finish date, and says when the target is out of reach', async () => {
    const s = migrateState(sampleState());
    actions.importJSON(JSON.stringify({ ...s, isSample: false, settings: { ...s.settings, startDate: today(), targetWeeks: 12 }, availability: { weekly: [900, 900, 900, 900, 900, 900, 900], overrides: {} } }));
    const v = open('#/welcome/4');
    await tick();
    expect(v.title()).toMatch(/^Caught up by /);
    expect(v.el.textContent).toMatch(/\d+h left/);
    expect(v.el.textContent).not.toContain('more a day');
    act(() => void actions.importJSON(JSON.stringify({ ...getState(), availability: { weekly: [5, 5, 5, 5, 5, 5, 5], overrides: {} } })));
    await tick();
    expect(v.el.textContent).toMatch(/more a day would make it|Add some hours/);
    v.close();
  });
});
