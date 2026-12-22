import { describe, it, expect } from 'vitest';
import { deriveInbox, unreadCount, findExistingSheet } from '../src/inbox';
import type { DeadlineRisk } from '../src/risk';
import { migrateState, sampleState, type AppState, type ExtensionData, type LibraryResource } from '../src';

const NOW = '2026-12-19T12:00:00.000Z';

function base(): AppState {
  const s = migrateState(sampleState('2026-12-19'));
  return {
    ...s,
    lectures: [],
    sheets: [],
    modules: s.modules.map((m, i) => (i === 0 ? { ...m, moodleCourseId: 100, echoSectionId: 'sec-1' } : m)),
  };
}
const M0 = (s: AppState) => s.modules[0].id;

function ext(over: Partial<ExtensionData> = {}): ExtensionData {
  return { echoSections: {}, watch: {}, ...over };
}
const lesson = (id: string, over = {}) => ({
  lessonId: id, sectionId: 'sec-1', title: `Lecture ${id}`, startISO: '2026-12-18T09:00:00.000Z', endISO: '2026-12-18T10:00:00.000Z',
  future: false, url: `https://echo360.org.uk/lesson/${id}/classroom`, ...over,
});
const echo = (...ls: ReturnType<typeof lesson>[]): ExtensionData =>
  ext({ echoSections: { 'sec-1': { sectionId: 'sec-1', host: 'echo360.org.uk', name: 'Algebra', url: 'u', lessons: ls, scrapedAt: NOW } } });

const moodle = (events: any[] = [], items: any[] = []): ExtensionData =>
  ext({ moodle: { host: 'moodle', scrapedAt: NOW, events, courses: [{ id: 100, fullname: 'Algebra', shortname: 'MA', url: 'u', echoLinks: [], items }] } });

const res = (id: string, over: Partial<LibraryResource> = {}): LibraryResource => ({
  id, courseId: 100, title: `Sheet ${id}`, kind: 'sheet', modType: 'resource', url: `https://moodle/${id}`,
  firstSeenAt: '2026-12-18T09:00:00.000Z', lastSeenAt: NOW, ...over,
});
const OLD = res('moodle:100:1', { firstSeenAt: '2026-10-01T09:00:00.000Z' });

const run = (state: AppState, e: ExtensionData | null, library: LibraryResource[] = [], risks: DeadlineRisk[] = []) =>
  deriveInbox({ state, ext: e, library, risks, now: NOW });

describe('recordings', () => {
  it('lists an available recording with a stable id and the mapped module', () => {
    const s = base();
    const a = run(s, echo(lesson('L1')));
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ id: 'echo-new:L1', kind: 'recording', moduleId: M0(s), status: 'new', inPlan: false });
    expect(run(s, echo(lesson('L1')))).toEqual(a);
  });
  it('ignores future lectures and recordings that are old, undated or already done', () => {
    const s = base();
    const done = { ...s, lectures: [{ id: 'x', moduleId: M0(s), index: 1, title: 't', durationMin: 50, watchedFraction: 1, done: true, source: 'echo360' as const, echoLessonId: 'L5' }] };
    const e = echo(lesson('F', { future: true }), lesson('O', { endISO: '2026-10-01T10:00:00.000Z' }), lesson('N', { startISO: undefined, endISO: undefined }), lesson('L5'));
    expect(run(done, e)).toHaveLength(0);
  });
  it('reports "in your plan" instead of offering a duplicate', () => {
    const s = base();
    const s2 = { ...s, lectures: [{ id: 'lec', moduleId: M0(s), index: 1, title: 't', durationMin: 50, watchedFraction: 0, done: false, source: 'echo360' as const, echoLessonId: 'L1' }] };
    expect(run(s2, echo(lesson('L1')))[0]).toMatchObject({ inPlan: true, lectureId: 'lec', canAddToPlan: false });
  });
});

