import { describe, expect, it } from 'vitest';
import { buildPlan } from '../src/scheduler';
import {
  adjustmentsFor,
  buildQueue,
  doNow,
  moveInQueue,
  nudgeInQueue,
  pruneQueue,
  resetQueue,
  skipForToday,
  substitute,
  substituteCandidates,
  taskKey,
  unskip,
} from '../src/queue';
import { TODAY, mkLecture, mkModule, mkSheet, mkState } from './helpers/fixtures';
import type { AppState } from '../src/types';

function base(): AppState {
  return mkState({
    modules: [mkModule('m1'), mkModule('m2', { color: '#5FC4B4' })],
    lectures: [1, 2, 3, 4, 5, 6].flatMap((i) => [mkLecture('m1', i), mkLecture('m2', i)]),
    sheets: [mkSheet('m1', 1, { afterLecture: 1 }), mkSheet('m2', 1, { afterLecture: 1 })],
    settings: { startDate: TODAY, targetWeeks: 3, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  });
}
const keys = (s: AppState) => buildQueue(s, TODAY).items.map((i) => i.key);

describe('buildQueue', () => {
  it('equals the first plan day, minus done tasks', () => {
    const s = base();
    const q = buildQueue(s, TODAY);
    const day = buildPlan(s, TODAY).days[0];
    expect(q.items.map((i) => i.key)).toEqual([...new Set(day.tasks.map(taskKey))]);
    expect(q.items.length).toBeGreaterThan(2);
    expect(q.totalMin).toBe(q.items.reduce((a, i) => a + i.minutes, 0));
    expect(q.availableMin).toBe(day.capacityMin);
    expect(q.spareMin).toBe(q.availableMin - q.totalMin);
  });

  it('drops tasks that are done', () => {
    const s = base();
    const first = buildQueue(s, TODAY).items[0];
    const done = { ...s, lectures: s.lectures.map((l) => (l.id === first.refId ? { ...l, done: true } : l)) };
    expect(keys(done)).not.toContain(first.key);
  });

  it('ignores adjustments from another date', () => {
    const s = base();
    const k = keys(s);
    const stale: AppState = { ...s, queue: { date: '2026-12-17', order: [...k].reverse(), skipped: [k[0]] } };
    expect(keys(stale)).toEqual(k);
    expect(adjustmentsFor(stale, TODAY).skipped).toEqual([]);
    expect(pruneQueue(stale, TODAY).queue).toBeUndefined();
  });

  it('drops missing tasks from the order and skipped list, and appends new ones', () => {
    const s = base();
    const k = keys(s);
    const adj: AppState = { ...s, queue: { date: TODAY, order: ['lecture:ghost', k[2], k[0]], skipped: ['sheet:gone'] } };
    const got = keys(adj);
    expect(got.slice(0, 2)).toEqual([k[2], k[0]]);
    expect(got).not.toContain('lecture:ghost');
    expect(got.slice(2)).toEqual(k.filter((x) => x !== k[2] && x !== k[0]));
    expect(got.length).toBe(k.length);
  });
});

describe('adjustments', () => {
  it('moveInQueue reorders and clamps', () => {
    const s = base();
    const k = keys(s);
    expect(keys(moveInQueue(s, TODAY, k[0], 2))).toEqual([k[1], k[2], k[0], ...k.slice(3)]);
    expect(keys(moveInQueue(s, TODAY, k[2], -5))[0]).toBe(k[2]);
    expect(keys(moveInQueue(s, TODAY, k[0], 999)).at(-1)).toBe(k[0]);
    expect(moveInQueue(s, TODAY, 'lecture:nope', 0)).toBe(s);
    expect(moveInQueue(s, TODAY, k[1], 1)).toBe(s);
  });

  it('nudgeInQueue moves one step', () => {
    const s = base();
    const k = keys(s);
    expect(keys(nudgeInQueue(s, TODAY, k[1], -1)).slice(0, 2)).toEqual([k[1], k[0]]);
    expect(keys(nudgeInQueue(s, TODAY, k[0], -1))).toEqual(k);
  });

  it('skipForToday hides but does not alter the plan; unskip brings it back at the end', () => {
    const s = base();
    const k = keys(s);
    const planBefore = JSON.stringify(buildPlan(s, TODAY));
    const sk = skipForToday(s, TODAY, k[0]);
    expect(keys(sk)).toEqual(k.slice(1));
    expect(buildQueue(sk, TODAY).skipped.map((i) => i.key)).toEqual([k[0]]);
    expect(JSON.stringify(buildPlan(sk, TODAY))).toBe(planBefore);
    expect(keys(unskip(sk, TODAY, k[0]))).toEqual([...k.slice(1), k[0]]);
    expect(skipForToday(s, TODAY, 'lecture:nope')).toBe(s);
  });

  it('skipped items roll forward: the next day starts from the full plan again', () => {
    const s = base();
    const k = keys(s);
    const sk = skipForToday(s, TODAY, k[0]);
    const tomorrow = '2026-12-19';
    expect(buildQueue(sk, tomorrow).skipped).toEqual([]);
  });

  it('substitute swaps in another unfinished task and skips the old one', () => {
    const s = base();
    const k = keys(s);
    const cands = substituteCandidates(s, TODAY);
    expect(cands.length).toBeGreaterThan(0);
    expect(cands.every((c) => !k.includes(c.key))).toBe(true);
    const pick = cands[0];
    const sw = substitute(s, TODAY, k[1], pick.key);
    const got = keys(sw);
    expect(got[1]).toBe(pick.key);
    expect(got).not.toContain(k[1]);
    expect(got.length).toBe(k.length);
    expect(buildQueue(sw, TODAY).skipped.map((i) => i.key)).toContain(k[1]);
    expect(buildQueue(sw, TODAY).items[1].planned).toBe(false);
    // a done substitute vanishes
    const done = { ...sw, lectures: sw.lectures.map((l) => (taskKey({ kind: 'lecture', refId: l.id }) === pick.key ? { ...l, done: true } : l)) };
    expect(keys(done)).not.toContain(pick.key);
  });

  it('substitute rejects invalid input', () => {
    const s = base();
    const k = keys(s);
    expect(substitute(s, TODAY, k[0], k[1])).toBe(s);
    expect(substitute(s, TODAY, k[0], 'lecture:ghost')).toBe(s);
    expect(substitute(s, TODAY, 'lecture:ghost', substituteCandidates(s, TODAY)[0].key)).toBe(s);
  });

  it('doNow puts any task first without losing the rest', () => {
    const s = base();
    const k = keys(s);
    const outside = substituteCandidates(s, TODAY)[0];
    const a = keys(doNow(s, TODAY, outside.key));
    expect(a[0]).toBe(outside.key);
    expect(a.slice(1)).toEqual(k);
    const b = keys(doNow(skipForToday(s, TODAY, k[0]), TODAY, k[0]));
    expect(b[0]).toBe(k[0]);
    expect(b.slice(1)).toEqual(k.slice(1));
    expect(doNow(s, TODAY, 'lecture:ghost')).toBe(s);
  });

  it('resetQueue clears adjustments', () => {
    const s = base();
    const k = keys(s);
    expect(keys(resetQueue(skipForToday(s, TODAY, k[0])))).toEqual(k);
  });

  it('does not mutate its input', () => {
    const s = base();
    const copy = JSON.stringify(s);
    skipForToday(s, TODAY, keys(s)[0]);
    moveInQueue(s, TODAY, keys(s)[0], 3);
    expect(JSON.stringify(s)).toBe(copy);
  });
});

describe('minimum viable day', () => {
  it('limits the queue to the chosen planned tasks', () => {
    const s = base();
    const day = buildPlan(s, TODAY).days[0];
    const chosen = day.tasks.slice(0, 1);
    const mvd: AppState = { ...s, mvd: { date: TODAY, minutes: 60, taskIds: chosen.map((t) => t.id) } };
    expect(keys(mvd)).toEqual(chosen.map(taskKey));
    const bogus: AppState = { ...s, mvd: { date: TODAY, minutes: 60, taskIds: ['nope'] } };
    expect(keys(bogus)).toEqual(keys(s));
  });
});
