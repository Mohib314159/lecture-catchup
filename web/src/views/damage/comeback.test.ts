import { describe, expect, it } from 'vitest';
import { addDays, emptyState, type AppState, type CompletionSource, type Lecture } from '@core';
import { pick } from '../../share/cards/pad';
import { comebackFacts, comebackOf } from './comeback';

const T = '2026-12-20';
const at = (day: string) => new Date(`${day}T15:00:00`).toISOString();
let n = 0;
/** A lecture that came out `out` days ago, finished `done` days ago. */
const lec = (out: number | null, done?: number, source: CompletionSource | null = 'coverage', moduleId = 'm'): Lecture => ({
  id: `l${++n}`, moduleId, index: n, title: `L${n}`, durationMin: 50, watchedFraction: 0, source: 'echo360', done: done !== undefined,
  ...(out === null ? {} : { recordedAt: at(addDays(T, -out)) }),
  ...(done === undefined ? {} : { doneAt: at(addDays(T, -done)), ...(source ? { completion: { source, at: at(addDays(T, -done)) } } : {}) }),
});
const of = (lectures: Lecture[]): AppState => ({
  ...emptyState(T),
  modules: [{ id: 'm', name: 'Psychology', color: '#888', priority: 2, playbackSpeed: 1, overhead: 0 }, { id: 'old', name: 'Old', color: '#888', priority: 2, playbackSpeed: 1, overhead: 0, archived: true }],
  lectures,
});
const many = (k: number, make: () => Lecture) => Array.from({ length: k }, make);
const steady = () => [...many(6, () => lec(60)), lec(60, 30), lec(60, 20), lec(60, 12), lec(60, 5)];

describe('then and now', () => {
  it('counts each day from the dates written down, and only those days', () => {
    const c = comebackOf(of([...steady(), lec(15)]), T)!;
    expect(c.from).toEqual({ date: addDays(T, -30), left: 9 });
    expect(c.now).toBe(7);
    expect(c.watched).toBe(3);
    expect(c.points).toEqual([[-30, 9], [-20, 8], [-15, 9], [-12, 8], [-5, 7], [0, 7]].map(([d, left]) => ({ date: addDays(T, d), left })));
    expect(comebackFacts(c)).toMatchObject({ then: { day: '20 November', left: 9 }, now: 7, watched: 3 });
  });

  it('is not offered before two real days a week apart', () => {
    expect(comebackOf(of(many(5, () => lec(60))), T)).toBeNull();
    expect(comebackOf(of([...many(5, () => lec(60)), lec(60, 30)]), T)).toBeNull();
    expect(comebackOf(of([...many(5, () => lec(60)), lec(60, 9), lec(60, 3)]), T)).toBeNull();
    expect(comebackOf(of([...many(5, () => lec(60)), lec(60, 10), lec(60, 3)]), T)).not.toBeNull();
  });

  it('is not offered when the number did not go down', () => {
    expect(comebackOf(of([...many(5, () => lec(60)), lec(60, 30), lec(60, 5), ...many(3, () => lec(4))]), T)).toBeNull();
  });

  it('does not count bulk ticks, imports or archived modules as watched, or as ever behind', () => {
    const real = comebackOf(of(steady()), T);
    const sources: (CompletionSource | null)[] = ['bulk', 'import', null];
    const extra = [...sources.flatMap((s) => many(9, () => lec(60, 8, s))), ...many(9, () => lec(60, 8, 'app', 'old'))];
    expect(comebackOf(of([...steady(), ...extra]), T)).toEqual(real);
    expect(comebackOf(of([...many(6, () => lec(60)), ...many(9, () => lec(60, 30, 'bulk')), ...many(9, () => lec(60, 8, 'bulk'))]), T)).toBeNull();
  });

  it('is not offered when a date is missing', () => expect(comebackOf(of([...steady(), lec(null)]), T)).toBeNull());

  it('shows only recorded days as piles', () => {
    const { points } = comebackFacts(comebackOf(of(steady()), T)!);
    const piles = pick(points, 4);
    for (const p of piles) expect(points).toContain(p);
    expect([piles[0], piles.at(-1)]).toEqual([points[0], points.at(-1)]);
  });
});
