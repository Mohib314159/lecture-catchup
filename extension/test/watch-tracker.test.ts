import { describe, expect, it } from 'vitest';
import {
  MAX_SAMPLE_GAP_MS,
  SESSION_PRUNE_MS,
  SESSION_ROTATE_MS,
  MAX_EVENTS,
  PAUSE_ACTIVE_LIMIT_MS,
  WatchTracker,
  addInterval,
  coverageReached,
  mergeEvents,
  recordDone,
  coveredSeconds,
  formatActive,
  isCompleted,
  lessonIdFromUrl,
  localDate,
  mergeWatchRecords,
  sanitizeIntervals,
  sectionIdFromUrl,
  splitByLocalDate,
  statusText,
  type TrackedWatchRecord,
  type WatchMeta,
  type WatchSample,
} from '../src/echo/watch-tracker';
import type { EchoWatchRecord } from '../../core/src/types';

const LESSON = 'G_abc_2026-10-06T10:00:00.000_2026-10-06T11:00:00.000';
const META: WatchMeta = { lessonId: LESSON, url: `https://echo360.org.uk/lesson/${LESSON}/classroom`, title: 'L1' };
const T0 = new Date(2026, 11, 18, 14, 0, 0).getTime();

/**
 * Drives a tracker like the content script does: one sample per `stepMs` of wall
 * time, the video position advancing at `rate` while playing.
 */
class Sim {
  now: number;
  pos = 0;
  paused = true;
  rate = 1;
  visible = true;
  duration = 3600;
  constructor(public t: WatchTracker, start = T0) {
    this.now = start;
  }
  sample(): void {
    const s: WatchSample = {
      now: this.now,
      currentTime: this.pos,
      duration: this.duration,
      paused: this.paused,
      playbackRate: this.rate,
      visible: this.visible,
    };
    this.t.sample(s);
  }
  /** Advance wall time by `sec` seconds, sampling every `stepMs`. */
  run(sec: number, stepMs = 1000): void {
    const steps = Math.round((sec * 1000) / stepMs);
    for (let i = 0; i < steps; i++) {
      this.now += stepMs;
      const end = Number.isFinite(this.duration) ? this.duration : Number.POSITIVE_INFINITY;
      if (!this.paused) this.pos = Math.min(end, this.pos + (stepMs / 1000) * this.rate);
      if (this.pos >= end) this.paused = true;
      this.sample();
    }
  }
  play(): void {
    this.paused = false;
  }
  pause(): void {
    this.paused = true;
  }
  seek(to: number): void {
    this.pos = to;
  }
}

function newSim(session = 'sess-a', start = T0): Sim {
  const sim = new Sim(new WatchTracker({ sessionId: session }), start);
  sim.sample(); // first sample establishes the anchor
  return sim;
}

describe('interval set', () => {
  it('merges overlaps and near-adjacent segments (gap < 1.5 s)', () => {
    let s = addInterval([], 10, 20);
    s = addInterval(s, 15, 30);
    expect(s).toEqual([[10, 30]]);
    s = addInterval(s, 31, 40); // gap 1 s -> joined
    expect(s).toEqual([[10, 40]]);
    s = addInterval(s, 42, 50); // gap 2 s -> separate
    expect(s).toEqual([[10, 40], [42, 50]]);
    s = addInterval(s, 0, 5);
    expect(s).toEqual([[0, 5], [10, 40], [42, 50]]);
    expect(coveredSeconds(s)).toBe(43);
  });

  it('ignores empty, inverted and non-finite segments', () => {
    expect(addInterval([], 5, 5)).toEqual([]);
    expect(addInterval([], 9, 3)).toEqual([]);
    expect(addInterval([], 0, Number.NaN)).toEqual([]);
    expect(addInterval([], 0, Number.POSITIVE_INFINITY)).toEqual([]);
  });

  it('sanitizes untrusted stored intervals', () => {
    expect(sanitizeIntervals('nope')).toEqual([]);
    expect(sanitizeIntervals([[0, 10], ['x', 3], [20, 15], [5, 12], null, [30, 40]])).toEqual([
      [0, 12],
      [30, 40],
    ]);
  });
});

