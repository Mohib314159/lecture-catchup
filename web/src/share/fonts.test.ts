// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { loadFonts } from './fonts';

afterEach(() => void Object.defineProperty(document, 'fonts', { configurable: true, value: undefined }));

it('waits for a font whose stylesheet is still on its way', async () => {
  let asked = 0;
  const load = vi.fn(async () => (++asked < 4 ? [] : [{}]));
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
  await loadFonts('proof');
  expect(load.mock.calls.map((c) => (c as unknown[])[0])).toEqual([...Array(4).fill('500 40px "CMU Serif"'), 'italic 500 40px "CMU Serif"', '700 40px "CMU Serif"']);
});
