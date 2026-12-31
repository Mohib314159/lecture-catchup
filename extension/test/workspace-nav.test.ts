import { describe, expect, it } from 'vitest';
import { findLecture, lessonContext, resolveNav } from '../src/background/nav';
import { gatherRefreshTargets, moodleEchoLinks } from '../src/background/sections';
import { migrateState } from '../../core/src/migrate';
import type { AppState, Lecture, ProblemSheet } from '../../core/src/types';

const TODAY = '2026-12-18';
const lesson = (n: number) => `G_abc_2026-10-0${n}T10:00:00.000_2026-10-0${n}T11:00:00.000`;
const lec = (i: number, over: Partial<Lecture> = {}): Lecture => ({
  id: `m1-l${i}`,
  moduleId: 'm1',
  index: i,
  title: `L${i}`,
  durationMin: 60,
  watchedFraction: 0,
  done: false,
  source: 'echo360',
  echoLessonId: lesson(i),
  url: `https://echo360.org.uk/lesson/${lesson(i)}/classroom`,
  ...(over.done ? { completion: { source: 'app' as const, at: '2026-12-10T10:00:00.000Z' }, completionChangedAt: '2026-12-10T10:00:00.000Z', doneAt: '2026-12-10T10:00:00.000Z' } : {}),
  ...over,
});

function state(lectures: Lecture[], sheets: ProblemSheet[] = []): AppState {
  return migrateState({
    version: 3,
    modules: [{ id: 'm1', name: 'Analysis 3', code: 'MA270', color: '#8B9CF7', priority: 2, playbackSpeed: 2.5, overhead: 0.2, echoSectionId: '11111111-2222-3333-4444-555555555555' }],
    lectures,
    sheets,
    availability: { weekly: [540, 540, 540, 540, 540, 540, 540], overrides: {} },
    settings: { startDate: TODAY, targetWeeks: 4, lectureBand: [240, 300], sheetBand: [180, 240], minChunkMin: 30, bufferDays: 1 },
    sessions: [],
  });
}

