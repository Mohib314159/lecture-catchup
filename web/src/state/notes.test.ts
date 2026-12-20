import { beforeAll, describe, expect, it } from 'vitest';
import { actions, getState, mutate } from './store';
import { addBookmark, addConfusion, addNote, createAutosave, removeBookmark, resolveConfusion, scheduleReview, toggleWeak, unresolveConfusion } from './notes';
import { mergeCaptures } from '@core/captures';

describe('notes actions', () => {
  // A fresh install starts empty; the tombstone test needs the sample's lectures.
  beforeAll(() => actions.resetToSample());

  it('bookmark add/remove with tombstone for captured ids', () => {
    const id = addBookmark({ lectureId: 'x', sec: 61.9, label: ' hi ' });
    expect(getState().bookmarks!.find((b) => b.id === id)).toMatchObject({ sec: 61, label: 'hi' });
    removeBookmark(id);
    expect(getState().bookmarks!.some((b) => b.id === id)).toBe(false);
    expect(getState().deletedCaptureIds ?? []).toEqual([]);
  });
  it('captured bookmark delete leaves a tombstone and does not come back', () => {
    const s = getState();
    const lec = s.lectures[0];
    expect(lec).toBeTruthy();
    const patched = { ...s, lectures: s.lectures.map((l) => (l.id === lec.id ? { ...l, echoLessonId: 'LL' } : l)) };
    const cap = { id: 'k1', kind: 'bookmark' as const, lessonId: 'LL', sec: 5, at: '2026-12-18T00:00:00Z' };
    mutate(() => mergeCaptures(patched, [cap]));
    expect(getState().bookmarks!.some((b) => b.id === 'cap:k1')).toBe(true);
    removeBookmark('cap:k1');
    expect(getState().deletedCaptureIds).toContain('k1');
    const again = mergeCaptures(getState(), [cap]);
    expect(again).toBe(getState());
  });
  it('weak toggle, confusion resolve never automatic, review date', () => {
    const n = addNote({ target: { kind: 'general' }, body: 'x' });
    toggleWeak(n);
    expect(getState().notes!.find((x) => x.id === n)!.weak).toBe(true);
    const c = addConfusion({ target: { kind: 'general' }, text: 'why', confidence: 2 });
    scheduleReview(c, '2026-12-20');
    expect(getState().confusions!.find((x) => x.id === c)!.reviewOn).toBe('2026-12-20');
    resolveConfusion(c);
    expect(getState().confusions!.find((x) => x.id === c)).toMatchObject({ resolved: true });
    expect(getState().confusions!.find((x) => x.id === c)!.resolvedAt).toBeTruthy();
    unresolveConfusion(c);
    expect(getState().confusions!.find((x) => x.id === c)!.resolvedAt).toBeUndefined();
    scheduleReview(c, null);
    expect(getState().confusions!.find((x) => x.id === c)!.reviewOn).toBeUndefined();
  });
});

describe('createAutosave', () => {
  it('debounces and flushes', async () => {
    const got: string[] = [];
    const a = createAutosave<string>((v) => got.push(v), 20);
    a.push('a');
    a.push('ab');
    expect(got).toEqual([]);
    await new Promise((r) => setTimeout(r, 40));
    expect(got).toEqual(['ab']);
    a.push('abc');
    a.flush();
    expect(got).toEqual(['ab', 'abc']);
    a.flush();
    expect(got).toHaveLength(2);
  });
});
