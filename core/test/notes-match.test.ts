import { describe, expect, it } from 'vitest';
import { matchNotes, teachingWeek, type NotesResource, type NotesTarget } from '../src/notes-match';

const weekly: NotesResource[] = [1, 2, 3].map((w) => ({ id: `w${w}`, moduleId: 'm', title: `Week ${w} notes`, week: w }));
const book: NotesResource = {
  id: 'book',
  moduleId: 'm',
  title: 'MA106 Lecture Notes',
  week: 1,
  outline: [
    { title: '1 Vector spaces', page: 3 },
    { title: '2 Linear maps', page: 20 },
    { title: '3 Eigenvalues and eigenvectors', page: 41 },
  ],
};
const lecture = (over: Partial<NotesTarget>): NotesTarget => ({ kind: 'lecture', moduleId: 'm', title: 'Lecture 4', index: 4, ...over });

describe('matchNotes', () => {
  it('derives the teaching week from recording dates', () => {
    const all = ['2026-10-05T09:00:00', '2026-10-08T09:00:00', '2026-10-19T09:00:00'];
    expect(all.map((d) => teachingWeek(d, all))).toEqual([1, 1, 3]);
    expect(teachingWeek(undefined, all)).toBeUndefined();
  });

  it('matches weekly notes by week for lectures and by number for sheets', () => {
    expect(matchNotes(lecture({ week: 2 }), weekly)).toMatchObject({ confidence: 'high', best: { resourceId: 'w2' } });
    expect(matchNotes({ kind: 'sheet', moduleId: 'm', title: 'Problem Sheet 3' }, weekly)).toMatchObject({ confidence: 'high', best: { resourceId: 'w3' } });
    expect(matchNotes({ kind: 'sheet', moduleId: 'm', title: 'Problem Sheet 3', week: 2 }, weekly).best?.resourceId).toBe('w2');
  });

  it('finds the page in a whole-module PDF from its headings', () => {
    expect(matchNotes(lecture({ title: 'Eigenvalues and eigenvectors' }), [book])).toMatchObject({ confidence: 'high', best: { resourceId: 'book', page: 41 } });
    const sheet: NotesTarget = { kind: 'sheet', moduleId: 'm', title: 'Sheet 2', questionText: 'Let T be a linear map between spaces' };
    expect(matchNotes(sheet, [book])).toMatchObject({ confidence: 'high', best: { resourceId: 'book', page: 20 } });
  });

  it('gives candidates when unsure and never crosses modules', () => {
    const low = matchNotes(lecture({ title: 'Spaces of functions' }), [book]);
    expect(low.confidence).toBe('low');
    expect(low.candidates[0]).toMatchObject({ resourceId: 'book', page: 3 });
    const none = matchNotes(lecture({ title: 'Lecture 9', week: 9 }), weekly);
    expect(none.confidence).toBe('none');
    expect(none.best).toBeUndefined();
    expect(none.candidates).toHaveLength(3);
    expect(matchNotes(lecture({ moduleId: 'other', week: 2 }), weekly)).toMatchObject({ confidence: 'none', candidates: [] });
  });
});