describe('sampling and coverage', () => {
  it('normal playback at 2x covers twice the wall time', () => {
    const sim = newSim();
    sim.rate = 2;
    sim.play();
    sim.run(600); // 10 min wall -> 20 min of recording
    expect(sim.t.coveredSec).toBeCloseTo(1200, 5);
    expect(sim.t.intervals).toEqual([[0, 1200]]);
    expect(sim.t.maxPositionSec).toBeCloseTo(1200, 5);
    expect(sim.t.activeSec).toBeCloseTo(600, 5);
    expect(sim.t.lastSpeed).toBe(2);
  });

  it('seeking forward does not count as watching', () => {
    const sim = newSim();
    sim.play();
    sim.run(60);
    sim.seek(1800);
    sim.run(60);
    // The second containing the seek is dropped: at most 1 s lost per seek.
    expect(sim.t.coveredSec).toBeCloseTo(119, 5);
    expect(sim.t.intervals).toEqual([
      [0, 60],
      [1801, 1860],
    ]);
  });

  it('a small seek just over the tolerance is rejected, normal jitter is accepted', () => {
    const t = new WatchTracker({ sessionId: 's' });
    const base = { duration: 3600, paused: false, playbackRate: 1, visible: true };
    t.sample({ ...base, now: T0, currentTime: 100 });
    t.sample({ ...base, now: T0 + 1000, currentTime: 102.4 }); // <= 1*1.5+1 = 2.5
    expect(t.coveredSec).toBeCloseTo(2.4, 5);
    t.sample({ ...base, now: T0 + 2000, currentTime: 105 }); // +2.6 > 2.5 -> seek
    expect(t.coveredSec).toBeCloseTo(2.4, 5);
  });

  it('rewatching (seeking back) never double counts', () => {
    const sim = newSim();
    sim.play();
    sim.run(300);
    sim.seek(100);
    sim.run(300); // replays 100..400, only 300..400 is new
    expect(sim.t.coveredSec).toBeCloseTo(400, 5);
    expect(sim.t.intervals).toEqual([[0, 400]]);
    expect(sim.t.activeSec).toBeCloseTo(600, 5); // but the time spent is real
  });

  it('records the segment played right before a pause', () => {
    const t = new WatchTracker({ sessionId: 's' });
    const base = { duration: 3600, playbackRate: 1, visible: true };
    t.sample({ ...base, now: T0, currentTime: 10, paused: false });
    t.sample({ ...base, now: T0 + 1000, currentTime: 10.6, paused: true });
    expect(t.coveredSec).toBeCloseTo(0.6, 5);
  });

  it('scrubbing while paused adds nothing', () => {
    const sim = newSim();
    sim.run(5);
    sim.seek(50);
    sim.run(1);
    sim.seek(52);
    sim.run(1);
    expect(sim.t.coveredSec).toBe(0);
    expect(sim.t.maxPositionSec).toBe(0);
  });

  it('a swapped video element (anchor reset) does not create a seek or a gap', () => {
    const sim = newSim();
    sim.play();
    sim.run(30);
    sim.t.resetAnchor();
    sim.run(30);
    expect(sim.t.intervals).toEqual([[0, 60]]);
  });

  it('a throttled background tab sampling once a minute still counts real playback', () => {
    const sim = newSim();
    sim.visible = false;
    sim.play();
    sim.run(300, 60_000);
    expect(sim.t.coveredSec).toBeCloseTo(300, 5);
    expect(sim.t.activeSec).toBeCloseTo(300, 5);
  });

  it('a long suspend (laptop asleep) is not counted as active time', () => {
    const sim = newSim();
    sim.play();
    sim.run(10);
    sim.now += 3 * 3600_000; // JS frozen for 3 h, video did not advance
    sim.pos += 0.5;
    sim.sample();
    expect(sim.t.activeSec).toBeLessThan(15);
    expect(sim.t.coveredSec).toBeCloseTo(10.5, 5);
  });

  it('a gap just over MAX_SAMPLE_GAP_MS while buffering counts nothing', () => {
    const t = new WatchTracker({ sessionId: 's' });
    const base = { duration: 3600, playbackRate: 1, visible: true, paused: false };
    t.sample({ ...base, now: T0, currentTime: 10 });
    t.sample({ ...base, now: T0 + MAX_SAMPLE_GAP_MS + 1000, currentTime: 10 });
    expect(t.activeSec).toBe(0);
  });

  it('ignores NaN duration (no metadata) and Infinity duration (live) for coverage', () => {
    const sim = new Sim(new WatchTracker({ sessionId: 'live' }));
    sim.duration = Number.NaN;
    sim.sample();
    sim.play();
    sim.run(30);
    expect(sim.t.coveredSec).toBe(0);
    expect(sim.t.activeSec).toBe(0);
    expect(sim.t.durationSec).toBeUndefined();

    sim.duration = Number.POSITIVE_INFINITY;
    sim.run(30);
    expect(sim.t.coveredSec).toBe(0);
    expect(sim.t.durationSec).toBeUndefined();
    expect(sim.t.completed).toBe(false);
    expect(sim.t.maxPositionSec).toBe(0);
    expect(sim.t.activeSec).toBeGreaterThan(25); // live viewing is still study time

    const rec = sim.t.toRecord(META, sim.now);
    expect(rec.durationSec).toBeUndefined();
    expect(rec.coveredSec).toBe(0);
    expect(rec.completed).toBe(false);
  });

  it('treats a bogus playbackRate as 1x', () => {
    const t = new WatchTracker({ sessionId: 's' });
    t.sample({ now: T0 + 1000, currentTime: 1, duration: 3600, paused: false, playbackRate: 0, visible: true });
    t.sample({ now: T0 + 2000, currentTime: 2, duration: 3600, paused: false, playbackRate: Number.NaN, visible: true });
    expect(t.coveredSec).toBeCloseTo(1, 5);
    expect(t.lastSpeed).toBe(1);
  });
});

