// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it } from 'vitest';
import { Modal } from './Modal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => {
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
});

it('Tab goes round inside the dialog, both ways', async () => {
  document.body.innerHTML = '<button id="behind">Behind</button><div id="r"></div>';
  const root = createRoot(document.getElementById('r')!);
  act(() =>
    root.render(
      <Modal open onClose={() => undefined} title="Test">
        <button id="one">One</button>
        <button id="two">Two</button>
      </Modal>,
    ),
  );
  const tab = (shiftKey = false) => {
    const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    act(() => void document.activeElement!.dispatchEvent(e));
    return e.defaultPrevented;
  };
  document.getElementById('two')!.focus();
  expect(tab()).toBe(true);
  expect(document.activeElement!.closest('[aria-modal="true"]')).not.toBeNull();
  expect(tab(true)).toBe(true);
  expect(document.activeElement!.id).toBe('two');
  expect(tab(true)).toBe(false);
  act(() => root.unmount());
});
