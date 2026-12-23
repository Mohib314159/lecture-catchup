// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import WelcomeView from './WelcomeView';
import { actions, getState } from '../../state/store';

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
