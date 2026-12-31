/** What goes out in a backup comes back: whole, cut off, damaged, merged twice, or into an app that found the modules again. */
import { describe, expect, it } from 'vitest';
import { MigrationError, emptyState, migrateState, sampleState, type AppState, type Lecture, type Note, type ProblemSheet } from '../src';
import { buildExport, diffStates, mergeImport, nothingOwn, parseImport, stateHash, withCalendarLinks } from '../src/backup';

const T1 = '2026-11-05T10:00:00.000Z';
const T2 = '2026-12-05T10:00:00.000Z';
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

const lecture = (moduleId: string, id: string, index: number, more: Partial<Lecture> = {}): Lecture => ({ id, moduleId, index, title: `Lecture ${index}`, durationMin: 50, watchedFraction: 0, done: false, source: 'echo360', ...more });
const sheet = (moduleId: string, id: string, title: string, more: Partial<ProblemSheet> = {}): ProblemSheet => ({ id, moduleId, title, estMin: 90, progress: 0, done: false, source: 'moodle', ...more });
const note = (id: string, target: Note['target'], body = id): Note => ({ id, target, body, createdAt: T1, updatedAt: T1 });
const lap = (startedAt: string, sec: number) => ({ startedAt, endedAt: startedAt, sec, outcome: 'attempted' as const });
const PAPER = { id: 'p1', name: '2024 final', questions: [{ label: '1', text: 'Prove it', marks: 20, lectures: { l1: 1 } }] };

/** One of everything a student can have made. */
function everything(): AppState {
  return migrateState({
    ...emptyState('2026-10-01'),
    modules: [{ id: 'm-mine', name: 'Mathematical Analysis III', code: 'MA258', color: '#888888', priority: 2, playbackSpeed: 2, overhead: 1.2, moodleCourseId: 101, echoSectionId: 'sec-1' }],
    lectures: [
      lecture('m-mine', 'l1', 1, { echoLessonId: 'G_1', done: true, doneAt: T1, completionChangedAt: T1, watchedFraction: 0.9, notesLink: { resourceId: 'local:abc' } as never }),
      lecture('m-mine', 'l2', 2, { echoLessonId: 'G_2', watchedFraction: 0.4 }),
    ],
    sheets: [
      sheet('m-mine', 's1', 'Sheet 1', {
        url: 'https://moodle.warwick.ac.uk/mod/resource/view.php?id=7',
        progress: 0.5,
        selectedQuestionId: 'q1',
        questions: [{ id: 'q1', label: '1', status: 'stuck', activeSec: 600, laps: [lap(T1, 600)] } as never],
      }),
    ],
    sessions: [{ id: 'x1', date: '2026-11-05', kind: 'sheet', refId: 's1', moduleId: 'm-mine', minutes: 10, questionId: 'q1', source: 'workspace' }],
    bookmarks: [{ id: 'b1', lectureId: 'l1', sec: 60, createdAt: T1 }],
    notes: [note('n1', { kind: 'lecture', id: 'l1', sec: 5 }), note('n2', { kind: 'sheet', id: 's1', questionId: 'q1' }), note('n3', { kind: 'module', id: 'm-mine' })],
    confusions: [{ id: 'c1', target: { kind: 'sheet', id: 's1', questionId: 'q1' }, text: 'why', resolved: false, createdAt: T1 }],
    resourceEdits: { 'moodle:101:7': { title: 'My name', moduleId: 'm-mine' } },
    exams: { 'm-mine': { papers: [PAPER], grasp: { l1: 'solid' }, hours: 12 } } as never,
    deletedCaptureIds: ['gone-1'],
    calendars: [{ id: 'cal', name: 'Timetable', url: 'https://calendar.test/private/abc.ics', importedAt: T1, eventCount: 3 }],
    queue: { date: '2026-11-05', order: ['lecture:l2', 'sheet:s1'], skipped: ['lecture:l1'] },
  });
}

/** The same modules as a new install finds them: other ids, no work. */
function foundAgain(): AppState {
  return migrateState({
    ...emptyState('2026-12-01'),
    modules: [{ id: 'mc-101', name: 'Mathematical Analysis III', code: 'MA258', color: '#777777', priority: 2, playbackSpeed: 2, overhead: 1.2, moodleCourseId: 101, echoSectionId: 'sec-1', origin: 'moodle' }],
    lectures: [lecture('mc-101', 'mc-101-echo-1', 1, { echoLessonId: 'G_1' }), lecture('mc-101', 'mc-101-echo-2', 2, { echoLessonId: 'G_2' }), lecture('mc-101', 'mc-101-echo-3', 3, { echoLessonId: 'G_3' })],
    sheets: [sheet('mc-101', 'mc-101-moodle-7', 'Sheet 1', { url: 'https://moodle.warwick.ac.uk/mod/resource/view.php?id=7', questions: [{ id: 'other', label: '1', status: 'not-started', activeSec: 0 }] })],
  });
}

