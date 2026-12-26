import { describe, it, expect } from 'vitest';
import { mergeCaptures, dueReviews, withTombstone, bookmarksForLecture, notesFor, sameSpots } from '../src/captures';
import { migrateState, sampleState, type AppState, type CaptureEvent } from '../src';

function base(): AppState {
  const s = migrateState(sampleState());
  return { ...s, lectures: s.lectures.map((l, i) => (i === 0 ? { ...l, echoLessonId: 'L-1' } : l)) };
}
const cap = (over: Partial<CaptureEvent> = {}): CaptureEvent => ({ id: 'c1', kind: 'bookmark', lessonId: 'L-1', sec: 125.7, text: 'key idea', tag: 'theorem', at: '2026-12-18T10:00:00.000Z', ...over });

describe('mergeCaptures', () => {
  it('adds each kind with cap: ids', () => {
    const s = base();
    const lid = s.lectures[0].id;
    const out = mergeCaptures(s, [cap(), cap({ id: 'c2', kind: 'note', text: 'n' }), cap({ id: 'c3', kind: 'confusion', text: 'why' })]);
    expect(out.bookmarks![0]).toMatchObject({ id: 'cap:c1', lectureId: lid, sec: 125, label: 'key idea', tag: 'theorem' });
    expect(out.notes![0]).toMatchObject({ id: 'cap:c2', target: { kind: 'lecture', id: lid, sec: 125 }, body: 'n' });
    expect(out.confusions![0]).toMatchObject({ id: 'cap:c3', resolved: false, text: 'why' });
  });
  it('is idempotent and returns the same reference', () => {
    const once = mergeCaptures(base(), [cap()]);
    expect(mergeCaptures(once, [cap()])).toBe(once);
    expect(once.bookmarks).toHaveLength(1);
    expect(mergeCaptures(once, [])).toBe(once);
  });
  it('skips unlinked lessons and merges them later', () => {
    const s = base();
    const c = cap({ lessonId: 'L-9' });
    expect(mergeCaptures(s, [c])).toBe(s);
    const linked = { ...s, lectures: s.lectures.map((l, i) => (i === 1 ? { ...l, echoLessonId: 'L-9' } : l)) };
    expect(mergeCaptures(linked, [c]).bookmarks).toHaveLength(1);
  });
  it('never resurrects a deleted capture', () => {
    const once = mergeCaptures(base(), [cap()]);
    const gone: AppState = { ...once, bookmarks: [], deletedCaptureIds: withTombstone(once, 'cap:c1') };
    expect(gone.deletedCaptureIds).toEqual(['c1']);
    expect(mergeCaptures(gone, [cap()])).toBe(gone);
  });
  it('a tag added a moment later takes over the bookmark instead of adding a second', () => {
    const first = cap({ text: undefined, tag: undefined });
    const tagged = cap({ id: 'c2', text: undefined, tag: 'proof', replaces: ['c1'] });
    const once = mergeCaptures(base(), [first]);
    const out = mergeCaptures(once, [tagged]);
    expect(out.bookmarks!.map((b) => [b.id, b.tag, b.sec])).toEqual([['cap:c2', 'proof', 125]]);
    expect(mergeCaptures(out, [tagged])).toBe(out);
    // The dashboard was closed in between: the same single bookmark.
    expect(mergeCaptures(base(), [tagged]).bookmarks).toHaveLength(1);
    // Deleted before the tag arrived: it stays deleted.
    const gone: AppState = { ...once, bookmarks: [], deletedCaptureIds: withTombstone(once, 'cap:c1') };
    expect(mergeCaptures(gone, [tagged]).bookmarks).toEqual([]);
  });
  it('undo on the player takes the item away, or never adds it', () => {
    const undone = cap({ id: 'c2', replaces: ['c1'], removed: true });
    expect(mergeCaptures(mergeCaptures(base(), [cap()]), [undone]).bookmarks).toEqual([]);
    const s = base();
    expect(mergeCaptures(s, [undone])).toBe(s);
  });
  it('tombstone ignores app-made items', () => {
    const s = base();
    expect(withTombstone(s, 'bm-1')).toEqual([]);
  });
});

describe('selectors', () => {
  it('dueReviews: unresolved and on or before today', () => {
    const s = base();
    const mk = (id: string, reviewOn?: string, resolved = false) => ({ id, target: { kind: 'general' as const }, text: id, resolved, reviewOn, createdAt: 'x' });
    const st = { ...s, confusions: [mk('a', '2026-12-19'), mk('b', '2026-12-18'), mk('c', '2026-12-20'), mk('d', '2026-12-01', true), mk('e')] };
    expect(dueReviews(st, '2026-12-19').map((c) => c.id)).toEqual(['b', 'a']);
  });
  it('bookmarksForLecture sorts; notesFor matches target', () => {
    const s = base();
    const st: AppState = {
      ...s,
      bookmarks: [
        { id: '1', lectureId: 'x', sec: 50, createdAt: '' },
        { id: '2', lectureId: 'x', sec: 10, createdAt: '' },
        { id: '3', lectureId: 'y', sec: 1, createdAt: '' },
      ],
      notes: [{ id: 'n', target: { kind: 'sheet', id: 's1', questionId: 'q' }, body: '', createdAt: '', updatedAt: '' }],
    };
    expect(bookmarksForLecture(st, 'x').map((b) => b.id)).toEqual(['2', '1']);
    expect(notesFor(st, { kind: 'sheet', id: 's1' })).toHaveLength(1);
    expect(notesFor(st, { kind: 'sheet', id: 's2' })).toHaveLength(0);
  });
});

describe('one spot, marked twice', () => {
  const at = '2026-12-20T10:00:00.000Z';
  const bookmarks = [
    { id: 'b1', lectureId: 'l1', sec: 100, createdAt: at },
    { id: 'b2', lectureId: 'l1', sec: 300, createdAt: at },
  ];
  const c = (id: string, lecture: string, sec: number) => ({ id, target: { kind: 'lecture' as const, id: lecture, sec }, text: '', resolved: false, createdAt: at });
  it('pairs a bookmark with the closest flag a few seconds away on the same lecture, each once', () => {
    const { ofBookmark, ofConfusion } = sameSpots({ bookmarks, confusions: [c('far', 'l1', 108), c('near', 'l1', 103), c('other', 'l2', 300), c('late', 'l1', 340)] });
    expect([...ofBookmark].map(([b, x]) => [b, x.id])).toEqual([['b1', 'near']]);
    expect(ofConfusion.get('near')?.id).toBe('b1');
    expect(ofConfusion.size).toBe(1);
  });
});
