/**
 * Lecture completion actions (dashboard side). OWNER: tracking agent.
 *
 * Completion is separate from coverage: ticking a lecture never changes `watchedFraction`
 * (unique coverage measured by the extension). Every change stamps `completionChangedAt`, so an
 * older automatic tracker event can never re-tick a lecture the user unticked.
 * The rules themselves live in core (`withLectureCompletion`), shared with the sync merge.
 */
import { withLectureCompletion, type CompletionSource, type Lecture } from '@core';
import { mutate } from './store';

const nowISO = () => new Date().toISOString();

/** Tick or untick one lecture from the dashboard. No-op if it is already in that state. */
export function setLectureComplete(id: string, done: boolean, source: CompletionSource = 'app'): void {
  const at = nowISO();
  mutate((s) => {
    const cur = s.lectures.find((l) => l.id === id);
    if (!cur || cur.done === done) return s;
    return { ...s, lectures: s.lectures.map((l) => (l.id === id ? withLectureCompletion(l, done, source, at) : l)) };
  });
}

type CompletionFields = Pick<Lecture, 'done' | 'doneAt' | 'completion' | 'completionChangedAt'>;

/**
 * "Completed through lecture N": lectures 1..n of a module become done (source 'bulk'),
 * lectures after n are left exactly as they are. Returns an undo function that restores the
 * previous completion state of every lecture it changed (measured watch data is never touched).
 */
export function completeThrough(moduleId: string, n: number): () => void {
  const at = nowISO();
  const before = new Map<string, CompletionFields>();
  mutate((s) => {
    const changed = s.lectures.some((l) => l.moduleId === moduleId && l.index <= n && !l.done);
    if (!changed) return s;
    return {
      ...s,
      lectures: s.lectures.map((l) => {
        if (l.moduleId !== moduleId || l.index > n || l.done) return l;
        before.set(l.id, { done: l.done, doneAt: l.doneAt, completion: l.completion, completionChangedAt: l.completionChangedAt });
        return withLectureCompletion(l, true, 'bulk', at);
      }),
    };
  });
  return () => {
    if (before.size === 0) return;
    const undoAt = nowISO();
    mutate((s) => ({
      ...s,
      lectures: s.lectures.map((l) => {
        const prev = before.get(l.id);
        if (!prev) return l;
        // Restore the old status, but stamp the change time so tracker events older than the undo stay ignored.
        const { doneAt: _d, completion: _c, ...rest } = l;
        return {
          ...rest,
          done: prev.done,
          ...(prev.doneAt ? { doneAt: prev.doneAt } : {}),
          ...(prev.completion ? { completion: prev.completion } : {}),
          completionChangedAt: undoAt,
        };
      }),
    }));
  };
}
