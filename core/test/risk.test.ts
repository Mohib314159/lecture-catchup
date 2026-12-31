/** Deadline risk: levels, numbers, competing deadlines, Moodle events and concrete suggestions. */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'Europe/London';

import { describe, it, expect } from 'vitest';
import {
  buildPlan,
  deadlineRisks,
  type AppState,
  type Lecture,
  type Module,
  type MoodleEvent,
  type ProblemSheet,
  type WeeklyMinutes,
} from '../src';
import { eventDueDate } from '../src/risk';

const TODAY = '2026-12-18'; // a Friday
const flat = (n: number) => [n, n, n, n, n, n, n] as WeeklyMinutes;
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const mod = (id: string, over: Partial<Module> = {}): Module => ({ id, name: `Mod ${id}`, color: '#8B9CF7', priority: 2, playbackSpeed: 2, overhead: 0.5, ...over });
// 60 min at 2x with 50% overhead = 45 planned minutes per lecture.
const lec = (m: string, i: number, over: Partial<Lecture> = {}): Lecture => ({ id: `${m}-l${i}`, moduleId: m, index: i, title: `L${i}`, durationMin: 60, watchedFraction: 0, done: false, source: 'manual', ...over });
const sheet = (m: string, k: number, over: Partial<ProblemSheet> = {}): ProblemSheet => ({ id: `${m}-s${k}`, moduleId: m, title: `Sheet ${k}`, estMin: 120, progress: 0, done: false, source: 'manual', ...over });
const state = (over: Partial<AppState> = {}): AppState => ({
  version: 2,
  modules: [mod('m1')],
  lectures: [],
  sheets: [],
  availability: { weekly: flat(300), overrides: {} },
  settings: { startDate: TODAY, targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
  sessions: [],
  ...over,
});

describe('levels', () => {
  it('nothing due -> no risks', () => {
    expect(deadlineRisks(state({ lectures: range(3).map((i) => lec('m1', i)), sheets: [sheet('m1', 1)] }), TODAY)).toEqual([]);
  });

  it('ok: comfortable deadline, with the work broken down', () => {
    const s = state({ lectures: range(6).map((i) => lec('m1', i)), sheets: [sheet('m1', 1, { afterLecture: 2, dueDate: '2026-12-28' })] });
    const [r] = deadlineRisks(s, TODAY);
    expect(r).toMatchObject({ id: 'm1-s1', level: 'ok', confirmed: true, requiredMin: 210, prereqMin: 90, prereqLectures: 2, itemMin: 120, shortfallMin: 0, kind: 'sheet', workKnown: true });
    expect(r.availableMin).toBe(11 * 300);
    expect(r.detail).toMatch(/3h 30m \(2 lectures \+ the sheet\)/);
    expect(r.suggestions).toEqual([]);
  });

  it('tight: fits only because the plan puts it first (competing higher-priority module)', () => {
    const s = state({
      availability: { weekly: flat(200), overrides: {} },
      modules: [mod('m1', { priority: 3 }), mod('m2', { priority: 1 })],
      lectures: [...range(30).map((i) => lec('m1', i)), ...range(4).map((i) => lec('m2', i))],
      sheets: [sheet('m2', 1, { afterLecture: 4, dueDate: '2026-12-20' }), sheet('m1', 1, { afterLecture: 2 })],
    });
    const p = buildPlan(s, TODAY);
    const last = p.days.filter((d) => d.tasks.some((t) => t.refId === 'm2-s1')).at(-1)!.date;
    expect(last <= '2026-12-20').toBe(true); // the scheduler meets a deadline that fits
    const [r] = deadlineRisks(s, TODAY, undefined, { plan: p });
    expect(r.level).toBe('tight');
    expect(r.planFinish).toBe(last);
    expect(r.suggestions[0]).toMatch(/Little slack/);
  });

  it('at-risk: fits at best but not as planned; suggestions are simulated', () => {
    const s = state({ lectures: range(8).map((i) => lec('m1', i)), sheets: [sheet('m1', 1, { afterLecture: 8, dueDate: '2026-12-22' })] });
    // A plan that stops after one day leaves the sheet unplanned.
    const short = buildPlan(s, TODAY, { maxDays: 1 });
    const [r] = deadlineRisks(s, TODAY, undefined, { plan: short });
    expect(r.level).toBe('at-risk');
    expect(r.shortfallMin).toBe(0);
    expect(r.planFinish).toBeNull();
    expect(r.suggestions.join(' ')).toMatch(/Prioritise Mod m1|Add \d+/);
    expect(r.fix).toBeDefined();
    // The cache is per plan: the real plan gives a different answer.
    expect(deadlineRisks(s, TODAY)[0].level).not.toBe('at-risk');
  });

  it('impossible: shortfall, extra minutes per day and reduce-scope suggestions', () => {
    const s = state({ availability: { weekly: flat(60), overrides: {} }, lectures: range(4).map((i) => lec('m1', i)), sheets: [sheet('m1', 1, { afterLecture: 4, dueDate: '2026-12-19' })] });
    const [r] = deadlineRisks(s, TODAY);
    expect(r).toMatchObject({ level: 'impossible', requiredMin: 300, availableMin: 120, shortfallMin: 180 });
    expect(r.fix?.extraMinPerDay).toBe(90);
    expect(r.suggestions[0]).toBe('Add about 1h 30m a day until Sat 19 Dec (2 days).');
    expect(r.suggestions.some((x) => /^Reduce scope: about 3h won't fit/.test(x))).toBe(true);
  });

  it('overdue: never pretends it still fits; suggests clearing the date', () => {
    const s = state({ lectures: [lec('m1', 1)], sheets: [sheet('m1', 1, { afterLecture: 1, dueDate: '2026-12-16' })] });
    const [r] = deadlineRisks(s, TODAY);
    expect(r.level).toBe('overdue');
    expect(r.availableMin).toBe(0);
    expect(r.suggestions.join(' ')).toMatch(/clear its due date/);
  });

  it('done sheets, archived modules and nonsense dates are ignored', () => {
    const s = state({
      modules: [mod('m1'), mod('m2', { archived: true })],
      lectures: [lec('m1', 1), lec('m2', 1)],
      sheets: [sheet('m1', 1, { dueDate: '2026-12-20', done: true }), sheet('m2', 1, { dueDate: '2026-12-20' }), sheet('m1', 2, { dueDate: 'soon' })],
    });
    expect(deadlineRisks(s, TODAY)).toEqual([]);
  });

  it('busy calendar time reduces the time available', () => {
    const base = state({ lectures: range(2).map((i) => lec('m1', i)), sheets: [sheet('m1', 1, { afterLecture: 2, dueDate: '2026-12-19' })] });
    const busy = { ...base, availability: { ...base.availability, busy: { '2026-12-18': 300, '2026-12-19': 200 } } };
    expect(deadlineRisks(base, TODAY)[0].availableMin).toBe(600);
    const [r] = deadlineRisks(busy, TODAY);
    expect(r.availableMin).toBe(100);
    expect(r.level).toBe('impossible');
  });
});

describe('competing deadlines', () => {
  it("earlier deadlines' work is taken out of the time for later ones", () => {
    const s = state({
      modules: [mod('m1'), mod('m2')],
      lectures: [lec('m1', 1), lec('m2', 1)],
      sheets: [sheet('m1', 1, { afterLecture: 1, dueDate: '2026-12-19', estMin: 300 }), sheet('m2', 1, { afterLecture: 1, dueDate: '2026-12-20', estMin: 300 })],
    });
    const rs = deadlineRisks(s, TODAY);
    const first = rs.find((r) => r.id === 'm1-s1')!;
    const second = rs.find((r) => r.id === 'm2-s1')!;
    expect(first.competingMin).toBe(0);
    expect(second.competingMin).toBe(345);
    expect(second.availableMin).toBe(900 - 345);
  });

  it('with nothing left after earlier deadlines, says so in words, not "about 0m"', () => {
    const s = state({
      availability: { weekly: flat(60), overrides: {} },
      modules: [mod('m1'), mod('m2')],
      sheets: [sheet('m1', 1, { dueDate: '2026-12-19', estMin: 300 }), sheet('m2', 1, { dueDate: '2026-12-20', estMin: 100 })],
    });
    const second = deadlineRisks(s, TODAY).find((r) => r.id === 'm2-s1')!;
    expect(second.availableMin).toBe(0);
    expect(second.detail).toMatch(/; no study time is left before .+ after earlier deadlines\.$/);
    const none = deadlineRisks({ ...s, availability: { weekly: flat(0), overrides: {} } }, TODAY).find((r) => r.id === 'm1-s1')!;
    expect(none.detail).toMatch(/; no study time before [^;]+\.$/);
  });

  it('sorted by severity, then date', () => {
    const s = state({
      availability: { weekly: flat(60), overrides: {} },
      modules: [mod('m1'), mod('m2')],
      lectures: [lec('m1', 1), lec('m2', 1)],
      sheets: [
        sheet('m1', 1, { afterLecture: 1, dueDate: '2027-02-01' }),
        sheet('m2', 1, { afterLecture: 1, dueDate: '2026-12-18', estMin: 200 }),
        sheet('m1', 2, { dueDate: '2026-12-10' }),
      ],
    });
    expect(deadlineRisks(s, TODAY).map((r) => r.level)).toEqual(['overdue', 'impossible', 'ok']);
  });
});

describe('Moodle events', () => {
  const s = state({
    modules: [mod('m1', { moodleCourseId: 42 })],
    lectures: [lec('m1', 1, { recordedAt: '2026-12-01T10:00:00Z' }), lec('m1', 2, { recordedAt: '2026-12-30T10:00:00Z' })],
    sheets: [sheet('m1', 1, { title: 'Problem Sheet 3', url: 'https://moodle.warwick.ac.uk/mod/assign/view.php?id=9', dueDate: '2027-01-05' })],
  });
  const ev = (over: Partial<MoodleEvent>): MoodleEvent => ({ id: 1, courseId: 42, name: 'Assignment 1 is due', dueISO: '2026-12-22T12:00:00Z', modulename: 'assign', ...over });

  it('events that are already sheets (same url or title) are not counted twice', () => {
    const rs = deadlineRisks(s, TODAY, [
      ev({ id: 2, name: 'Problem Sheet 3 is due', dueISO: '2027-01-05T12:00:00Z' }),
      ev({ id: 3, name: 'Other', url: 'https://moodle.warwick.ac.uk/mod/assign/view.php?id=9' }),
    ]);
    expect(rs.map((r) => r.id)).toEqual(['m1-s1']);
  });

  it('an event deadline uses its Moodle date, lectures recorded before it, and says its own work is unknown', () => {
    const rs = deadlineRisks(s, TODAY, [ev({ id: 7 })]);
    const r = rs.find((x) => x.id === 'moodle-event:7')!;
    expect(r).toMatchObject({ title: 'Assignment 1', dueDate: '2026-12-22', kind: 'event', workKnown: false, prereqLectures: 1, requiredMin: 45, moduleId: 'm1', confirmed: true });
    expect(r.suggestions.join(' ')).toMatch(/Add it as a sheet/);
  });

  it('skips past events, opening times and non-assessment events; midnight belongs to the day before', () => {
    const rs = deadlineRisks(s, TODAY, [
      ev({ id: 10, dueISO: '2026-12-10T12:00:00Z' }),
      ev({ id: 11, name: 'Quiz opens' }),
      ev({ id: 12, modulename: 'forum' }),
    ]);
    expect(rs.map((r) => r.id)).toEqual(['m1-s1']);
    expect(eventDueDate('2026-12-23T00:00:00Z')).toBe('2026-12-22');
    expect(eventDueDate('nope')).toBeNull();
  });
});
