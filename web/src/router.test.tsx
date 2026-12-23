// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useRoute, useRouteParam } from './router';

const seen: string[] = [];
function Child() {
  seen.push(`${useRoute()}/${useRouteParam() ?? ''}`);
  return null;
}
function Parent() {
  return useRoute() === 'library' ? <Child /> : null;
}

describe('the address', () => {
  it('reaches every screen at once, through one listener', () => {
    location.hash = '#/library';
    const add = vi.spyOn(window, 'addEventListener');
    const { unmount } = render(<Parent />);
    expect(add.mock.calls.filter(([type]) => type === 'hashchange')).toHaveLength(1);
    act(() => {
      location.hash = '#/sheet/s1';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(seen).not.toContain('library/s1');
    expect(seen).not.toContain('sheet/s1');
    unmount();
    add.mockRestore();
  });
});
