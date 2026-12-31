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

  it('lets a module that was typed in be filled in where it is empty', async () => {
    actions.clearAll();
    const id = actions.addModule({ name: 'Reading the Past', color: '#888', priority: 2, playbackSpeed: 2, overhead: 0.35 });
    const close = await open();
    expect(document.body.textContent).toContain('Nothing added yet');
    expect(document.body.textContent).not.toMatch(/Done0\/0|0h left|Echo360 recordings/);
    const type = (label: string, v: string) => {
      const el = q(`[aria-label="${label}"]`) as HTMLInputElement;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const press = (label: string) => act(() => [...document.querySelectorAll('button')].find((x) => x.textContent!.trim() === label)!.click());
    type('How many lectures', '12');
    type('Minutes each', '50');
    press('Add lectures');
    await tick();
    expect(getState().lectures.map((l) => [l.moduleId, l.durationMin])).toEqual(Array(12).fill([id, 50]));
    // An essay counts as much as a worksheet, and there is no recording to play or to wait for.
    press('Add one');
    type('What it is', 'Essay 1');
    press('Add it');
    await tick();
    expect(getState().sheets.map((x) => x.title)).toEqual(['Essay 1']);
    expect(document.body.textContent).not.toMatch(/no recording link yet|Problem sheets/);
    expect(q('[aria-label="Lecture 1 has no recording link"]')).toBeNull();
    close();
  });

  it('asks for the number of lectures while the module is being added', async () => {
    actions.clearAll();
    actions.addModule({ name: 'First', color: '#888', priority: 2, playbackSpeed: 2, overhead: 0.35 });
    const close = await open();
    act(() => q('[aria-label="More options"]').click());
    await tick();
    act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === 'Add module manually')!.click());
    await tick();
    const box = (label: string) => [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.textContent!.startsWith(label))!.querySelector('input')!;
    const type = (label: string, v: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(label), v);
        box(label).dispatchEvent(new Event('input', { bubbles: true }));
      });
    type('Name', 'Empire');
    type('Lectures to watch', '18');
    act(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((x) => x.textContent === 'Add module')!.click());
    await tick();
    const id = getState().modules.find((m) => m.name === 'Empire')!.id;
    expect(getState().lectures.filter((l) => l.moduleId === id)).toHaveLength(18);
    close();
  });

  it('says where an archived module went, and brings it back with its ticks', async () => {
    const close = await open();
    const lec = getState().lectures.find((l) => l.moduleId === a)!;
    act(() => q('[aria-label="Lecture 1 done"]').click());
    const press = (label: string) => act(() => [...document.querySelectorAll('button')].find((x) => x.textContent!.trim().startsWith(label))!.click());
    press('Module settings');
    press('Archive module');
    await tick();
    expect(document.body.textContent).toContain('Social Psychology is archived and out of your plan');
    expect(heading()).not.toContain('Social Psychology');
    press('Archived');
    act(() => q('[aria-label="Bring back Social Psychology"]').click());
    await tick();
    expect(getState().modules.find((m) => m.id === a)!.archived).toBe(false);
    expect(heading()).toContain('Social Psychology');
    expect(getState().lectures.find((l) => l.id === lec.id)!.done).toBe(true);
    close();
  });

  it('has a way back when every module is archived', async () => {
    actions.updateModule(a, { archived: true });
    actions.updateModule(b, { archived: true });
    const close = await open();
    expect(document.body.textContent).toContain('2 out of your plan');
    close();
  });

  it('does not say that deleting a connected module is for good', async () => {
    actions.updateModule(a, { moodleCourseId: 7 });
    const close = await open();
    const press = (label: string) => act(() => [...document.querySelectorAll('button')].find((x) => x.textContent!.trim().startsWith(label))!.click());
    if (!document.body.textContent!.includes('Delete module')) press('Module settings');
    press('Delete module');
    await tick();
    expect(q('[role="dialog"]').textContent).toMatch(/What you have done is kept/);
    expect(q('[role="dialog"]').textContent).not.toMatch(/undone/);
    close();
  });
});
