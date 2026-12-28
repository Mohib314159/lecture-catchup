import { describe, expect, it } from 'vitest';
import { SESSION_PRUNE_MS, WatchTracker, localDate, mergeWatchRecords, type Interval, type TrackedWatchRecord } from '../src/echo/watch-tracker';
import { savedSec } from '../../core/src/saved';

const META = { lessonId: 'L1', url: 'https://echo360.org.uk/lesson/L1/classroom' };
const T0 = new Date(2026, 11, 18, 14, 0, 0).getTime();
const DAY = localDate(T0);

/** One sample a second, as the player does it. */
function play(t: WatchTracker, o: { from: number; wall: number; rate: number; at?: number; known?: Interval[] }): number {
  const at = o.at ?? T0;
  for (let i = 0; i <= o.wall; i++)
    t.sample({ now: at + i * 1000, currentTime: o.from + i * o.rate, duration: 3600, paused: false, playbackRate: o.rate, visible: true }, o.known);
  t.resetAnchor();
  return o.from + o.wall * o.rate;
}
const saved = (r: TrackedWatchRecord) => r.savedByDate?.[DAY] ?? 0;

describe('time saved by speed', () => {
  it('is the recording that went by minus the time it took', () => {
    const t = new WatchTracker({ sessionId: 'a' });
    play(t, { from: 0, wall: 600, rate: 2 });
    const r = t.toRecord(META, T0);
    expect(r.coveredSec).toBeCloseTo(1200, 0);
    expect(saved(r)).toBeCloseTo(600, 0);
  });

  it('is nothing at normal speed or slower, and nothing for a pause', () => {
    const t = new WatchTracker({ sessionId: 'a' });
    const end = play(t, { from: 0, wall: 300, rate: 1 });
    play(t, { from: end, wall: 300, rate: 0.75, at: T0 + 400_000 });
    for (let i = 0; i < 60; i++) t.sample({ now: T0 + 800_000 + i * 1000, currentTime: 700, duration: 3600, paused: true, playbackRate: 2, visible: true });
    expect(t.toRecord(META, T0).savedByDate).toBeUndefined();
  });

  it('never counts a part twice, whether it is watched again now or on another day', () => {
    const t = new WatchTracker({ sessionId: 'a' });
    play(t, { from: 0, wall: 300, rate: 2 });
    play(t, { from: 0, wall: 300, rate: 2, at: T0 + 400_000 });
    const first = t.toRecord(META, T0);
    expect(saved(first)).toBeCloseTo(300, 0);
    expect(first.activeSec).toBeCloseTo(600, 0);

    // The next page load only knows what is stored. Half of this is new.
    const u = new WatchTracker({ sessionId: 'b' });
    play(u, { from: 300, wall: 300, rate: 2, at: T0 + 900_000, known: first.intervals });
    expect(saved(u.toRecord(META, T0))).toBeCloseTo(150, 0);
    expect(saved(mergeWatchRecords(first, u.toRecord(META, T0 + 1_300_000), T0 + 1_300_000))).toBeCloseTo(450, 0);
  });

  it('never calls skipping a saving', () => {
    const t = new WatchTracker({ sessionId: 'a' });
    play(t, { from: 0, wall: 60, rate: 1.5 });
    // Jumped over half an hour, without a reload.
    t.sample({ now: T0 + 61_000, currentTime: 90, duration: 3600, paused: false, playbackRate: 1.5, visible: true });
    t.sample({ now: T0 + 62_000, currentTime: 1890, duration: 3600, paused: false, playbackRate: 1.5, visible: true });
    play(t, { from: 1890, wall: 60, rate: 1.5, at: T0 + 63_000 });
    expect(saved(t.toRecord(META, T0))).toBeCloseTo(60, 0);
  });

  it('a change of speed counts at the slower of the two', () => {
    const t = new WatchTracker({ sessionId: 'a' });
    t.sample({ now: T0, currentTime: 0, duration: 3600, paused: false, playbackRate: 1, visible: true });
    t.sample({ now: T0 + 1000, currentTime: 1.5, duration: 3600, paused: false, playbackRate: 2, visible: true });
    expect(t.toRecord(META, T0).savedByDate).toBeUndefined();
  });

  it('survives saving twice, two tabs, and the tidy-up of old sessions', () => {
    const a = new WatchTracker({ sessionId: 'a' });
    play(a, { from: 0, wall: 300, rate: 2 });
    const b = new WatchTracker({ sessionId: 'b' });
    play(b, { from: 1000, wall: 100, rate: 2 });
    const [ra, rb] = [a.toRecord(META, T0), b.toRecord(META, T0)];
    let r = mergeWatchRecords(undefined, ra, T0);
    r = mergeWatchRecords(r, ra, T0);
    r = mergeWatchRecords(r, rb, T0);
    expect(saved(r)).toBeCloseTo(400, 0);
    const later = T0 + SESSION_PRUNE_MS + 600_000;
    const folded = mergeWatchRecords(r, rb, later);
    expect(folded.sessions).toEqual({});
    expect(saved(folded)).toBeCloseTo(400, 0);
    expect(saved(mergeWatchRecords(folded, ra, later))).toBeCloseTo(400, 0);
    expect(savedSec(folded)).toBeCloseTo(400, 0);
  });

  it('leaves records from before it was measured alone', () => {
    const old = { ...META, coveredSec: 1200, maxPositionSec: 1200, activeSec: 700, intervals: [[0, 1200]] as Interval[], lastSpeed: 2, completed: false, activeByDate: { [DAY]: 700 }, firstSeenAt: '', updatedAt: '' };
    const t = new WatchTracker({ sessionId: 'a' });
    play(t, { from: 1200, wall: 100, rate: 2, known: old.intervals });
    const r = mergeWatchRecords(old, t.toRecord(META, T0), T0);
    expect(saved(r)).toBeCloseTo(100, 0);
    // 500 seconds are plain from the old numbers alone, the new part is measured.
    expect(savedSec(r)).toBeCloseTo(600, 0);
  });
});