describe('resolveNav', () => {
  it('back always goes to the app', () => {
    expect(resolveNav(null, 'back', undefined, TODAY)).toEqual({ kind: 'app' });
  });

  it('next-lecture picks the next unfinished lecture of the module', () => {
    const s = state([lec(1), lec(2, { done: true }), lec(3, { positionSec: 120 })]);
    expect(resolveNav(s, 'next-lecture', lesson(1), TODAY)).toMatchObject({ kind: 'lecture', lectureId: 'm1-l3', resumeSec: 120 });
  });

  it('next-lecture explains why it cannot go anywhere', () => {
    const s = state([lec(1), lec(2, { url: 'https://youtube.com/x' })]);
    expect(resolveNav(s, 'next-lecture', 'unknown-lesson', TODAY)).toEqual({ kind: 'none', reason: 'no-lecture' });
    expect(resolveNav(s, 'next-lecture', lesson(1), TODAY)).toEqual({ kind: 'none', reason: 'no-url' });
    expect(resolveNav(s, 'next-lecture', lesson(2), TODAY)).toEqual({ kind: 'none', reason: 'no-next' });
    expect(resolveNav(null, 'next-lecture', lesson(1), TODAY)).toEqual({ kind: 'none', reason: 'no-state' });
  });

  it('next-lecture passes over lectures with nothing to open, and never offers one as the last', () => {
    const s = state([lec(1), lec(2, { url: undefined, echoLessonId: undefined, source: 'manual' }), lec(3), lec(4, { url: undefined, echoLessonId: undefined, source: 'manual' })]);
    expect(resolveNav(s, 'next-lecture', lesson(1), TODAY)).toMatchObject({ kind: 'lecture', lectureId: 'm1-l3' });
    expect(resolveNav(s, 'next-lecture', lesson(3), TODAY)).toEqual({ kind: 'none', reason: 'no-next' });
  });

  it('previous-lecture goes back to the lecture that was open before, in any module, finished or not', () => {
    const s = state([lec(1, { done: true, positionSec: 3000 }), lec(2), lec(3), lec(4)]);
    expect(resolveNav(s, 'previous-lecture', lesson(4), TODAY, lesson(1))).toMatchObject({ kind: 'lecture', lectureId: 'm1-l1', resumeSec: 3000 });
    // a lecture that isn't in the plan can still go back to where the student was
    expect(resolveNav(s, 'previous-lecture', 'not-in-the-plan', TODAY, lesson(2))).toMatchObject({ kind: 'lecture', lectureId: 'm1-l2' });
  });

  it('previous-lecture without a known earlier page is the one before in the module', () => {
    const s = state([lec(1, { done: true }), lec(2, { url: undefined }), lec(3)]);
    expect(resolveNav(s, 'previous-lecture', lesson(3), TODAY)).toMatchObject({ kind: 'lecture', lectureId: 'm1-l1' });
    expect(resolveNav(s, 'previous-lecture', lesson(3), TODAY, lesson(3))).toMatchObject({ kind: 'lecture', lectureId: 'm1-l1' });
    expect(resolveNav(s, 'previous-lecture', lesson(3), TODAY, 'unknown')).toMatchObject({ kind: 'lecture', lectureId: 'm1-l1' });
    expect(resolveNav(s, 'previous-lecture', lesson(1), TODAY)).toEqual({ kind: 'none', reason: 'no-next' });
    expect(resolveNav(s, 'previous-lecture', 'unknown', TODAY)).toEqual({ kind: 'none', reason: 'no-lecture' });
  });

  it('next-task skips the current lecture', () => {
    const s = state([lec(1), lec(2)]);
    const t = resolveNav(s, 'next-task', lesson(1), TODAY);
    expect(t).toMatchObject({ kind: 'lecture', lectureId: 'm1-l2' });
  });

  it('next-task routes a sheet to the app workspace', () => {
    const sheet: ProblemSheet = { id: 'sh-1', moduleId: 'm1', title: 'Sheet 1', estMin: 120, afterLecture: 1, progress: 0, done: false, source: 'manual' };
    const s = state([lec(1, { done: true }), lec(2, { done: true })], [sheet]);
    expect(resolveNav(s, 'next-task', lesson(2), TODAY)).toEqual({ kind: 'sheet', sheetId: 'sh-1', title: 'Sheet 1' });
  });

  it('sheet opens the problem sheet this lecture unlocks', () => {
    const sh = (id: string, after: number, over: Partial<ProblemSheet> = {}): ProblemSheet => ({ id, moduleId: 'm1', title: id, estMin: 60, afterLecture: after, progress: 0, done: false, source: 'manual', ...over });
    const s = state([lec(1), lec(2), lec(3)], [sh('early', 1), sh('exact', 2), sh('later', 3), sh('finished', 2, { done: true })]);
    expect(resolveNav(s, 'sheet', lesson(2), TODAY)).toEqual({ kind: 'sheet', sheetId: 'exact', title: 'exact' });
    // no sheet needs lecture 3 exactly once 'later' is done, so the earliest open one still due wins
    const s2 = state([lec(1), lec(2), lec(3)], [sh('early', 1), sh('later', 3, { done: true })]);
    expect(resolveNav(s2, 'sheet', lesson(3), TODAY)).toEqual({ kind: 'sheet', sheetId: 'early', title: 'early' });
    expect(resolveNav(state([lec(1)], [sh('later', 3)]), 'sheet', lesson(1), TODAY)).toEqual({ kind: 'none', reason: 'no-next' });
    expect(lessonContext(s, lesson(2), TODAY).next?.sheet).toEqual({ id: 'exact', title: 'exact' });
  });

  it('finds a lecture by its URL when the lesson id was not linked', () => {
    const s = state([lec(1, { echoLessonId: undefined })]);
    expect(findLecture(s, lesson(1))?.id).toBe('m1-l1');
  });
});

describe('lessonContext', () => {
  it('describes the lecture, speed, estimate and what comes next', () => {
    const s = state([lec(1, { positionSec: 30 }), lec(2)]);
    const c = lessonContext(s, lesson(1), TODAY);
    expect(c).toMatchObject({ lectureId: 'm1-l1', moduleName: 'Analysis 3', speed: 2.5, resumeSec: 30, done: false });
    expect(c.estimateMin).toBeGreaterThan(0);
    expect(c.next?.lecture?.id).toBe('m1-l2');
    expect(lessonContext(s, 'nope', TODAY)).toEqual({});
  });
});

