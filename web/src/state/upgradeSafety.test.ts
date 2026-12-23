// @vitest-environment jsdom
/** A stored copy that cannot be migrated is never overwritten; an upgrade keeps the original. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState, SCHEMA_VERSION, STORAGE_KEYS } from '@core';
import { addSnapshot, MAX_SNAPSHOTS, SNAPSHOT_KEY, type Snapshot } from './upgradeSafety';

const snapshots = (): Snapshot[] => JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? '[]');

async function boot(raw: string) {
  localStorage.clear();
  localStorage.setItem(STORAGE_KEYS.state, raw);
  vi.resetModules();
  const store = await import('./store');
  const safety = await import('./upgradeSafety');
  return { ...store, safety };
}

beforeEach(() => localStorage.clear());

describe('upgrade safety', () => {
  const damaged = JSON.stringify({ version: 2, modules: [{ name: 'no id' }], lectures: [], sheets: [] });
  const newer = JSON.stringify({ ...emptyState(), version: SCHEMA_VERSION + 1 });

  it.each([
    ['damaged old data', damaged],
    ['data from a newer version', newer],
    ['unparseable text', '{"version":2,"modules":['],
  ])('leaves %s intact when it cannot be migrated, even after changes', async (_n, raw) => {
    const app = await boot(raw);
    expect(app.safety.isSaveBlocked()).toBe(true);
    app.actions.addModule({ name: 'New', colour: '#888' } as never);
    expect(localStorage.getItem(STORAGE_KEYS.state)).toBe(raw);
    expect(snapshots()[0].raw).toBe(raw);
    // An explicit choice by the user may replace it; the original stays in the snapshots.
    app.actions.clearAll();
    expect(localStorage.getItem(STORAGE_KEYS.state)).not.toBe(raw);
    expect(snapshots()[0].raw).toBe(raw);
  });

  it('keeps the original before upgrading', async () => {
    const old = JSON.stringify({ ...emptyState(), version: 2 });
    const app = await boot(old);
    expect(app.safety.isSaveBlocked()).toBe(false);
    expect(app.getState().version).toBe(SCHEMA_VERSION);
    expect(snapshots()).toMatchObject([{ fromSchema: 2, raw: old }]);
  });

  it('takes no snapshot for current data', async () => {
    await boot(JSON.stringify(emptyState()));
    expect(snapshots()).toEqual([]);
  });

  it('bounds snapshots by count and size, keeping the newest', () => {
    let list: Snapshot[] = [];
    for (let i = 0; i < 5; i++) list = addSnapshot(list, { at: `2026-0${i + 1}`, raw: `r${i}` }, 1000);
    expect(list.map((s) => s.raw)).toEqual(['r4', 'r3', 'r2']);
    expect(list).toHaveLength(MAX_SNAPSHOTS);
    expect(addSnapshot(list, { at: 'x', raw: 'y'.repeat(2000) }, 1000)).toHaveLength(1);
  });
});