describe('deadlines', () => {
  const ev = (over = {}) => ({ id: 7, courseId: 100, name: 'Sheet 3 is due', dueISO: '2026-12-22T12:00:00.000Z', url: 'https://m/mod/assign/view.php?id=55', modulename: 'assign', ...over });
  it('confirmed deadline with module mapping', () => {
    const s = base();
    const [i] = run(s, moodle([ev()]));
    expect(i).toMatchObject({ id: 'moodle-event:7', kind: 'deadline', what: 'assignment', dueStatus: 'confirmed', moduleId: M0(s), canAddToPlan: true });
  });
  it('item without a date is "missing" and its date is never invented', () => {
    const [i] = run(base(), moodle([], [{ id: '55', courseId: 100, kind: 'assignment', title: 'Sheet 3', url: 'u' }]));
    expect(i).toMatchObject({ id: 'moodle-item:100:55', dueStatus: 'missing' });
    expect(i.date).toBe(NOW);
  });
  it('dedupes the same assignment from event and course item', () => {
    const items = [{ id: '55', courseId: 100, kind: 'assignment', title: 'Sheet 3', url: 'https://m/mod/assign/view.php?id=55' }];
    const out = run(base(), moodle([ev()], items));
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('moodle-event:7');
    expect(out[0].aliases).toContain('moodle-item:100:55');
  });
  it('marks overdue and drops long-stale ones', () => {
    const out = run(base(), moodle([ev({ dueISO: '2026-12-17T12:00:00.000Z' }), ev({ id: 8, name: 'Old', url: 'x', dueISO: '2026-11-01T12:00:00.000Z' })]));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ dueStatus: 'overdue', urgent: true });
  });
  it('a sheet date set by the user overrides the imported one', () => {
    const s = base();
    const s2 = { ...s, sheets: [{ id: 'sh', moduleId: M0(s), title: 'Sheet 3', estMin: 90, progress: 0, done: false, source: 'manual' as const, dueDate: '2026-12-30' }] };
    const [i] = run(s2, moodle([ev()]));
    expect(i).toMatchObject({ date: '2026-12-30', inPlan: true, sheetId: 'sh', canAddToPlan: false });
  });
  it('a changed due date returns as a new unseen item flagged changed, even if dismissed before', () => {
    const s = base();
    const first = run(s, moodle([ev()]))[0];
    const dismissed = { ...s, inbox: { seen: {}, dismissed: { [first.stateKey]: NOW } } };
    expect(run(dismissed, moodle([ev()]))[0].status).toBe('dismissed');
    const moved = run(dismissed, moodle([ev({ dueISO: '2026-12-24T12:00:00.000Z' })]))[0];
    expect(moved).toMatchObject({ id: 'moodle-event:7', status: 'new', dueStatus: 'changed' });
  });
});

describe('risks', () => {
  const risk = (over: Partial<DeadlineRisk> = {}): DeadlineRisk => ({
    id: 'sh', title: 'Sheet 3', dueDate: '2026-12-22', confirmed: true, requiredMin: 400, availableMin: 280, shortfallMin: 120, level: 'at-risk', suggestions: [], ...over,
  });
  it('standalone risk item with severity; ok risks are skipped', () => {
    const [i, ...rest] = run(base(), null, [], [risk(), risk({ id: 'fine', level: 'ok' })]);
    expect(rest).toHaveLength(0);
    expect(i).toMatchObject({ id: 'deadline-risk:sh', kind: 'risk', severity: 'high', urgent: true, dueStatus: 'confirmed' });
    expect(i.detail).toContain('2h short');
  });
  it('estimated dates are labelled estimated', () => {
    expect(run(base(), null, [], [risk({ confirmed: false })])[0].dueStatus).toBe('estimated');
  });
  it('merges into the matching Moodle deadline instead of duplicating', () => {
    const e = moodle([{ id: 7, courseId: 100, name: 'Sheet 3', dueISO: '2026-12-22T12:00:00.000Z', url: 'u', modulename: 'assign' }]);
    const out = run(base(), e, [], [risk({ id: 'moodle-event:7' })]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'moodle-event:7', severity: 'high' });
  });
  it('a change of risk level resurfaces a dismissed risk', () => {
    const s = base();
    const a = run(s, null, [], [risk()])[0];
    const d = { ...s, inbox: { seen: {}, dismissed: { [a.stateKey]: NOW } } };
    expect(run(d, null, [], [risk()])[0].status).toBe('dismissed');
    expect(run(d, null, [], [risk({ level: 'impossible' })])[0].status).not.toBe('dismissed');
  });
});

describe('library resources', () => {
  it('does not report the initial import as new, but a later resource is', () => {
    const lib = [OLD, res('moodle:100:2', { firstSeenAt: '2026-10-01T09:03:00.000Z' }), res('moodle:100:9')];
    const out = run(base(), null, lib);
    expect(out.map((i) => i.id)).toEqual(['res-new:moodle:100:9']);
    expect(out[0]).toMatchObject({ kind: 'resource', canAddToPlan: true, moduleId: base().modules[0].id });
  });
  it('reports changed files (hash in the id) and removed ones', () => {
    const changed = res('moodle:100:3', { firstSeenAt: '2026-10-02T09:00:00.000Z', cached: { hash: 'abc', size: 1, mimeType: 'application/pdf', cachedAt: '2026-12-18T10:00:00.000Z', previous: ['old'] } });
    const gone = res('moodle:100:4', { firstSeenAt: '2026-10-02T09:00:00.000Z', removed: true, lastSeenAt: '2026-12-15T10:00:00.000Z' });
    const ids = run(base(), null, [OLD, changed, gone]).map((i) => i.id).sort();
    expect(ids).toEqual(['res-changed:moodle:100:3:abc', 'res-removed:moodle:100:4']);
    changed.cached!.hash = 'def';
    expect(run(base(), null, [OLD, changed]).map((i) => i.id)).toEqual(['res-changed:moodle:100:3:def']);
  });
  it('respects hidden resources and in-plan sheets', () => {
    const s = base();
    const n = res('moodle:100:9');
    expect(run({ ...s, resourceEdits: { [n.id]: { hidden: true } } }, null, [OLD, n])).toHaveLength(0);
    const s2 = { ...s, sheets: [{ id: 'sh', moduleId: M0(s), title: 'x', estMin: 60, progress: 0, done: false, source: 'manual' as const, resourceId: n.id }] };
    expect(run(s2, null, [OLD, n])[0]).toMatchObject({ inPlan: true, canAddToPlan: false });
  });
  it('findExistingSheet matches by resourceId, url and title', () => {
    const sh = [{ id: 'a', moduleId: 'm', title: 'Sheet 4', estMin: 1, progress: 0, done: false, source: 'manual' as const, url: 'U', resourceId: 'R' }];
    expect(findExistingSheet(sh, { resourceId: 'R', title: 'z' })?.id).toBe('a');
    expect(findExistingSheet(sh, { url: 'U', title: 'z' })?.id).toBe('a');
    expect(findExistingSheet(sh, { title: 'sheet  4!' })?.id).toBe('a');
    expect(findExistingSheet(sh, { title: 'Sheet 5' })).toBeUndefined();
  });
});