describe('a backup file comes back as it went out', () => {
  it('with everything in it, except the private calendar link, which it names', () => {
    const s = everything();
    const p = parseImport(JSON.stringify(buildExport(s)));
    expect(p.state.calendars![0].url).toBeUndefined();
    expect(p.redacted).toHaveLength(1);
    expect(p.damaged).toEqual([]);
    expect(stateHash(withCalendarLinks(p.state, s))).toBe(stateHash(s));
  });

  it('with thousands of items', () => {
    const s = everything();
    for (let i = 0; i < 5000; i++) {
      s.notes!.push(note(`big-${i}`, { kind: 'lecture', id: 'l1' }, `Note ${i}: ∑ é \u2028 "quoted" \\alpha`));
      s.sessions.push({ id: `sess-${i}`, date: '2026-11-05', kind: 'lecture', refId: 'l1', moduleId: 'm-mine', minutes: 5, source: 'timer' });
    }
    const back = parseImport(JSON.stringify(buildExport(s))).state;
    expect(stateHash(withCalendarLinks(back, s))).toBe(stateHash(s));
    const t = performance.now();
    expect(mergeImport(emptyState(), back).notes).toHaveLength(5003);
    expect(performance.now() - t).toBeLessThan(2000);
  });

  it('cut off anywhere, it is refused in plain words', () => {
    const text = JSON.stringify(buildExport(everything()));
    for (let at = 1; at < text.length; at += 97) expect(() => parseImport(text.slice(0, at))).toThrow(MigrationError);
    expect(() => parseImport(text.slice(0, -1))).toThrow(/cut off/);
  });

  it('leaves out damaged entries and says which', () => {
    const f = clone(buildExport(everything())) as unknown as { state: Record<string, unknown[]> };
    f.state.notes.push(null, { id: 'x' });
    f.state.bookmarks.push({ id: 'b2', lectureId: 'l1' });
    const p = parseImport(JSON.stringify(f));
    expect(p.damaged).toEqual(['1 bookmark', '2 notes']);
    expect(p.state.notes).toHaveLength(3);
  });
});

describe('the preview sees every difference', () => {
  it.each([
    ['past papers', { exams: undefined }],
    ['files you renamed', { resourceEdits: {} }],
    ['calendars', { calendars: [] }],
    ['dismissed', { deletedCaptureIds: undefined }],
    ['other details', { somethingNew: { a: 1 } }],
  ])('%s', (words, change) => {
    const s = everything();
    const d = diffStates({ ...s, ...change } as AppState, s);
    expect(d.identical).toBe(false);
    expect(d.other.join()).toContain(words);
  });
  it('but not the time of saving or the plan as last shown', () => {
    const s = everything();
    expect(diffStates({ ...s, updatedAt: T2, kept: { key: 'k', items: [] }, summary: { lastShownFor: '2026-12-01' } }, s)).toMatchObject({ identical: true, other: [] });
  });
});

describe('merge loses nothing', () => {
  it('keeps past papers and ratings from both sides, and one copy of a paper added twice', () => {
    const mine = everything();
    const file = everything();
    mine.exams = { 'm-mine': { papers: [{ ...PAPER, id: 'other' }], grasp: { l2: 'shaky' } }, x: { papers: [] } } as never;
    file.exams!['m-mine'].papers.push({ ...PAPER, id: 'p2', name: '2023 final' } as never);
    const m = mergeImport(mine, file).exams!;
    expect(m['m-mine'].papers.map((p) => p.name)).toEqual(['2024 final', '2023 final']);
    expect(m['m-mine']).toMatchObject({ grasp: { l1: 'solid', l2: 'shaky' }, hours: 12 });
    expect(m.x).toBeDefined();
  });

  it('adds up question work done on two computers, once', () => {
    const mine = everything();
    const file = everything();
    mine.sheets[0].questions![0].laps!.push(lap(T2, 300));
    mine.sheets[0].questions![0].activeSec = 900;
    file.sheets[0].questions![0].laps!.push(lap('2026-11-20T10:00:00.000Z', 1200));
    file.sheets[0].questions![0].activeSec = 1800;
    const once = mergeImport(mine, file);
    expect(once.sheets[0].questions![0].laps).toHaveLength(3);
    expect(once.sheets[0].questions![0].activeSec).toBe(600 + 300 + 1200);
    expect(stateHash(mergeImport(once, file))).toBe(stateHash(once));
  });

  it('does not put away a module you can see, nor bring back a deleted capture', () => {
    const file = everything();
    file.modules[0].archived = true;
    const mine = { ...everything(), deletedCaptureIds: ['gone-2'] };
    const m = mergeImport(mine, file);
    expect(m.modules[0].archived).toBeUndefined();
    expect(m.deletedCaptureIds).toEqual(['gone-2', 'gone-1']);
  });

  it('drops the sample when real data comes in', () => {
    const m = mergeImport(migrateState(sampleState('2026-12-01')), everything());
    expect(m.modules.map((x) => x.id)).toEqual(['m-mine']);
    expect(m.lectures).toHaveLength(2);
  });
});

