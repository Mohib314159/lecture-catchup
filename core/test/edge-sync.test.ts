import { describe, it, expect } from 'vitest';
import { mergeExtensionData } from '../src/sync';
import { clone } from './helpers/fixtures';
import { LESSONS, ev, ext, lec, lesson, linkedState, moodle, rec } from './helpers/sync-fixtures';

const T0 = '2026-12-10T10:00:00.000Z';
const T1 = '2026-12-11T10:00:00.000Z';
const T2 = '2026-12-12T10:00:00.000Z';
const T3 = '2026-12-13T10:00:00.000Z';

describe('sync: idempotence and safety', () => {
  const full = () => ext(LESSONS, [rec('L1', { durationSec: 3600, coveredSec: 3300, activeSec: 1800, activeByDate: { '2026-12-10': 900 }, events: [ev('e1', 'complete', T1)] })], moodle());
  it('same snapshot twice gives the same reference and equal state', () => {
    const a = mergeExtensionData(linkedState(), full());
    const b = mergeExtensionData(a, full());
    expect(b).toBe(a);
  });
  it('three merges are the same as one', () => {
    let s = linkedState();
    const once = mergeExtensionData(s, full());
    s = mergeExtensionData(mergeExtensionData(once, full()), full());
    expect(s).toEqual(once);
  });
  it('input is never mutated', () => {
    const s0 = linkedState();
    const snap = JSON.stringify(s0);
    mergeExtensionData(s0, full());
    expect(JSON.stringify(s0)).toBe(snap);
  });
  it('empty extension data returns the same reference', () => {
    const s0 = linkedState();
    expect(mergeExtensionData(s0, ext(null))).toBe(s0);
    expect(mergeExtensionData(s0, { echoSections: {}, watch: {} })).toBe(s0);
  });
  it('malformed/partial ext (missing maps) does not throw', () => {
    expect(() => mergeExtensionData(linkedState(), {} as never)).not.toThrow();
  });
  it('no duplicate lectures or sessions after repeated merges', () => {
    let s = linkedState();
    for (let i = 0; i < 4; i++) s = mergeExtensionData(s, full());
    expect(new Set(s.lectures.map((l) => l.id)).size).toBe(s.lectures.length);
    expect(s.lectures.length).toBe(3);
    expect(new Set(s.sessions.map((x) => x.id)).size).toBe(s.sessions.length);
  });
});

describe('sync: lessons and records', () => {
  it('future lessons never become lectures', () => {
    const s = mergeExtensionData(linkedState(), ext([...LESSONS, lesson(9, { future: true })]));
    expect(s.lectures.some((l) => l.echoLessonId === 'L9')).toBe(false);
  });
  it('a watch record for a future/unknown lesson id is ignored (no lecture, no session)', () => {
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('NOPE', { durationSec: 3000, coveredSec: 3000, activeSec: 600, completed: true, activeByDate: { '2026-12-10': 600 } })]));
    expect(s.lectures.length).toBe(3);
    expect(s.sessions.length).toBe(0);
    expect(s.lectures.every((l) => !l.done)).toBe(true);
  });
  it('seek-only record (moved to the end, nothing played) neither completes nor adds coverage', () => {
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, coveredSec: 0, maxPositionSec: 3590, positionSec: 3590, intervals: [] })]));
    expect(lec(s, 'L1').done).toBe(false);
    expect(lec(s, 'L1').watchedFraction).toBe(0);
  });
  it('video swap: duration change updates durationMin; fraction stays within [0,1]; done is untouched', () => {
    let s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, coveredSec: 1800 })]));
    expect(lec(s, 'L1').durationMin).toBe(60);
    s = mergeExtensionData(s, ext(LESSONS, [rec('L1', { durationSec: 1800, coveredSec: 1800 })]));
    expect(lec(s, 'L1').durationMin).toBe(30);
    expect(lec(s, 'L1').watchedFraction).toBeLessThanOrEqual(1);
    expect(lec(s, 'L1').watchedFraction).toBeGreaterThanOrEqual(0);
    s = mergeExtensionData(s, ext(LESSONS, [rec('L1', { durationSec: 5400, coveredSec: 1800 })]));
    expect(lec(s, 'L1').durationMin).toBe(90);
    expect(lec(s, 'L1').watchedFraction).toBeLessThanOrEqual(1);
  });
  it('coveredSec > durationSec clamps the fraction to 1; zero/negative duration is ignored', () => {
    let s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 100, coveredSec: 500 })]));
    expect(lec(s, 'L1').watchedFraction).toBe(1);
    s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L2', { durationSec: 0, coveredSec: 500 }), rec('L3', { durationSec: -5, coveredSec: 5 })]));
    expect(lec(s, 'L2').durationMin).toBe(60);
    expect(lec(s, 'L3').durationMin).toBe(60);
  });
  it('actualMin never decreases when a record shows less active time', () => {
    let s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, activeSec: 1200 })]));
    s = mergeExtensionData(s, ext(LESSONS, [rec('L1', { durationSec: 3600, activeSec: 300 })]));
    expect(lec(s, 'L1').actualMin).toBe(20);
  });
  it('study sessions are upserted per lesson/date, never duplicated, and short days (<1 min) skipped', () => {
    const w = (min: number) => rec('L2', { durationSec: 3600, activeSec: min * 60, activeByDate: { '2026-12-10': min * 60, '2026-12-11': 20 } });
    let s = mergeExtensionData(linkedState(), ext(LESSONS, [w(10)]));
    s = mergeExtensionData(s, ext(LESSONS, [w(10)]));
    s = mergeExtensionData(s, ext(LESSONS, [w(25)]));
    const ex = s.sessions.filter((x) => x.id.startsWith('ext:L2:'));
    expect(ex.map((x) => [x.id, x.minutes])).toEqual([['ext:L2:2026-12-10', 25]]);
  });
  it('two lectures sharing one echoLessonId do not crash or duplicate session ids', () => {
    const s0 = linkedState();
    s0.lectures[1].echoLessonId = 'L1';
    const s = mergeExtensionData(s0, ext(LESSONS, [rec('L1', { durationSec: 3600, activeSec: 600, activeByDate: { '2026-12-10': 600 } })]));
    expect(new Set(s.sessions.map((x) => x.id)).size).toBe(s.sessions.length);
  });
  it('user-edited titles and manual lectures survive a refresh', () => {
    const s0 = linkedState();
    s0.lectures[0].title = 'My custom title';
    s0.lectures.push({ ...s0.lectures[0], id: 'manual-x', index: 4, echoLessonId: undefined, source: 'manual', title: 'Extra' });
    const s = mergeExtensionData(s0, ext(LESSONS));
    expect(lec(s, 'L1').title).toBe('My custom title');
    expect(s.lectures.some((l) => l.id === 'manual-x')).toBe(true);
  });
});