describe('robustness at speed', () => {
  it('3x and 4x: coverage is speed x wall time, active time is wall time', () => {
    for (const rate of [3, 4]) {
      const sim = newSim(`r${rate}`);
      sim.rate = rate;
      sim.play();
      sim.run(120);
      expect(sim.t.coveredSec).toBeCloseTo(120 * rate, 5);
      expect(sim.t.activeSec).toBeCloseTo(120, 5);
      expect(sim.t.lastSpeed).toBe(rate);
    }
  });

  it('a rate change mid-play neither drops nor fabricates coverage', () => {
    const sim = newSim();
    sim.rate = 2;
    sim.play();
    sim.run(30); // 60 s
    sim.rate = 3;
    sim.run(30); // +90 s
    sim.rate = 1;
    sim.run(30); // +30 s
    expect(sim.t.coveredSec).toBeCloseTo(180, 5);
    expect(sim.t.intervals).toEqual([[0, 180]]);
    expect(sim.t.activeSec).toBeCloseTo(90, 5);
  });

  it('a 10 s skip at 4x is a seek, not watching', () => {
    const sim = newSim();
    sim.rate = 4;
    sim.play();
    sim.run(10); // 0..40
    sim.seek(sim.pos + 10);
    sim.run(10); // the skip second is dropped
    expect(sim.t.coveredSec).toBeCloseTo(76, 5);
    expect(sim.t.intervals).toEqual([
      [0, 40],
      [54, 90],
    ]);
  });

  it('buffering (playing but stuck) counts active time but no coverage', () => {
    const t = new WatchTracker({ sessionId: 'buf' });
    const base = { duration: 3600, paused: false, playbackRate: 3, visible: true };
    t.sample({ ...base, now: T0, currentTime: 100 });
    for (let i = 1; i <= 20; i++) t.sample({ ...base, now: T0 + i * 1000, currentTime: 100 });
    expect(t.coveredSec).toBe(0);
    expect(t.activeSec).toBeCloseTo(20, 5);
  });

  it('rewatching at 3x adds active time but no coverage twice', () => {
    const sim = newSim();
    sim.rate = 3;
    sim.play();
    sim.run(100); // 0..300
    sim.seek(0);
    sim.run(100); // replays 0..300
    expect(sim.t.coveredSec).toBeCloseTo(300, 5);
    expect(sim.t.activeSec).toBeCloseTo(200, 5);
  });

  it('a pause at 3x keeps counting active time for up to 5 minutes, then stops', () => {
    const sim = newSim();
    sim.rate = 3;
    sim.play();
    sim.run(60);
    sim.pause();
    sim.run(600);
    expect(sim.t.coveredSec).toBeCloseTo(180, 5);
    expect(sim.t.activeSec).toBeCloseTo(60 + 300, 0);
  });
});

