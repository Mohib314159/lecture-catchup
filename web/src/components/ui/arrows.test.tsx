// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { Segmented } from './Segmented';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Pick() {
  const [v, setV] = useState('b');
  return <Segmented value={v} onChange={setV} options={['a', 'b', 'c'].map((x) => ({ value: x, label: x }))} />;
}

it('one Tab stop, arrows move and choose, wrapping round', () => {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  act(() => root.render(<Pick />));
  const stops = () => [...el.querySelectorAll<HTMLElement>('[tabindex="0"]')].map((x) => x.textContent);
  const press = (key: string) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  expect(stops()).toEqual(['b']);
  el.querySelector<HTMLElement>('[tabindex="0"]')!.focus();
  press('ArrowRight');
  expect(stops()).toEqual(['c']);
  expect(document.activeElement!.textContent).toBe('c');
  press('ArrowRight');
  expect(stops()).toEqual(['a']);
  act(() => root.unmount());
});
