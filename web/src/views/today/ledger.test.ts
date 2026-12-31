// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const KEY = 'lc:today-ledger';
const DAY = '2026-12-31';
const entry = (at: number) => ({ kind: 'sheet' as const, refId: `s${at}`, moduleId: 'm', title: 'Sheet', minutes: 30, fraction: 0.5, isPartial: true, completedItem: false, prev: 0, at });
const openWindow = async () => {
  vi.resetModules();
  return (await import('./ledger')).ledger;
};
/** The browser tells every window but the one that wrote it. */
const told = () => window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: localStorage.getItem(KEY) }));

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

it("what was ticked in one window is on the other's list, and is not lost when that one ticks something", async () => {
  const a = await openWindow();
  const b = await openWindow();
  a.add(DAY, entry(1));
  told();
  expect(b.entries(DAY).map((e) => e.at)).toEqual([1]);
  b.add(DAY, entry(2));
  told();
  expect(a.entries(DAY).map((e) => e.at)).toEqual([1, 2]);
});