describe('active time', () => {
  it('paused and visible counts for at most 5 minutes', () => {
    const sim = newSim();
    sim.play();
    sim.run(60);
    sim.pause();
    sim.run(600); // 10 min paused, visible
    expect(sim.t.activeSec).toBeCloseTo(60 + 300, 5);
    sim.play();
    sim.run(60);
    expect(sim.t.activeSec).toBeCloseTo(60 + 300 + 60, 5);
  });

  it('paused while hidden counts nothing', () => {
    const sim = newSim();
    sim.play();
    sim.run(60);
    sim.pause();
    sim.visible = false;
    sim.run(120);
    expect(sim.t.activeSec).toBeCloseTo(61, 0); // the pause-transition second may count
    expect(sim.t.activeSec).toBeLessThanOrEqual(61);
  });

  it('playing while hidden still counts (audio-only listening)', () => {
    const sim = newSim();
    sim.visible = false;
    sim.play();
    sim.run(120);
    expect(sim.t.activeSec).toBeCloseTo(120, 5);
  });

  it('splits active time at local midnight', () => {
    const start = new Date(2026, 11, 18, 23, 58, 0).getTime();
    const sim = newSim('s', start);
    sim.play();
    sim.run(300); // 23:58 -> 00:03
    const by = sim.t.activeByDate;
    expect(by['2026-12-18']).toBeCloseTo(120, 5);
    expect(by['2026-12-19']).toBeCloseTo(180, 5);
    const rec = sim.t.toRecord(META, sim.now);
    expect(rec.activeByDate).toEqual({ '2026-12-18': 120, '2026-12-19': 180 });
    expect(rec.activeSec).toBe(300);
  });

  it('splitByLocalDate handles a span crossing midnight inside one sample', () => {
    const a = new Date(2026, 11, 31, 23, 59, 59, 500).getTime();
    expect(splitByLocalDate(a, a + 1000)).toEqual([
      ['2026-12-31', 0.5],
      ['2027-01-01', 0.5],
    ]);
    expect(localDate(new Date(2027, 0, 1, 0, 0, 0).getTime())).toBe('2027-01-01');
  });
});

describe('a stalled player', () => {
  it('stops counting time when "playing" never moves (network down)', () => {
    const sim = newSim();
    sim.play();
    sim.run(60);
    for (let i = 0; i < 3600; i++) {
      sim.now += 1000;
      sim.sample(); // still "playing", same frame
    }
    expect(sim.t.activeSec).toBeLessThan(60 + PAUSE_ACTIVE_LIMIT_MS / 1000 + 5);
    expect(sim.t.coveredSec).toBeCloseTo(60, 0);
  });
});

describe('a lecture\'s own start and end', () => {
  it('survives a merge, and the newest choice wins', () => {
    const a = newSim('a');
    a.t.setEdges({ startSec: 600, at: 10 });
    const stored = mergeWatchRecords(undefined, a.t.toRecord(META, T0), T0);
    const b = newSim('b');
    expect(mergeWatchRecords(stored, b.t.toRecord(META, T0), T0).edges).toEqual({ startSec: 600, at: 10 });
    b.t.setEdges({ at: 20 });
    expect(mergeWatchRecords(stored, b.t.toRecord(META, T0), T0).edges).toEqual({ at: 20 });
  });
});

describe('completion', () => {
  it('rules: 90% covered, or final 60 s reached with 75% covered', () => {
    expect(isCompleted(3240, 3240, 3600)).toBe(true); // 90%
    expect(isCompleted(3239, 3300, 3600)).toBe(false); // 89.97%, not at the end
    expect(isCompleted(2700, 3540, 3600)).toBe(true); // 75% and in the last 60 s
    expect(isCompleted(2699, 3600, 3600)).toBe(false); // < 75%
    expect(isCompleted(2700, 3539, 3600)).toBe(false); // not in the last 60 s
    expect(isCompleted(100, 100, undefined)).toBe(false);
    expect(isCompleted(100, 100, Number.NaN)).toBe(false);
  });

  it('coverageReached uses the configurable threshold and never fires without a duration', () => {
    expect(coverageReached(900, 1000)).toBe(true);
    expect(coverageReached(880, 1000)).toBe(false);
    expect(coverageReached(800, 1000, 0.8)).toBe(true);
    expect(coverageReached(999.6, 1000, 1)).toBe(true); // rounding tolerance
    expect(coverageReached(900, undefined)).toBe(false);
    expect(coverageReached(900, Number.NaN)).toBe(false);
  });

  it('the tracker itself never auto-completes; completed is a sticky marker set by the rules', () => {
    const sim = newSim();
    sim.duration = 1000;
    sim.rate = 2;
    sim.play();
    sim.run(460); // 920 s covered
    expect(sim.t.coveredSec).toBeGreaterThan(900);
    expect(sim.t.completed).toBe(false);
    sim.t.markCoverageComplete();
    sim.seek(0);
    sim.run(5);
    expect(sim.t.completed).toBe(true);
  });

  it('jumping to the end without watching adds no coverage', () => {
    const sim = newSim();
    sim.duration = 1000;
    sim.play();
    sim.run(100);
    sim.seek(990);
    sim.run(10);
    // 0..100 plus the last ~9-10 s (the first second after a seek is never trusted).
    expect(sim.t.coveredSec).toBeGreaterThan(105);
    expect(sim.t.coveredSec).toBeLessThanOrEqual(110.5);
    expect(coverageReached(sim.t.coveredSec, 1000)).toBe(false);
  });

  it('recordDone: latest event wins, else the legacy flag', () => {
    const at = (m: number) => new Date(T0 + m * 60_000).toISOString();
    expect(recordDone({ completed: true })).toBe(true);
    expect(recordDone({ completed: false })).toBe(false);
    expect(recordDone({ completed: true, events: [{ id: 'a', type: 'uncomplete', source: 'overlay', at: at(1) }] })).toBe(false);
    expect(
      recordDone({
        completed: false,
        events: [
          { id: 'b', type: 'complete', source: 'final-window', at: at(2) },
          { id: 'a', type: 'uncomplete', source: 'overlay', at: at(1) },
        ],
      }),
    ).toBe(true);
  });
});

