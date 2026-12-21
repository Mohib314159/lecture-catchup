import { beforeEach, describe, expect, it } from 'vitest';
import type { ProblemSheet } from '@core';
import { getSheetOpenMode, nextOpenSheet, rowTarget, setSheetOpenMode } from './libraryOpen';

const sh = (p: Partial<ProblemSheet> & { id: string; title: string }): ProblemSheet =>
  ({ moduleId: 'm1', estMin: 60, progress: 0, done: false, source: 'manual', ...p }) as ProblemSheet;

describe('library sheet opening', () => {
  beforeEach(() => setSheetOpenMode('workspace'));

  it('routes linked problem sheets to the workspace and everything else to the viewer', () => {
    expect(rowTarget({ kind: 'sheet' }, { id: 's1' }, getSheetOpenMode())).toEqual({ to: 'sheet', sheetId: 's1' });
    expect(rowTarget({ kind: 'sheet' }, undefined, 'workspace')).toEqual({ to: 'viewer' });
    expect(rowTarget({ kind: 'notes' }, { id: 's1' }, 'workspace')).toEqual({ to: 'viewer' });
  });

  it('the setting flips it', () => {
    setSheetOpenMode('viewer');
    expect(getSheetOpenMode()).toBe('viewer');
    expect(rowTarget({ kind: 'sheet' }, { id: 's1' }, getSheetOpenMode())).toEqual({ to: 'viewer' });
    expect(JSON.parse(localStorage.getItem('catchup.libraryOpen')!)).toEqual({ sheets: 'viewer' });
  });

  it('picks the next open sheet by afterLecture then title', () => {
    const all = [
      sh({ id: 'a', title: 'Assignment 10', afterLecture: 3 }),
      sh({ id: 'b', title: 'Assignment 2', afterLecture: 3 }),
      sh({ id: 'c', title: 'Assignment 1', afterLecture: 5 }),
      sh({ id: 'd', title: 'Done', afterLecture: 1, done: true }),
      sh({ id: 'e', title: 'Sample', afterLecture: 0, sample: true }),
      sh({ id: 'f', title: 'Other module', moduleId: 'm2', afterLecture: 0 }),
    ];
    expect(nextOpenSheet(all, 'm1')?.id).toBe('b');
    expect(nextOpenSheet(all, 'm1', 'b')?.id).toBe('a');
    expect(nextOpenSheet(all, 'm2', 'f')).toBeUndefined();
    expect(nextOpenSheet(all, undefined)).toBeUndefined();
  });
});