describe('merging after a reinstall that found the modules again', () => {
  const m = mergeImport(foundAgain(), everything());
  it('has each module, lecture, sheet and question once', () => {
    expect(m.modules.map((x) => x.id)).toEqual(['mc-101']);
    expect(m.lectures.map((l) => [l.id, l.done, l.watchedFraction])).toEqual([['mc-101-echo-1', true, 0.9], ['mc-101-echo-2', false, 0.4], ['mc-101-echo-3', false, 0]]);
    expect(m.sheets).toHaveLength(1);
    expect(m.sheets[0]).toMatchObject({ progress: 0.5, selectedQuestionId: 'other' });
    expect(m.sheets[0].questions).toMatchObject([{ id: 'other', status: 'stuck', activeSec: 600 }]);
  });
  it('keeps everything on its lecture, sheet and module', () => {
    expect(m.notes!.map((n) => n.target)).toEqual([{ kind: 'lecture', id: 'mc-101-echo-1', sec: 5 }, { kind: 'sheet', id: 'mc-101-moodle-7', questionId: 'other' }, { kind: 'module', id: 'mc-101' }]);
    expect(m.bookmarks![0].lectureId).toBe('mc-101-echo-1');
    expect(m.confusions![0].target).toEqual({ kind: 'sheet', id: 'mc-101-moodle-7', questionId: 'other' });
    expect(m.sessions[0]).toMatchObject({ refId: 'mc-101-moodle-7', moduleId: 'mc-101', questionId: 'other' });
    expect(m.resourceEdits!['moodle:101:7'].moduleId).toBe('mc-101');
    expect(m.exams!['mc-101']).toMatchObject({ grasp: { 'mc-101-echo-1': 'solid' }, papers: [{ questions: [{ lectures: { 'mc-101-echo-1': 1 } }] }] });
    expect(m.queue).toMatchObject({ order: ['lecture:mc-101-echo-2', 'sheet:mc-101-moodle-7'], skipped: ['lecture:mc-101-echo-1'] });
  });
  it('and importing the file again changes nothing', () => {
    expect(stateHash(mergeImport(m, everything()))).toBe(stateHash(m));
  });
  it('but the same module of another year stays apart', () => {
    const file = everything();
    file.modules[0].moodleCourseId = 55;
    file.modules[0].echoSectionId = 'sec-0';
    file.lectures.forEach((l) => (l.echoLessonId = `old-${l.id}`));
    file.sheets[0].url = 'https://moodle.warwick.ac.uk/mod/resource/view.php?id=1';
    const r = mergeImport(foundAgain(), file);
    expect(r.modules).toHaveLength(2);
    expect(r.lectures).toHaveLength(5);
    expect(r.sheets).toHaveLength(2);
  });
});

describe('nothingOwn', () => {
  it('is true for a new install, the sample, and modules found by themselves', () => {
    for (const s of [emptyState(), migrateState(sampleState('2026-12-01')), foundAgain()]) expect(nothingOwn(s)).toBe(true);
  });
  it('is false as soon as the student did something', () => {
    expect(nothingOwn(everything())).toBe(false);
    expect(nothingOwn({ ...foundAgain(), notes: [note('n', { kind: 'general' })] })).toBe(false);
    const s = foundAgain();
    s.lectures[0].done = true;
    expect(nothingOwn(s)).toBe(false);
  });
});

describe('a file that is not a backup at all', () => {
  it('is not called damaged', () => {
    expect(() => parseImport('%PDF-1.7\nstuff')).toThrow('not a Catch-up backup');
    expect(() => parseImport('module,lecture,done\nA,1,yes')).toThrow('not a Catch-up backup');
    expect(() => parseImport('')).toThrow('empty');
    expect(() => parseImport('{"format":"catch-up-ba')).toThrow('damaged');
  });
});