describe('position (resume point)', () => {
  it('is unknown until the page plays or moves the video, so opening never overwrites it', () => {
    const sim = newSim();
    sim.duration = 1000;
    sim.run(30); // open, paused at 0:00
    expect(sim.t.positionSec).toBeUndefined();
    const rec = sim.t.toRecord(META, sim.now);
    expect(rec.positionSec).toBeUndefined();
    // Merging keeps the stored resume point.
    const stored = { ...rec, positionSec: 690, positionAt: T0 - 86_400_000 } as TrackedWatchRecord;
    expect(mergeWatchRecords(stored, rec, sim.now).positionSec).toBe(690);
  });

  it('a resume seek or playback makes it known; it is the current point, not the furthest', () => {
    const sim = newSim();
    sim.duration = 1000;
    sim.seek(600); // resume seek
    sim.run(1);
    expect(sim.t.positionSec).toBe(600);
    sim.play();
    sim.run(20);
    expect(sim.t.positionSec).toBeCloseTo(620, 0);
    sim.seek(100); // rewind
    sim.run(2);
    expect(sim.t.positionSec).toBeCloseTo(102, 0);
    expect(sim.t.maxPositionSec).toBeCloseTo(620, 0);
    const rec = sim.t.toRecord(META, sim.now);
    expect(rec.positionSec).toBeCloseTo(102, 0);
    expect(rec.maxPositionSec).toBeCloseTo(620, 0);
  });

  it('merge keeps the most recently observed position across tabs', () => {
    const a = newSim('tab-a');
    a.duration = 1000;
    a.seek(300);
    a.play();
    a.run(10); // position 310 at T0+10s
    const b = newSim('tab-b', T0 + 60_000);
    b.duration = 1000;
    b.seek(800);
    b.play();
    b.run(5); // position 805 at T0+65s
    const ra = a.t.toRecord(META, a.now);
    const rb = b.t.toRecord(META, b.now);
    const now = T0 + 120_000;
    expect(mergeWatchRecords(rb, ra, now).positionSec).toBeCloseTo(805, 0);
    expect(mergeWatchRecords(ra, rb, now).positionSec).toBeCloseTo(805, 0);
  });
});

