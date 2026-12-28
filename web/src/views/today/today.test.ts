import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, toISODate, type AppState, type Lecture } from '@core';
import { getState, mutate } from '../../state/store';
import { toggleRow } from './complete';
import { ledger } from './ledger';
import { buildTodayModel, progressWords } from './model';
import { recentActivity, timeAgo, todayStats } from './stats';
import { buildPlan } from '@core';

const TODAY = toISODate(new Date());
const ledgerEntries = () => ledger.entries(TODAY);
const at = (h: number, date = TODAY) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, h, 0, 0).toISOString();
};
const lec = (i: number, over: Partial<Lecture> = {}): Lecture => ({ id: `l${i}`, moduleId: 'm1', index: i, title: `Lecture ${i}`, durationMin: 60, watchedFraction: 0, done: false, source: 'manual', ...over });
const base = (over: Partial<AppState> = {}): AppState => ({
  version: 2,
  modules: [{ id: 'm1', name: 'Analysis', color: '#8B9CF7', priority: 2, playbackSpeed: 2, overhead: 0.5 }],
  lectures: [],
  sheets: [],
  availability: { weekly: [300, 300, 300, 300, 300, 300, 300], overrides: {} },
  settings: { startDate: TODAY, targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  sessions: [],
  ...over,
});

describe('Today: unticking never resets measured coverage', () => {
  it('a lecture finished elsewhere keeps its watched fraction when unticked here', () => {
    mutate(() =>
      base({
        lectures: [lec(1, { done: true, doneAt: at(9), watchedFraction: 0.62, completion: { source: 'overlay', at: at(9) } }), lec(2)],
      }),
    );
    const s = getState();
    const model = buildTodayModel(s, buildPlan(s, TODAY), [], null);
    const row = model.rows.find((r) => r.refId === 'l1' && r.done)!;
    expect(row.entry).toBeUndefined(); // not ticked here: no ledger entry to restore from
    toggleRow(row, TODAY);
    const l1 = getState().lectures.find((l) => l.id === 'l1')!;
    expect(l1.done).toBe(false);
    expect(l1.watchedFraction).toBe(0.62);
  });

  it('a whole block ticked and unticked restores done state without touching coverage', () => {
    mutate(() => base({ lectures: [lec(1, { watchedFraction: 0.3 }), lec(2)] }));
    const s = getState();
    const row = buildTodayModel(s, buildPlan(s, TODAY), [], null).rows.find((r) => r.refId === 'l1')!;
    toggleRow(row, TODAY);
    expect(getState().lectures.find((l) => l.id === 'l1')).toMatchObject({ done: true, watchedFraction: 0.3 });
    const s2 = getState();
    const done = buildTodayModel(s2, buildPlan(s2, TODAY), [], null).rows.find((r) => r.refId === 'l1' && r.done)!;
    toggleRow(done, TODAY);
    expect(getState().lectures.find((l) => l.id === 'l1')).toMatchObject({ done: false, watchedFraction: 0.3 });
  });

  it('coverage leaves the intro out, and the outro where one is set, and an unticked but watched lecture says why', () => {
    mutate(() => base({ lectures: [lec(1, { echoLessonId: 'e1', completionChangedAt: at(9) }), lec(2, { echoLessonId: 'e2' })], prefs: { ...DEFAULT_PREFS, tracking: { ...DEFAULT_PREFS.tracking, finalWindowMin: 5 } } }));
    const s = getState();
    const w = (lessonId: string, intervals: [number, number][]) => ({ lessonId, durationSec: 3600, coveredSec: intervals.reduce((a, [x, y]) => a + y - x, 0), intervals });
    const ext = { echoSections: {}, watch: { e1: w('e1', [[300, 3300]]), e2: w('e2', [[300, 1800]]) } } as never;
    const rows = buildTodayModel(s, buildPlan(s, TODAY), [], ext).rows;
    const l1 = rows.find((r) => r.refId === 'l1')!;
    expect(l1.watchedFraction).toBe(1);
    expect(l1.coverageNote).toBe('Watched 100% · unticked by you');
    const l2 = rows.find((r) => r.refId === 'l2')!;
    expect(l2.watchedFraction).toBeCloseTo(0.5, 5);
    expect(l2.coverageNote).toBeUndefined();
  });

  it('ticking goes through the completion rules (provenance and completionChangedAt)', () => {
    mutate(() => base({ lectures: [lec(1), lec(2)] }));
    const s = getState();
    toggleRow(buildTodayModel(s, buildPlan(s, TODAY), [], null).rows.find((r) => r.refId === 'l1')!, TODAY);
    const l1 = getState().lectures.find((l) => l.id === 'l1')!;
    expect(l1.completion?.source).toBe('app');
    expect(l1.completionChangedAt).toBeTruthy();
  });

  it('a partial tick and its undo change only manualFraction, never measured coverage', () => {
    for (const e of ledger.entries(TODAY)) ledger.remove(TODAY, e.at); // entries from earlier tests share storage
    // A 5h recording at 1x splits into blocks over several days.
    mutate(() => base({ modules: [{ id: 'm1', name: 'Analysis', color: '#8B9CF7', priority: 2, playbackSpeed: 1, overhead: 0.5 }], lectures: [lec(1, { durationMin: 300, watchedFraction: 0.1 })] }));
    const s = getState();
    const partial = buildTodayModel(s, buildPlan(s, TODAY), [], null).rows.find((r) => r.refId === 'l1' && r.isPartial)!;
    expect(partial).toBeTruthy();
    toggleRow(partial, TODAY);
    const ticked = getState().lectures.find((l) => l.id === 'l1')!;
    expect(ticked.watchedFraction).toBe(0.1);
    // The block is a share of what was left (90%), so ticking it leaves exactly the rest of the plan to do.
    expect(ticked.manualFraction).toBeCloseTo(0.1 + partial.fraction * 0.9, 3);
    expect(450 * (1 - ticked.manualFraction!)).toBeCloseTo(450 * 0.9 - partial.minutes, 0);
    const s2 = getState();
    const doneRow = buildTodayModel(s2, buildPlan(s2, TODAY), ledgerEntries(), null).rows.find((r) => r.refId === 'l1' && r.done)!;
    toggleRow(doneRow, TODAY);
    const undone = getState().lectures.find((l) => l.id === 'l1')!;
    expect(undone.watchedFraction).toBe(0.1);
    expect(undone.manualFraction ?? 0).toBe(0);
  });

  it('undoing a partial block leaves newer measured coverage alone', () => {
    for (const e of ledger.entries(TODAY)) ledger.remove(TODAY, e.at);
    mutate(() => base({ modules: [{ id: 'm1', name: 'Analysis', color: '#8B9CF7', priority: 2, playbackSpeed: 1, overhead: 0.5 }], lectures: [lec(1, { durationMin: 300 })] }));
    const s = getState();
    const partial = buildTodayModel(s, buildPlan(s, TODAY), [], null).rows.find((r) => r.refId === 'l1' && r.isPartial)!;
    toggleRow(partial, TODAY);
    // The extension then measures more coverage; the undo must leave it alone.
    mutate((st) => ({ ...st, lectures: st.lectures.map((l) => (l.id === 'l1' ? { ...l, watchedFraction: 0.9 } : l)) }));
    const s2 = getState();
    const doneRow = buildTodayModel(s2, buildPlan(s2, TODAY), ledgerEntries(), null).rows.find((r) => r.refId === 'l1' && r.done)!;
    toggleRow(doneRow, TODAY);
    expect(getState().lectures.find((l) => l.id === 'l1')!.watchedFraction).toBe(0.9);
  });
});

describe('Today stats', () => {
  const s = base({
    lectures: [
      lec(1, { done: true, doneAt: at(10), completion: { source: 'coverage', at: at(10) } }),
      lec(2, { done: true, doneAt: at(11), completion: { source: 'app', at: at(11) } }),
      lec(3, { done: true, doneAt: at(8), completion: { source: 'bulk', at: at(8) } }),
      lec(4),
    ],
    sessions: [
      { id: 'a', date: TODAY, kind: 'lecture', refId: 'l1', moduleId: 'm1', minutes: 40, startedAt: at(9), endedAt: at(10), source: 'timer' },
      { id: 'b', date: TODAY, kind: 'lecture', refId: 'l4', moduleId: 'm1', minutes: 20, startedAt: at(12), source: 'timer' },
    ],
  });

  it('counts lectures by how they were finished, leaving bulk marking out', () => {
    const t = todayStats(s, buildPlan(s, TODAY), TODAY, null);
    expect(t).toMatchObject({ weekLectures: 2, weekWatched: 1, weekMarked: 1, weekStudyMin: 60, weekVideoMin: null, lecturesLeft: 1 });
  });

  it('recent activity folds a completion into that day\'s session and skips bulk marking', () => {
    const items = recentActivity(s, 10);
    expect(items.map((i) => [i.refId, i.minutes, i.completed])).toEqual([
      ['l4', 20, false],
      ['l2', null, true],
      ['l1', 40, true],
    ]);
  });

  it('time ago is plain', () => {
    const now = new Date(Date.parse(at(12)) + 30 * 60_000);
    expect(timeAgo({ at: Date.parse(at(12)), date: TODAY }, now, TODAY, (d) => d)).toBe('30 min ago');
    expect(timeAgo({ at: null, date: '2000-01-01' }, now, TODAY, () => 'Sat 1 Jan')).toBe('Sat 1 Jan');
  });
});

describe('Today: the words for a part-done lecture', () => {
  it('says watched for measured coverage and marked done for a partial tick', () => {
    mutate(() => base({ lectures: [lec(1, { watchedFraction: 0.42 }), lec(2, { manualFraction: 0.42 }), lec(3, { watchedFraction: 0.6, manualFraction: 0.42 })] }));
    const s = getState();
    const rows = buildTodayModel(s, buildPlan(s, TODAY), [], null).rows;
    const words = (id: string) => progressWords(rows.find((r) => r.refId === id)!);
    expect(words('l1')).toBe('42% watched');
    expect(words('l2')).toBe('42% marked done');
    expect(words('l3')).toBe('60% watched');
  });
});
