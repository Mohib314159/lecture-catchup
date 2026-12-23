// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import WelcomeView from './WelcomeView';
import { actions, getState } from '../../state/store';
import { migrateState, sampleState, today } from '@core';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

describe('welcome steps', () => {
  it('walks all four steps, hides a module and finishes on Today', async () => {
    actions.addModule({ name: 'Algebra', color: '#888', speed: 2 } as never);
    location.hash = '#/welcome';
    const el = document.body.appendChild(document.createElement('div'));
    const root = createRoot(el);
    act(() => root.render(<WelcomeView />));
    const press = async (label: string) => {
      const b = [...el.querySelectorAll('button')].find((x) => x.textContent === label || x.getAttribute('aria-label') === label);
      act(() => b!.click());
      await tick();
    };
    expect(el.textContent).toContain('Connect your university');
    await press('Continue');
    expect(el.textContent).toContain('Check your modules');
    await press('Hide Algebra');
    expect(getState().modules[0].archived).toBe(true);
    await press('Show');
    expect(getState().modules[0].archived).toBe(false);
    await press('Continue');
    expect(el.textContent).toContain('Weekly availability');
    await press('Continue');
    expect(el.textContent).toContain('Your plan for today');
    await press('Go to Today');
    expect(location.hash).toBe('#/today');
    act(() => root.unmount());
  });
});

describe('welcome Today step figures', () => {
  const open = async () => {
    location.hash = '#/welcome/4';
    const el = document.body.appendChild(document.createElement('div'));
    const root = createRoot(el);
    act(() => root.render(<WelcomeView />));
    await tick();
    const text = el.textContent!;
    const figures = el.querySelector('[aria-label="Your backlog"]')?.textContent;
    act(() => root.unmount());
    el.remove();
    return { text, figures };
  };
  const real = (targetWeeks: number) => {
    const s = migrateState(sampleState());
    actions.importJSON(JSON.stringify({ ...s, isSample: false, settings: { ...s.settings, startDate: today(), targetWeeks } }));
  };

  it('shows nothing for sample data', async () => {
    actions.resetToSample();
    expect((await open()).figures).toBeUndefined();
  });

  it('shows what is left, hours and a finish date, and says when the target is out of reach', async () => {
    real(52);
    const fine = await open();
    expect(fine.figures).toMatch(/Left to do\d+ lectures?.*Hours left[\d.]+hExpected finish/);
    expect(fine.text).not.toContain('more a day');
    actions.importJSON(JSON.stringify({ ...getState(), availability: { weekly: [5, 5, 5, 5, 5, 5, 5], overrides: {} } }));
    expect((await open()).text).toMatch(/About .+ more a day would meet /);
  });
});
