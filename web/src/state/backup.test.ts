// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateState, sampleState, sampleStateWithHistory, SCHEMA_VERSION, STORAGE_KEYS, type AppState } from '@core';
import { MAX_BACKUPS } from '@core/backup';

let current: AppState;
const importJSON = vi.fn((json: string) => {
  current = migrateState(JSON.parse(json));
});
vi.mock('./store', () => ({
  isExtension: false,
  getState: () => current,
  actions: { importJSON: (j: string) => importJSON(j) },
}));

import { backupNow, deleteBackup, missingLocalPdfs, restoreBackup, startBackupEffects, withBackup, BACKUP_INTERVAL_MS } from './backup';

const read = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.backups) ?? '[]') as { reason: string; state: AppState; bytes: number }[];
const real = (n = 1): AppState => {
  const s = migrateState(sampleStateWithHistory('2026-12-01'));
  return { ...s, isSample: false, settings: { ...s.settings, targetWeeks: n } };
};

beforeEach(() => {
  localStorage.clear();
  importJSON.mockClear();
  current = real();
});

describe('backupNow', () => {
  it('stores an entry with the required fields', async () => {
    const r = await backupNow('manual');
    expect(r.added).toBe(true);
    const [e] = read();
    expect(e).toMatchObject({ reason: 'manual', schema: SCHEMA_VERSION, appVersion: '0.2.0' });
    expect(e.bytes).toBeGreaterThan(1000);
    expect(e.state).toEqual(current);
  });
  it('skips unchanged content', async () => {
    await backupNow('start');
    const r = await backupNow('interval');
    expect(r).toMatchObject({ added: false, skipped: 'unchanged' });
    expect(read()).toHaveLength(1);
  });
  it('does not back up the untouched sample or an empty app routinely', async () => {
    current = { ...sampleState('2026-12-01'), isSample: true };
    expect((await backupNow('start')).skipped).toBe('sample');
    current = { ...real(), modules: [], lectures: [], sheets: [], sessions: [] };
    expect((await backupNow('interval')).skipped).toBe('empty');
    expect((await backupNow('before-clear')).added).toBe(true);
    expect(read()).toHaveLength(1);
  });
  it('keeps the last 10 and survives concurrent calls', async () => {
    await Promise.all(Array.from({ length: 14 }, (_, i) => backupNow('interval', real(i + 2))));
    expect(read()).toHaveLength(MAX_BACKUPS);
  });
  it('drops the oldest when the browser refuses the write', async () => {
    for (let i = 0; i < 4; i++) await backupNow('interval', real(i + 2));
    const orig = Storage.prototype.setItem;
    let calls = 0;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === STORAGE_KEYS.backups && ++calls <= 2) throw new DOMException('full', 'QuotaExceededError');
      return orig.call(this, k, v);
    });
    const r = await backupNow('manual', real(99));
    spy.mockRestore();
    expect(r.added).toBe(true);
    expect(read()).toHaveLength(3);
    expect(read()[0].state.settings.targetWeeks).toBe(99);
  });
  it('never throws when storage is unusable', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const r = await backupNow('manual');
    spy.mockRestore();
    expect(r).toMatchObject({ added: false, skipped: 'error' });
  });
});

describe('withBackup', () => {
  it('captures the state before fn changes it, and returns fn result', async () => {
    const before = current;
    const out = withBackup('before-clear', () => {
      current = { ...current, lectures: [], modules: [] };
      return 7;
    });
    expect(out).toBe(7);
    await backupNow('manual', current); // flush the queue
    const list = read();
    const b = list.find((x) => x.reason === 'before-clear')!;
    expect(b.state).toEqual(before);
  });
});

describe('restoreBackup', () => {
  it('backs up the current data, then replaces it with the backup', async () => {
    const old = real(3);
    current = old;
    await backupNow('manual');
    const entry = read()[0] as never;
    current = real(8);
    restoreBackup(entry);
    expect(importJSON).toHaveBeenCalledTimes(1);
    expect(current).toEqual(migrateState(old));
    await backupNow('manual', current);
    const reasons = read().map((b) => b.reason);
    expect(reasons).toContain('before-restore');
    expect(read().find((b) => b.reason === 'before-restore')!.state.settings.targetWeeks).toBe(8);
  });
  it('deleteBackup removes one entry', async () => {
    await backupNow('manual');
    const id = (read()[0] as unknown as { id: string }).id;
    await deleteBackup(id);
    expect(read()).toHaveLength(0);
  });
});

describe('startBackupEffects', () => {
  it('backs up shortly after start and every 6 hours, and cleans up', async () => {
    vi.useFakeTimers();
    const stop = startBackupEffects();
    await vi.advanceTimersByTimeAsync(5000);
    expect(read()).toHaveLength(1);
    current = real(5);
    await vi.advanceTimersByTimeAsync(BACKUP_INTERVAL_MS);
    expect(read()).toHaveLength(2);
    stop();
    current = real(6);
    await vi.advanceTimersByTimeAsync(BACKUP_INTERVAL_MS * 2);
    expect(read()).toHaveLength(2);
    vi.useRealTimers();
  });
});

describe('missingLocalPdfs', () => {
  const r = (id: string, title: string, extra = {}) => ({ id, title, ...extra });
  const library = {
    resources: {
      'local:a': r('local:a', 'B sheet'),
      'local:b': r('local:b', 'Already here'),
      'local:c': r('local:c', 'Old name'),
      'local:d': r('local:d', 'Hidden'),
      'local:e': r('local:e', 'Removed', { removed: true }),
      'moodle:1': r('moodle:1', 'From Moodle'),
    },
  } as never;

  it('lists hand-added PDFs not in this browser, using your titles', () => {
    const state = { ...current, resourceEdits: { 'local:c': { title: 'A notes' }, 'local:d': { hidden: true } } };
    expect(missingLocalPdfs(library, state, new Set(['local:b']))).toEqual(['A notes', 'B sheet']);
    expect(missingLocalPdfs(undefined, state, new Set())).toEqual([]);
  });
});
