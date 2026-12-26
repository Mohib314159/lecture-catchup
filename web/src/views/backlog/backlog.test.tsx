// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it } from 'vitest';
import BacklogView from './BacklogView';
import { ToastHost } from '../../components/shell/ToastHost';
import { actions, getState } from '../../state/store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tick = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

let a = '';
let b = '';
async function open(hash = '#/backlog') {
  location.hash = hash;
  document.body.innerHTML = '<div id="r"></div>';
  const root = createRoot(document.getElementById('r')!);
  act(() => root.render(<><BacklogView /><ToastHost /></>));
  await tick();
  return () => act(() => root.unmount());
}
const q = (s: string) => document.querySelector<HTMLElement>(s)!;
const heading = () => [...document.querySelectorAll('h2')].map((h) => h.textContent);

beforeEach(() => {
  actions.clearAll();
  a = actions.addModule({ name: 'Social Psychology', color: '#888', priority: 2, playbackSpeed: 2, overhead: 0.3 });
  b = actions.addModule({ name: 'Statistics', color: '#999', priority: 2, playbackSpeed: 2, overhead: 0.3 });
  actions.addLectures(a, 3, 50);
  actions.addLectures(b, 2, 50);
});

describe('Backlog', () => {
  it('opens on the module it was asked for, then drops it from the address', async () => {
    const close = await open(`#/backlog/${b}`);
    expect(heading()).toContain('Statistics');
    expect(location.hash).toBe('#/backlog');
    close();
  });

  it('keeps the keyboard on the list after a tick, and offers Undo', async () => {
    const close = await open();
    const box = q('[aria-label="Lecture 1 done"]');
    box.focus();
    act(() => box.click());
    await tick();
    expect(getState().lectures.find((l) => l.moduleId === a && l.index === 1)!.done).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Lecture 2 done');
    act(() => [...document.querySelectorAll('button')].find((x) => x.textContent === 'Undo')!.click());
    expect(getState().lectures.find((l) => l.moduleId === a && l.index === 1)!.done).toBe(false);
    close();
  });

  it('gives the keyboard its place back when a row menu closes', async () => {
    const close = await open();
    const more = q('[aria-label$="more actions"]');
    more.focus();
    act(() => more.click());
    await tick();
    expect(document.activeElement?.getAttribute('role')).toBe('menuitem');
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.activeElement).toBe(more);
    close();
  });
});