describe('completion events in records', () => {
  const ev = (id: string, type: 'complete' | 'uncomplete', m: number) =>
    ({ id, type, source: 'overlay' as const, at: new Date(T0 + m * 60_000).toISOString() });

  it('events ride along in toRecord and merge by id (idempotent, capped, oldest first)', () => {
    const sim = newSim();
    sim.duration = 1000;
    sim.t.addEvent(ev('e2', 'uncomplete', 2));
    sim.t.addEvent(ev('e1', 'complete', 1));
    sim.t.addEvent(ev('e1', 'complete', 1)); // duplicate id ignored
    expect(sim.t.hasData).toBe(true);
    const rec = sim.t.toRecord(META, sim.now);
    expect(rec.events!.map((e) => e.id)).toEqual(['e1', 'e2']);
    const stored = { ...rec, events: [ev('e0', 'complete', 0)] };
    const m = mergeWatchRecords(stored, rec, sim.now);
    expect(m.events!.map((e) => e.id)).toEqual(['e0', 'e1', 'e2']);
    expect(mergeWatchRecords(m, rec, sim.now)).toEqual(m);
    const many = Array.from({ length: 70 }, (_, i) => ev(`x${String(i).padStart(2, '0')}`, i % 2 ? 'uncomplete' : 'complete', i));
    expect(mergeEvents(many, [])).toHaveLength(MAX_EVENTS);
    expect(mergeEvents(many, [])[0].id).toBe('x20'); // newest 50 kept
  });

  it('completed stays sticky through merges but is never recomputed from coverage', () => {
    const sim = newSim();
    sim.duration = 100;
    sim.play();
    sim.run(95); // 95% covered, no rule ran
    const rec = sim.t.toRecord(META, sim.now);
    expect(rec.completed).toBe(false);
    expect(mergeWatchRecords(undefined, rec, sim.now).completed).toBe(false);
    sim.t.markCoverageComplete();
    const rec2 = sim.t.toRecord(META, sim.now);
    expect(mergeWatchRecords({ ...rec, completed: false }, rec2, sim.now).completed).toBe(true);
    expect(mergeWatchRecords({ ...rec2 }, { ...rec, completed: false }, sim.now).completed).toBe(true);
  });

  it('statusText follows events unless overridden', () => {
    const r = { coveredSec: 50, durationSec: 100, activeSec: 120, completed: true, events: [ev('u', 'uncomplete', 1)] };
    expect(statusText(r)).toBe('Tracking · 50% watched · 2m active');
    expect(statusText(r, true)).toBe('Completed · 50% watched · 2m active');
  });
});

