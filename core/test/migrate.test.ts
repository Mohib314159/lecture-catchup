import { describe, expect, it } from 'vitest';
import { MigrationError, SCHEMA_VERSION, migrateState, sampleStateWithHistory, DEFAULT_PREFS, type AppState } from '../src';

/**
 * What 0.1.0 wrote for the user's OWN backlog: schema 1, no prefs/bookmarks/notes/confusions, done
 * lectures at 100% with no completion (0.1.0's "completed through lecture N" set no time). Built from
 * the sample's shape with user-style ids, so it is not the demo sample.
 */
function v1Fixture(): Record<string, unknown> {
  const s = JSON.parse(JSON.stringify(sampleStateWithHistory('2026-12-01')).replace(/"sample-/g, '"u-')) as Record<string, unknown>;
  for (const k of ['prefs', 'bookmarks', 'notes', 'confusions', 'resourceEdits', 'inbox', 'isSample']) delete s[k];
  for (const key of ['modules', 'lectures', 'sheets', 'sessions']) {
    for (const x of s[key] as Record<string, unknown>[]) {
      delete x.sample;
      delete x.origin;
    }
  }
  s.version = 1;
  s.updatedAt = '2026-12-10T09:00:00.000Z';
  s.futureUnknownField = { keep: 'me', n: [1, 2, 3] };
  const mods = s.modules as Record<string, unknown>[];
  mods[0].code = 'MA3A6';
  mods[0].echoSectionId = 'abc-123';
  mods[0].customNote = 'unknown module field';
  const lecs = s.lectures as Record<string, unknown>[];
  lecs[0].doneAt = '2026-12-02T10:00:00.000Z';
  lecs[0].source = 'echo360';
  lecs[0].echoLessonId = 'G_x_2026-10-06';
  lecs[0].url = 'https://echo360.org.uk/lesson/G_x/classroom';
  lecs[0].mystery = 42;
  lecs[1].source = 'manual';
  lecs[1].actualMin = 33;
  const shs = s.sheets as Record<string, unknown>[];
  shs[0].dueDate = '2026-12-20';
  shs[0].extra = 'x';
  (s.availability as Record<string, unknown>).overrides = { '2026-12-25': 0 };
  (s.settings as Record<string, unknown>).targetWeeks = 5;
  return s;
}

describe('migrateState from 0.1.0 data', () => {
  it('is lossless for modules, lectures, sheets, sessions, settings and availability', () => {
    const v1 = v1Fixture();
    const out = migrateState(JSON.parse(JSON.stringify(v1)));
    expect(out.version).toBe(SCHEMA_VERSION);
    expect(out.modules).toEqual(v1.modules);
    expect(out.sheets).toEqual(v1.sheets);
    expect(out.sessions).toEqual(v1.sessions);
    expect(out.settings).toEqual(v1.settings);
    expect(out.availability).toEqual(v1.availability);
    expect(out.lectures.length).toBe((v1.lectures as unknown[]).length);
    // every lecture keeps all of its old fields with the same values
    (v1.lectures as Record<string, unknown>[]).forEach((old, i) => {
      for (const [k, v] of Object.entries(old)) expect((out.lectures[i] as unknown as Record<string, unknown>)[k]).toEqual(v);
    });
  });

  it('keeps unknown extra fields at every level', () => {
    const out = migrateState(v1Fixture()) as unknown as Record<string, unknown>;
    expect(out.futureUnknownField).toEqual({ keep: 'me', n: [1, 2, 3] });
    expect((out.modules as Record<string, unknown>[])[0].customNote).toBe('unknown module field');
    expect((out.lectures as Record<string, unknown>[])[0].mystery).toBe(42);
    expect((out.sheets as Record<string, unknown>[])[0].extra).toBe('x');
    expect(out.updatedAt).toBe('2026-12-10T09:00:00.000Z');
  });

  it('adds the v2 collections and default preferences without touching user data', () => {
    const out = migrateState(v1Fixture());
    expect(out.prefs).toEqual({ ...DEFAULT_PREFS, tracking: { ...DEFAULT_PREFS.tracking, autoAdvance: false }, fullscreenDefaultApplied: true, outroOffApplied: true });
    expect(out.bookmarks).toEqual([]);
    expect(out.notes).toEqual([]);
    expect(out.confusions).toEqual([]);
    expect(out.resourceEdits).toEqual({});
    expect(out.inbox).toEqual({ seen: {}, dismissed: {} });
  });

  it('switches the outro and the jump to the next lecture off once, and keeps a later choice', () => {
    const v = { ...v1Fixture(), version: 3, prefs: { ...DEFAULT_PREFS, tracking: { ...DEFAULT_PREFS.tracking, finalWindowMin: 5, autoAdvance: true, moduleOverrides: { m1: { outroMin: 3 } } } } };
    const once = migrateState(v);
    expect(once.prefs!.tracking).toMatchObject({ finalWindowMin: 0, autoAdvance: false, moduleOverrides: { m1: { outroMin: 3 } } });
    const chosen = { ...once, prefs: { ...once.prefs!, tracking: { ...once.prefs!.tracking, finalWindowMin: 5, autoAdvance: true } } };
    expect(migrateState(chosen).prefs!.tracking).toMatchObject({ finalWindowMin: 5, autoAdvance: true });
  });

  it('gives completed lectures a completion record but leaves completionChangedAt unset', () => {
    const out = migrateState(v1Fixture());
    const done = out.lectures.filter((l) => l.done);
    expect(done.length).toBeGreaterThan(0);
    for (const l of done) {
      expect(l.completion).toBeDefined();
      expect(l.completionChangedAt).toBeUndefined();
      expect(l.watchedFraction).toBe(1);
    }
    expect(out.lectures[0].completion).toEqual({ source: 'coverage', at: '2026-12-02T10:00:00.000Z' });
    expect(out.lectures[1].completion?.source).toBe('app');
    expect(out.lectures.filter((l) => !l.done).every((l) => !l.completion)).toBe(true);
  });

  it('does not overwrite an existing completion record', () => {
    const v = v1Fixture();
    (v.lectures as Record<string, unknown>[])[0].completion = { source: 'overlay', at: '2026-12-03T00:00:00.000Z' };
    expect(migrateState(v).lectures[0].completion).toEqual({ source: 'overlay', at: '2026-12-03T00:00:00.000Z' });
  });

  it('preserves partial user preferences and fills the rest', () => {
    const v = { ...v1Fixture(), version: 2, prefs: { tracking: { coverageThreshold: 0.8 }, library: { maxCacheMB: 123 } } };
    const out = migrateState(v);
    expect(out.prefs?.tracking.coverageThreshold).toBe(0.8);
    expect(out.prefs?.tracking.finalWindowMin).toBe(0);
    expect(out.prefs?.library.maxCacheMB).toBe(123);
    expect(out.prefs?.tutor.unlockMin).toEqual([10, 20, 40]);
  });

  it('gives a lecture with no length the usual 50 minutes, so it is planned and counted', () => {
    const s = migrateState({ modules: [{ id: 'm', name: 'M' }], sheets: [], lectures: [0, NaN, undefined, null, 35].map((durationMin, i) => ({ id: `l${i}`, moduleId: 'm', index: i, title: 'L', durationMin })) });
    expect(s.lectures.map((l) => l.durationMin)).toEqual([50, 50, 50, 50, 35]);
    expect(migrateState(s)).toEqual(s);
  });

  it('is idempotent', () => {
    const once = migrateState(v1Fixture());
    const twice = migrateState(once);
    const thrice = migrateState(JSON.parse(JSON.stringify(twice)));
    expect(twice).toEqual(once);
    expect(thrice).toEqual(once);
  });

  it('does not mutate its input', () => {
    const v = v1Fixture();
    const copy = JSON.parse(JSON.stringify(v));
    migrateState(v);
    expect(v).toEqual(copy);
  });

  it('treats a missing version as schema 1', () => {
    const v = v1Fixture();
    delete v.version;
    expect(migrateState(v).version).toBe(SCHEMA_VERSION);
  });

  it('fills a missing availability or settings block rather than crashing, without replacing saved values', () => {
    const v = v1Fixture();
    delete v.availability;
    delete (v.settings as Record<string, unknown>).bufferDays;
    const out = migrateState(v);
    expect(out.availability.weekly).toHaveLength(7);
    expect(out.settings.bufferDays).toBe(1);
    expect(out.settings.targetWeeks).toBe(5);
  });
});

describe('migrateState rejects bad input with a readable error', () => {
  it('newer schema', () => {
    const v = { ...v1Fixture(), version: SCHEMA_VERSION + 1 };
    expect(() => migrateState(v)).toThrow(MigrationError);
    expect(() => migrateState(v)).toThrow(/newer version/i);
  });
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'hello'],
    ['a number', 42],
    ['an array', []],
    ['empty object', {}],
    ['a different JSON', { foo: 'bar' }],
    ['modules not an array', { modules: {}, lectures: [], sheets: [] }],
    ['lectures missing', { modules: [], sheets: [] }],
    ['entries that are not objects', { modules: [1, 2], lectures: [], sheets: [] }],
    ['lectures without ids', { modules: [], lectures: [{ title: 'x' }], sheets: [] }],
    ['a non-numeric version', { ...v1Fixture(), version: 'two' }],
    ['version zero', { ...v1Fixture(), version: 0 }],
    ['a fractional version', { ...v1Fixture(), version: 1.5 }],
  ])('garbage: %s', (_n, input) => {
    expect(() => migrateState(input)).toThrow(MigrationError);
    try {
      migrateState(input);
    } catch (e) {
      expect((e as Error).message.length).toBeGreaterThan(10);
      expect((e as Error).name).toBe('MigrationError');
    }
  });
});

describe('current-schema data', () => {
  it('migrates the sample to itself', () => {
    const s = migrateState(sampleStateWithHistory('2026-12-01'));
    expect(migrateState(s)).toEqual(s);
    const _t: AppState = s;
    void _t;
  });
});
