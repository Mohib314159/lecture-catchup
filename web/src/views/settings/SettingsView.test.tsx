// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { AvailabilitySection, PlanSection } from './SettingsView';
import { actions, getState } from '../../state/store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the browser does for each key typed into a box, or for a drag on a bar (no inputType). */
function put(el: HTMLInputElement, value: string, inputType?: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  act(() => void el.dispatchEvent(inputType ? new InputEvent('input', { bubbles: true, inputType }) : new Event('input', { bubbles: true })));
}

it('typing 10 into the most hours does not drag the least down to 1 on the way', () => {
  actions.setSettings({ lectureBand: [180, 240] });
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  act(() => root.render(<PlanSection />));
  const max = el.querySelector<HTMLInputElement>('[aria-label="Lectures maximum hours"]')!;
  put(max, '1', 'insertText');
  put(max, '10', 'insertText');
  act(() => void max.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(getState().settings.lectureBand).toEqual([180, 600]);
  act(() => root.unmount());
});

it("a day's bar can be dragged", () => {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  act(() => root.render(<AvailabilitySection />));
  const bar = el.querySelector<HTMLInputElement>('input[type="range"]')!;
  put(bar, '4.5');
  act(() => void bar.dispatchEvent(new Event('pointerup', { bubbles: true })));
  expect(getState().availability.weekly[1]).toBe(270);
  act(() => root.unmount());
});
