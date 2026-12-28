import { describe, expect, it } from 'vitest';
import { savedMinutes, savedSec } from '../src/saved';
import type { EchoWatchRecord } from '../src/types';

const rec = (o: Partial<EchoWatchRecord>): EchoWatchRecord => ({
  lessonId: 'l', url: '', coveredSec: 0, maxPositionSec: 0, activeSec: 0, intervals: [], lastSpeed: 1, completed: false, activeByDate: {}, firstSeenAt: '', updatedAt: '', ...o,
});

describe('savedSec', () => {
  it('adds up what was measured, for the days asked for', () => {
    const r = rec({ savedByDate: { '2026-12-01': 100, '2026-12-08': 50 }, coveredSec: 300, activeByDate: { '2026-12-01': 200, '2026-12-08': 100 }, lastSpeed: 2 });
    expect(savedSec(r)).toBe(150);
    expect(savedSec(r, '2026-12-02')).toBe(50);
    expect(savedSec(r, undefined, '2026-12-01')).toBe(100);
    expect(savedSec(r, '2027-01-01')).toBe(0);
  });

  it('says less than was saved, never more, when it was not measured', () => {
    // An hour at 2x takes half an hour. Ten minutes of pausing hides ten minutes of what was saved.
    const r = rec({ coveredSec: 3600, lastSpeed: 2, activeByDate: { '2026-11-02': 1200, '2026-11-09': 1200 } });
    expect(savedSec(r)).toBe(1200);
    expect(savedSec(r, '2026-11-09', '2026-11-09')).toBe(600);
  });

  it('claims nothing it cannot back', () => {
    // More recording than its speed could cover in that time: some of the time spent was never noticed.
    expect(savedSec(rec({ coveredSec: 3600, lastSpeed: 1.25, activeByDate: { '2026-11-02': 60 } }))).toBeCloseTo(720);
    expect(savedSec(rec({ coveredSec: 3600, lastSpeed: 1, activeByDate: { '2026-11-02': 1800 } }))).toBe(0);
    expect(savedSec(rec({ coveredSec: 600, lastSpeed: 2, activeByDate: { '2026-11-02': 5000 } }))).toBe(0);
    expect(savedSec(rec({ coveredSec: 600, lastSpeed: 2 }))).toBe(0);
    expect(savedSec(undefined)).toBe(0);
    expect(savedSec(rec({ savedByDate: { a: -5, b: NaN } as never }))).toBe(0);
  });

  it('is null without records, so nobody is shown a zero that means "not known"', () => {
    expect(savedMinutes(undefined)).toBeNull();
    expect(savedMinutes({ a: rec({ savedByDate: { '2026-12-01': 90 } }), b: rec({ savedByDate: { '2026-12-01': 30 } }) })).toBe(2);
  });
});
