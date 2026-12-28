import { describe, expect, it } from 'vitest';
import { contentFraction, contentRange, coveragePct, coverageText, coveredWithin, edgeMinutes, introModeOf, stillWatching, trackingFor } from '../src/coverage';
import { DEFAULT_PREFS } from '../src/migrate';
import { mergeExtensionData } from '../src/sync';
import { LESSONS, ev, ext, lec, linkedState, rec } from './helpers/sync-fixtures';

/** With an outro set: there is none unless the student wants one. */
const t = { ...DEFAULT_PREFS.tracking, finalWindowMin: 5 };
const T1 = '2026-12-11T10:00:00.000Z';
const T2 = '2026-12-12T10:00:00.000Z';

describe('content range', () => {
  it('leaves the first and last five minutes of a long recording out', () => {
    expect(contentRange(3600, t)).toEqual({ start: 300, end: 3300 });
  });
  it('a lecture runs to its real end unless an outro is set; a module can say it has none', () => {
    expect(contentRange(3600, DEFAULT_PREFS.tracking)).toEqual({ start: 300, end: 3600 });
    expect(contentRange(3600, {})).toEqual({ start: 300, end: 3600 });
    const o = { ...t, moduleOverrides: { analysis: { outroMin: 0 } } };
    expect(contentRange(3600, o, 'analysis')).toEqual({ start: 300, end: 3600 });
    expect(trackingFor(o, 'analysis').finalWindowMin).toBe(0);
  });
  it('keeps short recordings, unknown lengths and content coverage "off" whole', () => {
    expect(contentRange(15 * 60, t)).toEqual({ start: 0, end: 900 });
    expect(contentRange(undefined, t)).toBeUndefined();
    expect(contentRange(3600, { ...t, contentCoverage: false })).toEqual({ start: 0, end: 3600 });
  });
  it('an intro mode of "off" counts the intro; the edges never take more than a quarter each', () => {
    expect(contentRange(3600, { ...t, introMode: 'off' })).toEqual({ start: 0, end: 3300 });
    expect(contentRange(1000, { ...t, skipIntroMin: 10, finalWindowMin: 10 })).toEqual({ start: 250, end: 750 });
  });
  it('module overrides replace the defaults for that module only', () => {
    const o = { ...t, moduleOverrides: { m1: { introMin: 8, outroMin: 2 } } };
    expect(edgeMinutes(o, 'm1')).toEqual({ introMin: 8, outroMin: 2 });
    expect(edgeMinutes(o, 'm2')).toEqual({ introMin: 5, outroMin: 5 });
    expect(trackingFor(o, 'm1')).toMatchObject({ skipIntroMin: 8, finalWindowMin: 2 });
    expect(trackingFor(o, 'm2')).toBe(o);
  });
  it('settings from before intro modes keep their behaviour', () => {
    expect(introModeOf(undefined)).toBe('auto');
    expect(introModeOf({ skipIntroMin: 0 })).toBe('off');
    expect(introModeOf({ skipIntroMin: 0, introMode: 'button' })).toBe('button');
  });
});

describe('content coverage', () => {
  it('counts overlapping and unsorted intervals once and ignores malformed ones', () => {
    expect(coveredWithin([[200, 400], [0, 250], [390, 500], ['x', 1], null], 100, 450)).toBe(350);
  });
  it('everything between the intro and the outro is 100%; watching only the intro is 0%', () => {
    expect(contentFraction({ intervals: [[300, 3300]], coveredSec: 3000, durationSec: 3600 }, t)).toBe(1);
    expect(contentFraction({ intervals: [[0, 300]], coveredSec: 300, durationSec: 3600 }, t)).toBe(0);
  });
  it('falls back to plain coverage for a record without intervals', () => {
    expect(contentFraction({ intervals: [], coveredSec: 1800, durationSec: 3600 }, t)).toBe(0.5);
  });
  it('never rounds up to a percentage that was not reached', () => {
    expect(coveragePct(0.996)).toBe(99);
    expect(coveragePct(1)).toBe(100);
  });
  it('says why a watched lecture is not ticked', () => {
    expect(coverageText({ done: false }, 0.62, 0.9)?.text).toBe('62% watched');
    expect(coverageText({ done: false }, 1, 0.9)?.text).toBe('Watched 100% · not ticked yet');
    expect(coverageText({ done: false, completionChangedAt: T1 }, 1, 0.9)?.text).toBe('Watched 100% · unticked by you');
    expect(coverageText({ done: true }, 1, 0.9)).toBeNull();
  });
});

describe('sync: a watched lecture is never left unticked by accident', () => {
  const watched = (over = {}) => rec('L1', { durationSec: 3600, coveredSec: 3300, intervals: [[300, 3600]], updatedAt: T1, ...over });
  it('ticks a lecture whose content was all played (92% of the raw recording), once', () => {
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [watched()]));
    expect(lec(s, 'L1')).toMatchObject({ done: true, watchedFraction: 1, completion: { source: 'coverage' }, completionChangedAt: T1 });
    expect(mergeExtensionData(s, ext(LESSONS, [watched()]))).toBe(s);
  });
  it('never overrides an untick made in the app or on the player', () => {
    const s0 = linkedState();
    const ticked = mergeExtensionData(s0, ext(LESSONS, [watched()]));
    const unticked = { ...ticked, lectures: ticked.lectures.map((l) => (l.echoLessonId === 'L1' ? { ...l, done: false, completion: undefined, completionChangedAt: T2 } : l)) };
    expect(lec(mergeExtensionData(unticked, ext(LESSONS, [watched()])), 'L1').done).toBe(false);
    const undone = watched({ events: [ev('e1', 'complete', T1), ev('e2', 'uncomplete', T2)] });
    expect(lec(mergeExtensionData(s0, ext(LESSONS, [undone])), 'L1').done).toBe(false);
  });
  it('leaves a lecture below the threshold alone, and seeking to the end adds nothing', () => {
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [watched({ intervals: [[300, 1800], [3500, 3600]], coveredSec: 1600, positionSec: 3600 })]));
    expect(lec(s, 'L1').done).toBe(false);
    expect(lec(s, 'L1').watchedFraction).toBeCloseTo(1600 / 3300, 5);
  });
  it('waits while the lecture is still on: it is over, or was left a while ago', () => {
    const now = new Date().toISOString();
    const on = watched({ intervals: [[300, 3400]], coveredSec: 3100, positionSec: 3400, updatedAt: now });
    expect(lec(mergeExtensionData(linkedState(), ext(LESSONS, [on])), 'L1').done).toBe(false);
    expect(lec(mergeExtensionData(linkedState(), ext(LESSONS, [{ ...on, positionSec: 3600 }])), 'L1').done).toBe(true);
    expect(lec(mergeExtensionData(linkedState(), ext(LESSONS, [{ ...on, updatedAt: T1 }])), 'L1').done).toBe(true);
    expect(stillWatching({ durationSec: 3600, updatedAt: now })).toBe(false);
  });
});

describe("one lecture's own start and end", () => {
  const rec = { intervals: [[600, 2700]] as [number, number][], coveredSec: 2100, durationSec: 3000 };
  it('replaces the module lengths for that recording only', () => {
    expect(contentFraction(rec, {})).toBeCloseTo(2100 / 2700, 5);
    expect(contentFraction({ ...rec, edges: { startSec: 600, endSec: 2700, at: 1 } }, {})).toBe(1);
    expect(contentRange(3000, {}, undefined, { startSec: 2900, at: 1 })).toEqual({ start: 1500, end: 3000 });
  });
});