describe('sync: completion events (contract in types.ts)', () => {
  it('complete event marks done with provenance and completionChangedAt', () => {
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, coveredSec: 3400, events: [ev('e1', 'complete', T1, 'coverage')] })]));
    const l = lec(s, 'L1');
    expect(l.done).toBe(true);
    expect(l.completion).toMatchObject({ source: 'coverage', eventId: 'e1' });
    expect(l.completionChangedAt).toBe(T1);
  });
  it('complete -> uncomplete -> complete in one batch ends complete; the last event wins', () => {
    const events = [ev('e1', 'complete', T1), ev('e2', 'uncomplete', T2, 'overlay'), ev('e3', 'complete', T3, 'overlay')];
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, coveredSec: 3400, events })]));
    expect(lec(s, 'L1').done).toBe(true);
    expect(lec(s, 'L1').completionChangedAt).toBe(T3);
  });
  it('complete -> uncomplete ends not done and clears completion', () => {
    const events = [ev('e1', 'complete', T1), ev('e2', 'uncomplete', T2, 'overlay')];
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, coveredSec: 3400, events })]));
    expect(lec(s, 'L1').done).toBe(false);
    expect(lec(s, 'L1').completion).toBeUndefined();
    expect(lec(s, 'L1').completionChangedAt).toBe(T2);
  });
  it('events are applied by time, not by array position', () => {
    const events = [ev('e2', 'uncomplete', T2, 'overlay'), ev('e1', 'complete', T1)];
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, events })]));
    expect(lec(s, 'L1').done).toBe(false);
  });
  it('an event older than completionChangedAt is ignored (manual undo is not reversed)', () => {
    const s0 = linkedState();
    s0.lectures[0].done = false;
    s0.lectures[0].completionChangedAt = T3; // user undid it after the tracker event
    const s = mergeExtensionData(s0, ext(LESSONS, [rec('L1', { durationSec: 3600, events: [ev('e1', 'complete', T1)] })]));
    expect(lec(s, 'L1').done).toBe(false);
    expect(lec(s, 'L1').completionChangedAt).toBe(T3);
  });
  it('an event equal to completionChangedAt is not applied again (only strictly later applies)', () => {
    const s0 = linkedState();
    s0.lectures[0].completionChangedAt = T2;
    const s = mergeExtensionData(s0, ext(LESSONS, [rec('L1', { durationSec: 3600, events: [ev('e1', 'complete', T2)] })]));
    expect(lec(s, 'L1').done).toBe(false);
  });
  it('a later event does override an earlier manual change', () => {
    const s0 = linkedState();
    s0.lectures[0].completionChangedAt = T1;
    const s = mergeExtensionData(s0, ext(LESSONS, [rec('L1', { durationSec: 3600, events: [ev('e1', 'complete', T2)] })]));
    expect(lec(s, 'L1').done).toBe(true);
  });
  it('replaying the same events after a manual undo does not resurrect completion', () => {
    const w = [rec('L1', { durationSec: 3600, coveredSec: 3400, events: [ev('e1', 'complete', T1)] })];
    let s = mergeExtensionData(linkedState(), ext(LESSONS, w));
    expect(lec(s, 'L1').done).toBe(true);
    s = clone(s);
    const l = lec(s, 'L1');
    l.done = false; delete l.completion; delete l.doneAt; l.completionChangedAt = T3; // user undo in the app
    const s2 = mergeExtensionData(s, ext(LESSONS, w));
    expect(lec(s2, 'L1').done).toBe(false);
    expect(s2).toBe(s);
  });
  it('legacy `completed` flag applies once; a later manual undo is not reversed', () => {
    const w = [rec('L1', { durationSec: 3600, coveredSec: 3400, completed: true })];
    let s = mergeExtensionData(linkedState(), ext(LESSONS, w));
    expect(lec(s, 'L1').done).toBe(true);
    s = clone(s);
    const l = lec(s, 'L1');
    l.done = false; delete l.completion; delete l.doneAt; l.completionChangedAt = T3;
    const s2 = mergeExtensionData(s, ext(LESSONS, w));
    expect(lec(s2, 'L1').done).toBe(false);
  });
  it('legacy `completed` is ignored on a lecture that already has a completion change', () => {
    const s0 = linkedState();
    s0.lectures[0].completionChangedAt = T1;
    const s = mergeExtensionData(s0, ext(LESSONS, [rec('L1', { durationSec: 3600, completed: true })]));
    expect(lec(s, 'L1').done).toBe(false);
  });
  it('legacy completed + events: events take precedence, no double application', () => {
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, completed: true, events: [ev('e1', 'complete', T1), ev('e2', 'uncomplete', T2, 'overlay')] })]));
    expect(lec(s, 'L1').done).toBe(false);
  });
  it('completion does not inflate coverage', () => {
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, coveredSec: 600, events: [ev('e1', 'complete', T1, 'overlay')] })]));
    expect(lec(s, 'L1').done).toBe(true);
    expect(lec(s, 'L1').watchedFraction).toBeCloseTo(600 / 3600, 3);
  });
  it('duplicate event ids are applied once; unknown event types are ignored', () => {
    const events = [ev('e1', 'complete', T1), ev('e1', 'complete', T1), { id: 'x', type: 'explode', source: 'app', at: T3 } as never];
    const s = mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { durationSec: 3600, events })]));
    expect(lec(s, 'L1').done).toBe(true);
    expect(lec(s, 'L1').completionChangedAt).toBe(T1);
  });
  it('events with invalid timestamps do not throw or corrupt state', () => {
    expect(() => mergeExtensionData(linkedState(), ext(LESSONS, [rec('L1', { events: [ev('e1', 'complete', 'not a date')] })]))).not.toThrow();
  });
});