describe('gatherRefreshTargets', () => {
  const SID = '11111111-2222-3333-4444-555555555555';
  const SID2 = '99999999-2222-3333-4444-555555555555';
  const SID3 = 'aaaaaaaa-2222-3333-4444-555555555555';

  it('unions Moodle links, linked modules and imported sections, deduped by section id', () => {
    const s = state([]);
    const moodle = {
      host: 'moodle.warwick.ac.uk',
      scrapedAt: '2026-12-18T10:00:00Z',
      events: [],
      courses: [
        { id: 1, fullname: 'A', shortname: 'A', url: '', items: [], echoLinks: [`https://echo360.org.uk/section/${SID.toUpperCase()}/home`, 'https://moodle.warwick.ac.uk/mod/lti/view.php?id=77', 'https://echo360.org.uk/lesson/G_x/classroom'] },
        { id: 2, fullname: 'B', shortname: 'B', url: '', items: [], echoLinks: [`https://echo360.org.uk/section/${SID2}/home`, 'https://moodle.warwick.ac.uk/mod/lti/view.php?id=77'] },
      ],
    };
    const sections = { [SID3]: { sectionId: SID3, host: 'echo360.org.uk', name: 'C', url: `https://echo360.org.uk/section/${SID3}/home?embed=1`, lessons: [], scrapedAt: '2026-12-01T00:00:00Z' } };
    const t = gatherRefreshTargets(s, sections, moodle, { [SID3]: 2 });
    expect(t.map((x) => x.sectionId ?? x.url)).toEqual(['https://moodle.warwick.ac.uk/mod/lti/view.php?id=77', SID, SID2, SID3]);
    expect(t.every((x) => !x.url.includes('/lesson/'))).toBe(true);
    expect(t[1].url).toBe(`https://echo360.org.uk/section/${SID}/home`);
    expect(t[0].courseId).toBe(1);
  });

  it("revisits imported sections only when they came from one of this year's Moodle courses", () => {
    const sec = (id: string, name: string) => ({ sectionId: id, host: 'echo360.org.uk', name, url: `https://echo360.org.uk/section/${id}/home`, lessons: [], scrapedAt: '2026-12-01T00:00:00Z' });
    const SID4 = 'bbbbbbbb-2222-3333-4444-555555555555';
    const moodle = {
      host: 'moodle.warwick.ac.uk', scrapedAt: '2026-12-18T10:00:00Z', events: [],
      courses: [
        { id: 5, fullname: 'MA243 Geometry', shortname: 'MA243', url: '', items: [], echoLinks: [] },
        { id: 6, fullname: 'MA141 Analysis 1', shortname: 'MA141', url: '', items: [], echoLinks: [], unfetched: 'other-year' as const },
      ],
    };
    const sections = { [SID]: sec(SID, 'MA243 (2026/27)'), [SID2]: sec(SID2, 'MA141 (2025/26)'), [SID3]: sec(SID3, 'Unlinked'), [SID4]: sec(SID4, 'MA243 (2025/26)') };
    const t = gatherRefreshTargets(state([]), sections, moodle, { [SID]: 5, [SID2]: 6, [SID4]: 5 }, new Date('2026-12-20T12:00:00Z'));
    // SID2: last year's course; SID3: no Moodle course; SID4: last year's section of a current course.
    expect(t.map((x) => x.sectionId)).toEqual([SID]);
    expect(t[0].courseId).toBe(5);
  });

  it('copes with missing or damaged inputs', () => {
    expect(gatherRefreshTargets(null, undefined, undefined)).toEqual([]);
    expect(gatherRefreshTargets({ modules: [] }, { junk: null as never }, { courses: 'x' } as never)).toEqual([]);
    expect(moodleEchoLinks({ courses: [{ echoLinks: ['a', 3] }] })).toEqual(['a']);
  });
});
