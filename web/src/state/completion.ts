/**
 * Lecture completion actions (dashboard side). OWNER: tracking agent.
 *
 * Completion is separate from coverage: ticking a lecture never changes `watchedFraction`
 * (unique coverage measured by the extension). Every change stamps `completionChangedAt`, so an
 * older automatic tracker event can never re-tick a lecture the user unticked.
 */
import type { CompletionSource, Lecture } from '@core';
import { mutate } from './store';

const nowISO = () => new Date().toISOString();

function applyDone(l: Lecture, done: boolean, source: CompletionSource, at: string): Lecture {
  return done
    ? { ...l, done: true, doneAt: l.done ? l.doneAt ?? at : at, completion: { source, at }, completionChangedAt: at }
    : { ...l, done: false, doneAt: undefined, completion: undefined, completionChangedAt: at };
}

/** Tick or untick one lecture from the dashboard. */
export function setLectureComplete(id: string, done: boolean, source: CompletionSource = 'app'): void {
  const at = nowISO();
  mutate((s) => ({ ...s, lectures: s.lectures.map((l) => (l.id === id ? applyDone(l, done, source, at) : l)) }));
}

/**
 * "Completed through lecture N": lectures 1..n of a module become done (source 'bulk'),
 * lectures after n are left exactly as they are. Returns an undo function that restores the
 * previous completion state of every lecture it changed (measured watch data is never touched).
 */
export function completeThrough(moduleId: string, n: number): () => void {
  const at = nowISO();
  const before = new Map<string, Pick<Lecture, 'done' | 'doneAt' | 'completion' | 'completionChangedAt'>>();
  mutate((s) => ({
    ...s,
    lectures: s.lectures.map((l) => {
      if (l.moduleId !== moduleId || l.index > n || l.done) return l;
      before.set(l.id, { done: l.done, doneAt: l.doneAt, completion: l.completion, completionChangedAt: l.completionChangedAt });
      return applyDone(l, true, 'bulk', at);
    }),
  }));
  return () => {
    const undoAt = nowISO();
    mutate((s) => ({
      ...s,
      lectures: s.lectures.map((l) => {
        const prev = before.get(l.id);
        // Restore the old status, but stamp the change time so tracker events older than the undo stay ignored.
        return prev ? { ...l, ...prev, completionChangedAt: undoAt } : l;
      }),
    }));
  };
}
