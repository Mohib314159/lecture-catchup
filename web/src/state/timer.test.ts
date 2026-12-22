// @vitest-environment jsdom
/** The focus timer leaves out time the computer slept. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countedMs, focusTimerState, timer } from './timer';

const MIN = 60_000;
const task = { kind: 'lecture' as const, refId: 'l1', title: 'Lecture 1', moduleId: 'm' };

describe('focus timer sleep detection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T10:00:00'));
    localStorage.clear();
  });
  afterEach(() => {
    timer.discard();
    vi.useRealTimers();
  });

  it('does not count a sleep, with or without a tick after waking', () => {
    timer.start(task);
    vi.advanceTimersByTime(10 * MIN);
    vi.setSystemTime(Date.now() + 120 * MIN);
    vi.advanceTimersByTime(5 * MIN + 5000); // up to one tick is lost per sleep
    vi.setSystemTime(Date.now() + 60 * MIN);
    expect(Math.round((Date.now() - focusTimerState()!.startedAt) / MIN)).toBe(15);
    expect(timer.stop()).toBe(15);
  });

  it('counts a long uninterrupted stretch in full', () => {
    timer.start(task);
    vi.advanceTimersByTime(90 * MIN);
    expect(timer.stop()).toBe(90);
  });

  it('counts only up to the end given', () => {
    expect(countedMs({ startedAt: 0, gaps: [[10, 50]] }, 30)).toBe(10);
    expect(countedMs({ startedAt: 0, gaps: [[10, 50]] }, 70)).toBe(30);
  });
});