describe('status and sorting', () => {
  it('seen and dismissed are respected; unreadCount ignores them', () => {
    const s = base();
    const e = echo(lesson('L1'), lesson('L2'), lesson('L3'));
    const s2 = { ...s, inbox: { seen: { 'echo-new:L1': NOW }, dismissed: { 'echo-new:L2': NOW } } };
    const out = run(s2, e);
    expect(Object.fromEntries(out.map((i) => [i.id, i.status]))).toEqual({ 'echo-new:L1': 'seen', 'echo-new:L2': 'dismissed', 'echo-new:L3': 'new' });
    expect(unreadCount(out)).toBe(1);
  });
  it('older unseen items are unread, not new', () => {
    expect(run(base(), echo(lesson('L1', { endISO: '2026-12-10T10:00:00.000Z' })))[0].status).toBe('unread');
  });
  it('sorts urgent first, then upcoming deadlines, then newest first', () => {
    const e = { ...echo(lesson('A', { endISO: '2026-12-17T10:00:00.000Z' }), lesson('B', { endISO: '2026-12-18T10:00:00.000Z' })), moodle: moodle([
      { id: 1, courseId: 100, name: 'Later', dueISO: '2026-12-30T12:00:00.000Z', url: 'a' },
      { id: 2, courseId: 100, name: 'Overdue', dueISO: '2026-12-18T12:00:00.000Z', url: 'b' },
    ]).moodle };
    expect(run(base(), e).map((i) => i.id)).toEqual(['moodle-event:2', 'moodle-event:1', 'echo-new:B', 'echo-new:A']);
  });
  it('is deterministic for any input order', () => {
    const e1 = echo(lesson('A'), lesson('B'));
    const e2 = echo(lesson('B'), lesson('A'));
    expect(run(base(), e1)).toEqual(run(base(), e2));
  });
});

describe('released solutions', () => {
  const sheet = (over = {}) => ({ id: 's3', title: 'Sheet 3', estMin: 60, progress: 100, done: true, source: 'manual' as const, ...over });
  const sols = res('moodle:100:7', { title: 'Sheet 3 solutions', kind: 'solutions' });

  it('notes them against the sheet, even a finished one', () => {
    const s = base();
    const out = run({ ...s, sheets: [sheet({ moduleId: M0(s) })] as AppState['sheets'] }, null, [OLD, sols]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: 'Solutions released for Sheet 3', sheetId: 's3', canAddToPlan: false });
  });

  it('keeps the plain title when the number does not match', () => {
    const s = base();
    const out = run({ ...s, sheets: [sheet({ moduleId: M0(s), title: 'Sheet 4' })] as AppState['sheets'] }, null, [OLD, sols]);
    expect(out[0].title).toBe('Sheet 3 solutions');
  });
});

describe('a user due date on the same local day', () => {
  it('is not reported as set by you when the UTC date differs', () => {
    const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
    const tz = env.TZ;
    env.TZ = 'Europe/London';
    try {
      const s = base();
      const s2 = { ...s, sheets: [{ id: 'sh', moduleId: M0(s), title: 'Sheet 3', estMin: 90, progress: 0, done: false, source: 'moodle' as const, dueDate: '2027-05-02' }] };
      const items = deriveInbox({ state: s2, ext: moodle([{ id: 7, name: 'Sheet 3', courseId: 100, dueISO: '2027-05-01T23:30:00.000Z', modulename: 'assign' }]), library: [], risks: [], now: '2027-04-30T12:00:00.000Z' });
      expect(items.find((i) => i.kind === 'deadline')?.detail).not.toContain('set by you');
    } finally {
      if (tz === undefined) delete env.TZ;
      else env.TZ = tz;
    }
  });
});