describe('records and merging', () => {
  function watched(session: string, from: number, sec: number, start = T0): Sim {
    const sim = newSim(session, start);
    sim.seek(from);
    sim.sample();
    sim.play();
    sim.run(sec);
    return sim;
  }

  it('toRecord produces a valid EchoWatchRecord', () => {
    const sim = watched('a', 0, 120);
    const rec = sim.t.toRecord({ ...META, sectionId: 'abc' }, sim.now);
    expect(rec).toMatchObject({
      lessonId: LESSON,
      url: META.url,
      title: 'L1',
      sectionId: 'abc',
      durationSec: 3600,
      coveredSec: 120,
      maxPositionSec: 120,
      activeSec: 120,
      intervals: [[0, 120]],
      lastSpeed: 1,
      completed: false,
      activeByDate: { '2026-12-18': 120 },
    });
    expect(rec.firstSeenAt).toBe(new Date(T0).toISOString());
    expect(rec.updatedAt).toBe(new Date(sim.now).toISOString());
  });

  it('merge is idempotent: flushing the same totals twice changes nothing', () => {
    const sim = watched('a', 0, 120);
    const rec = sim.t.toRecord(META, sim.now);
    const once = mergeWatchRecords(undefined, rec, sim.now);
    const twice = mergeWatchRecords(once, rec, sim.now);
    const thrice = mergeWatchRecords(twice, twice, sim.now);
    expect(twice).toEqual(once);
    expect(thrice).toEqual(once);
    expect(once.activeSec).toBe(120);
  });

  it('cumulative flushes from one page replace, not add', () => {
    const sim = watched('a', 0, 60);
    let stored = mergeWatchRecords(undefined, sim.t.toRecord(META, sim.now), sim.now);
    sim.run(60);
    stored = mergeWatchRecords(stored, sim.t.toRecord(META, sim.now), sim.now);
    sim.run(60);
    stored = mergeWatchRecords(stored, sim.t.toRecord(META, sim.now), sim.now);
    expect(stored.activeSec).toBe(180);
    expect(stored.coveredSec).toBe(180);
  });

  it('a reload (new page session) adds only the new page time', () => {
    const first = watched('page-1', 0, 300);
    let stored = mergeWatchRecords(undefined, first.t.toRecord(META, first.now), first.now);
    // Reload: a fresh tracker resumes at 300 and watches 5 more minutes.
    const second = watched('page-2', 300, 300, first.now + 2000);
    stored = mergeWatchRecords(stored, second.t.toRecord(META, second.now), second.now);
    stored = mergeWatchRecords(stored, second.t.toRecord(META, second.now), second.now);
    expect(stored.activeSec).toBe(600);
    expect(stored.coveredSec).toBe(600);
    expect(stored.intervals).toEqual([[0, 600]]);
  });

  it('two tabs on the same lesson: time adds, overlapping coverage does not', () => {
    const a = watched('tab-a', 0, 600);
    const b = watched('tab-b', 300, 600); // overlaps 300..600
    const ra = a.t.toRecord(META, a.now);
    const rb = b.t.toRecord(META, b.now);
    const ab = mergeWatchRecords(mergeWatchRecords(undefined, ra, a.now), rb, b.now);
    const ba = mergeWatchRecords(mergeWatchRecords(undefined, rb, b.now), ra, a.now);
    expect(ab.activeSec).toBe(1200);
    expect(ab.coveredSec).toBe(900);
    expect(ab.intervals).toEqual([[0, 900]]);
    expect(ba.activeSec).toBe(ab.activeSec);
    expect(ba.intervals).toEqual(ab.intervals);
    expect(ba.activeByDate).toEqual(ab.activeByDate);
  });

  it('a write lost to a race heals on the next flush', () => {
    const a = watched('tab-a', 0, 60);
    const b = watched('tab-b', 1000, 60);
    // Both read the empty store, B writes last and clobbers A.
    let stored = mergeWatchRecords(undefined, b.t.toRecord(META, b.now), b.now);
    a.run(10);
    stored = mergeWatchRecords(stored, a.t.toRecord(META, a.now), a.now);
    expect(stored.activeSec).toBe(130);
    expect(stored.coveredSec).toBe(130);
  });

  it('keeps the furthest position, longest duration, sticky completion and earliest firstSeenAt', () => {
    const base: EchoWatchRecord = {
      lessonId: LESSON,
      url: META.url,
      title: 'Old title',
      sectionId: 'sec-1',
      durationSec: 1000,
      coveredSec: 950,
      maxPositionSec: 980,
      activeSec: 50,
      intervals: [[0, 950]],
      lastSpeed: 1.5,
      completed: true,
      activeByDate: { '2026-12-01': 50 },
      firstSeenAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T11:00:00.000Z',
    };
    const sim = watched('a', 0, 30);
    sim.duration = 1000;
    const rec = sim.t.toRecord({ lessonId: LESSON, url: META.url }, sim.now);
    const m = mergeWatchRecords(base, rec, sim.now);
    expect(m.completed).toBe(true);
    expect(m.maxPositionSec).toBe(980);
    expect(m.durationSec).toBe(3600);
    expect(m.title).toBe('Old title');
    expect(m.sectionId).toBe('sec-1');
    expect(m.firstSeenAt).toBe('2026-12-01T10:00:00.000Z');
    expect(m.updatedAt).toBe(rec.updatedAt);
    expect(m.lastSpeed).toBe(1); // newer record wins
    // Foreign record without sessions: its activeByDate is kept as archive.
    expect(m.activeByDate).toEqual({ '2026-12-01': 50, '2026-12-18': 30 });
    expect(m.activeSec).toBe(80);
    expect(mergeWatchRecords(m, rec, sim.now)).toEqual(m);
  });

  it('clips coverage to the duration', () => {
    const rec: EchoWatchRecord = {
      lessonId: LESSON,
      url: META.url,
      durationSec: 100,
      coveredSec: 0,
      maxPositionSec: 150,
      activeSec: 0,
      intervals: [[90, 150]],
      lastSpeed: 1,
      completed: false,
      activeByDate: {},
      firstSeenAt: '2026-12-18T10:00:00.000Z',
      updatedAt: '2026-12-18T10:00:00.000Z',
    };
    const m = mergeWatchRecords(undefined, rec, T0);
    expect(m.intervals).toEqual([[90, 100]]);
    expect(m.coveredSec).toBe(10);
    expect(m.maxPositionSec).toBe(100);
  });

  it('prunes old sessions into the archive without changing totals', () => {
    const a = watched('old', 0, 120);
    const stored = mergeWatchRecords(undefined, a.t.toRecord(META, a.now), a.now);
    const later = a.now + SESSION_PRUNE_MS + 1000;
    const b = watched('new', 500, 60, later);
    const m = mergeWatchRecords(stored, b.t.toRecord(META, b.now), b.now);
    expect(Object.keys(m.sessions ?? {})).toEqual(['new.0']);
    expect(m.archivedByDate).toEqual({ '2026-12-18': 120 });
    expect(m.activeSec).toBe(180);
    // The old page flushing its (final) totals again after pruning is dropped, not re-added.
    const again = mergeWatchRecords(m, a.t.toRecord(META, later + 5000), later + 5000);
    expect(again.activeSec).toBe(180);
    expect(mergeWatchRecords(again, b.t.toRecord(META, b.now), later + 6000)).toEqual(again);
  });

  it('a long-idle page rotates its session key, so pruning never double counts', () => {
    const sim = watched('tab', 0, 600);
    let stored = mergeWatchRecords(undefined, sim.t.toRecord(META, sim.now), sim.now);
    // Tab sits paused and hidden for 7 hours; another tab prunes the old key meanwhile.
    sim.pause();
    sim.visible = false;
    sim.run(7 * 3600, 60_000);
    const other = watched('other', 2000, 10, sim.now - 20_000);
    stored = mergeWatchRecords(stored, other.t.toRecord(META, other.now), sim.now);
    expect(stored.activeSec).toBe(610);
    expect(Object.keys(stored.sessions ?? {})).toEqual(['other.0']);
    // The original tab resumes: it must not resurrect the pruned 600 s.
    sim.visible = true;
    sim.play();
    sim.run(60);
    const rec = sim.t.toRecord(META, sim.now);
    expect(Object.keys(rec.sessions ?? {})).toContain('tab.1');
    stored = mergeWatchRecords(stored, rec, sim.now);
    expect(stored.activeSec).toBe(610 + 60);
    expect(SESSION_ROTATE_MS).toBeLessThan(SESSION_PRUNE_MS);
  });

  it('ignores malformed stored fields', () => {
    const junk = {
      lessonId: LESSON,
      url: META.url,
      coveredSec: 'x',
      maxPositionSec: Number.NaN,
      activeSec: 5,
      intervals: [[0, 'a'], [5, 10]],
      lastSpeed: null,
      completed: false,
      activeByDate: { 'not-a-date': 50, '2026-12-17': -4, '2026-12-16': 7 },
      sessions: { bad: null, ok: { byDate: { '2026-12-18': 3 }, at: T0 } },
      archivedByDate: {},
      firstSeenAt: '2026-12-16T10:00:00.000Z',
      updatedAt: '2026-12-16T10:00:00.000Z',
    } as unknown as TrackedWatchRecord;
    const sim = watched('a', 0, 10);
    const m = mergeWatchRecords(junk, sim.t.toRecord(META, sim.now), sim.now);
    expect(m.intervals).toEqual([[0, 10]]);
    expect(m.maxPositionSec).toBe(10);
    expect(m.activeByDate).toEqual({ '2026-12-18': 13 });
    expect(Number.isFinite(m.lastSpeed)).toBe(true);
  });
});