describe('sync: moodle sheets', () => {
  it('re-import does not duplicate sheets', () => {
    let s = mergeExtensionData(linkedState(), ext(null, [], moodle()));
    expect(s.sheets.length).toBe(2);
    s = mergeExtensionData(s, ext(null, [], moodle()));
    s = mergeExtensionData(s, ext(null, [], moodle()));
    expect(s.sheets.length).toBe(2);
    expect(new Set(s.sheets.map((x) => x.id)).size).toBe(2);
  });
  it('re-import does not overwrite user edits (title, estMin, progress, done, dueDate, afterLecture)', () => {
    let s = mergeExtensionData(linkedState(), ext(null, [], moodle()));
    s = clone(s);
    const sh = s.sheets.find((x) => x.url === 'https://m/1')!;
    Object.assign(sh, { title: 'My sheet', estMin: 77, progress: 0.4, done: true, dueDate: '2027-02-02', afterLecture: 1, doneAt: T1 });
    const before = clone(sh);
    const s2 = mergeExtensionData(s, ext(null, [], moodle()));
    expect(s2.sheets.find((x) => x.url === 'https://m/1')).toEqual(before);
    expect(s2).toBe(s);
  });
  it('a removed-then-readded sheet keeps working and a sheet that vanished from Moodle is not deleted', () => {
    let s = mergeExtensionData(linkedState(), ext(null, [], moodle()));
    s = mergeExtensionData(s, ext(null, [], moodle({ items: [] })));
    expect(s.sheets.length).toBe(2);
  });
  it('non-sheet items (quiz, resource) are never imported as sheets', () => {
    const m = moodle({ items: [
      { id: '4', courseId: 77, kind: 'quiz', title: 'Quiz 1', url: 'https://m/q' },
      { id: '5', courseId: 77, kind: 'resource', title: 'Notes', url: 'https://m/n' },
    ] });
    expect(mergeExtensionData(linkedState(), ext(null, [], m)).sheets.length).toBe(0);
  });
  it('a sheet with an unparseable due date is imported without a dueDate (no throw)', () => {
    const m = moodle({ items: [{ id: '1', courseId: 77, kind: 'sheet', title: 'Sheet 1', url: 'https://m/1', dueISO: 'garbage' }] });
    const s = mergeExtensionData(linkedState(), ext(null, [], m));
    expect(s.sheets[0].dueDate).toBeUndefined();
  });
  it('a sheet with unrelated course id is not attached to the wrong module', () => {
    const m = moodle();
    m.courses[0].id = 999; m.courses[0].fullname = 'Underwater Basketry'; m.courses[0].shortname = 'UB';
    expect(mergeExtensionData(linkedState(), ext(null, [], m)).sheets.length).toBe(0);
  });
});
