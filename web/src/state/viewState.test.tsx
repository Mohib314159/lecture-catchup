// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { navigate } from '../router';
import { bootViewState, closeToPrevious, insertTodayBelow, leaveSheetScreen, sheetOrigin, takeScrollRestore, useViewState } from './viewState';

const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));
const go = async (...args: Parameters<typeof navigate>) => {
  navigate(...args);
  await tick();
};
const back = async () => {
  leaveSheetScreen();
  await tick();
};
const scrolledTo = (y: number) => Object.defineProperty(window, 'scrollY', { value: y, configurable: true });

beforeEach(async () => {
  history.replaceState(null, '', '#/today');
  sessionStorage.clear();
  bootViewState();
  scrolledTo(0);
  await tick();
});
afterEach(cleanup);

describe('coming back to a screen', () => {
  it('restores filters and scroll after Back from a sheet, not after a fresh navigation', async () => {
    await go('library');
    const first = renderHook(() => useViewState('t.filter', ''));
    act(() => first.result.current[1]('eigen'));
    scrolledTo(420);
    await go('sheet', 's1');
    first.unmount();
    scrolledTo(0);
    expect(sheetOrigin()).toBe('library');

    await back();
    expect(location.hash).toBe('#/library');
    expect(takeScrollRestore()).toBe(420);
    const again = renderHook(() => useViewState('t.filter', ''));
    expect(again.result.current[0]).toBe('eigen');
    again.unmount();

    // The copy is used once: reopening that part of the screen starts fresh.
    expect(renderHook(() => useViewState('t.filter', '')).result.current[0]).toBe('');

    await go('today');
    await go('library');
    expect(takeScrollRestore()).toBeNull();
    expect(renderHook(() => useViewState('t.filter', '')).result.current[0]).toBe('');
  });

  it('keeps them across a reload on the sheet', async () => {
    await go('backlog');
    const view = renderHook(() => useViewState('t.module', 'm1'));
    act(() => view.result.current[1]('m3'));
    scrolledTo(200);
    await go('sheet', 's1');
    view.unmount();
    bootViewState(); // the page loads again on the same history entry
    expect(sheetOrigin()).toBe('backlog');
    await back();
    expect(location.hash).toBe('#/backlog');
    expect(takeScrollRestore()).toBe(200);
    expect(renderHook(() => useViewState('t.module', 'm1')).result.current[0]).toBe('m3');
  });

  it('keeps the first origin from sheet to sheet, without stacking sheets', async () => {
    await go('revisit');
    await go('sheet', 's1');
    const length = history.length;
    await go('sheet', 's2');
    await go('sheet', 's3');
    expect(history.length).toBe(length);
    expect(sheetOrigin()).toBe('revisit');
    await back();
    expect(location.hash).toBe('#/revisit');
  });

  it('sends a sheet opened directly to Today', async () => {
    history.replaceState(null, '', '#/sheet/s1');
    bootViewState();
    expect(sheetOrigin()).toBe('today');
    await back();
    expect(location.hash).toBe('#/today');
  });

  it('sends a sheet asked for by the lecture player to Today', async () => {
    await go('insights');
    insertTodayBelow();
    await go('sheet', 's1');
    expect(sheetOrigin()).toBe('today');
    await back();
    expect(location.hash).toBe('#/today');
  });

  it('closes a library PDF back to the screen that opened it', async () => {
    await go('search', undefined, { q: 'rank' });
    await go('library', 'r1', { page: '3' });
    let fellBack = false;
    closeToPrevious(() => (fellBack = true));
    await tick();
    expect(location.hash).toBe('#/search?q=rank');
    expect(fellBack).toBe(false);

    history.replaceState(null, '', '#/library/r1');
    bootViewState();
    closeToPrevious(() => (fellBack = true));
    expect(fellBack).toBe(true);
  });
});