describe('url helpers and status text', () => {
  it('parses lesson ids, including encoded ones', () => {
    expect(lessonIdFromUrl(`https://echo360.org.uk/lesson/${LESSON}/classroom`)).toBe(LESSON);
    expect(lessonIdFromUrl(`https://echo360.org.uk/lesson/${encodeURIComponent(LESSON)}/classroom#x`)).toBe(LESSON);
    expect(lessonIdFromUrl('https://echo360.org.uk/section/abc/home')).toBeUndefined();
    expect(lessonIdFromUrl(undefined)).toBeUndefined();
    expect(lessonIdFromUrl('not a url')).toBeUndefined();
  });

  it('parses section ids', () => {
    const id = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';
    expect(sectionIdFromUrl(`/section/${id}/home`)).toBe(id);
    expect(sectionIdFromUrl(`https://echo360.org.uk/section/${id.toUpperCase()}/home`)).toBe(id);
    expect(sectionIdFromUrl('/section/nope/home')).toBeUndefined();
  });

  it('formats the chip text', () => {
    expect(statusText({ coveredSec: 1224, durationSec: 3600, activeSec: 18 * 60 + 40, completed: false })).toBe(
      'Tracking · 34% watched · 18m active',
    );
    expect(statusText({ coveredSec: 0, activeSec: 30, completed: false })).toBe('Tracking · 0m active');
    expect(statusText({ coveredSec: 3500, durationSec: 3600, activeSec: 3900, completed: true })).toBe(
      'Completed · 97% watched · 1h 05m active',
    );
    expect(formatActive(59)).toBe('0m');
    expect(formatActive(7260)).toBe('2h 01m');
  });
});
