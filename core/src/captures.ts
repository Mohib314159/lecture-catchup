/**
 * Notes, bookmarks and confusions: merging overlay captures into AppState, plus pure selectors.
 * mergeCaptures is idempotent by capture id; the resulting item id is `cap:<captureId>`.
 */
import type { AppState, Bookmark, CaptureEvent, Confusion, ISODate, Note, NoteTarget } from './types';
import { lectureForLesson } from './next';

export const CAPTURE_PREFIX = 'cap:';

export const captureItemId = (captureId: string) => `${CAPTURE_PREFIX}${captureId}`;

/** Capture id behind an item id, or undefined for items created in the app. */
export function captureIdOf(itemId: string): string | undefined {
  return itemId.startsWith(CAPTURE_PREFIX) ? itemId.slice(CAPTURE_PREFIX.length) : undefined;
}

/**
 * Tombstone list after deleting item `itemId`. Returns the same array when the item did not come
 * from a capture, so callers can spread it without churn.
 */
export function withTombstone(state: Pick<AppState, 'deletedCaptureIds'>, itemId: string): string[] {
  const cur = state.deletedCaptureIds ?? [];
  const cid = captureIdOf(itemId);
  if (!cid || cur.includes(cid)) return cur;
  return [...cur, cid];
}

/**
 * Fold captures into state. Same reference back when nothing is added. Captures whose lesson is not
 * linked to a lecture yet are skipped (they stay in storage and merge once the lecture exists).
 * Items the user deleted are never recreated. A capture that replaces an earlier one (its tag or reason came a
 * moment after the save, or it was undone) takes over that item instead of adding a second.
 */
export function mergeCaptures(start: AppState, captures: readonly CaptureEvent[] | undefined | null): AppState {
  if (!captures || captures.length === 0) return start;
  const state = dropReplaced(start, captures);
  const bookmarks = state.bookmarks ?? [];
  const notes = state.notes ?? [];
  const confusions = state.confusions ?? [];
  const dead = new Set(state.deletedCaptureIds ?? []);
  const have = new Set<string>([...bookmarks, ...notes, ...confusions].map((x) => x.id));

  const addB: Bookmark[] = [];
  const addN: Note[] = [];
  const addC: Confusion[] = [];

  for (const c of captures) {
    if (!c || !c.id || c.removed || dead.has(c.id) || c.replaces?.some((r) => dead.has(r))) continue;
    const id = captureItemId(c.id);
    if (have.has(id)) continue;
    const lec = lectureForLesson(state, c.lessonId);
    if (!lec) continue;
    have.add(id);
    const at = c.at;
    const sec = typeof c.sec === 'number' && c.sec >= 0 ? Math.floor(c.sec) : undefined;
    const text = c.text?.trim() ? c.text.trim() : undefined;
    if (c.kind === 'bookmark') {
      addB.push({ id, lectureId: lec.id, sec: sec ?? 0, ...(text ? { label: text } : {}), ...(c.tag ? { tag: c.tag } : {}), createdAt: at });
    } else if (c.kind === 'note') {
      addN.push({ id, target: { kind: 'lecture', id: lec.id, ...(sec !== undefined ? { sec } : {}) }, body: text ?? '', createdAt: at, updatedAt: at });
    } else if (c.kind === 'confusion') {
      addC.push({ id, target: { kind: 'lecture', id: lec.id, ...(sec !== undefined ? { sec } : {}) }, text: text ?? '', resolved: false, createdAt: at });
    }
  }
  if (!addB.length && !addN.length && !addC.length) return state;
  return {
    ...state,
    bookmarks: addB.length ? [...bookmarks, ...addB] : state.bookmarks,
    notes: addN.length ? [...notes, ...addN] : state.notes,
    confusions: addC.length ? [...confusions, ...addC] : state.confusions,
  };
}

/** State without the items that a later capture has replaced or taken back. */
function dropReplaced(state: AppState, captures: readonly CaptureEvent[]): AppState {
  const gone = new Set(captures.flatMap((c) => (Array.isArray(c?.replaces) ? c.replaces : [])).map(captureItemId));
  const stale = (x: { id: string }) => gone.has(x.id);
  if (!gone.size || ![state.bookmarks, state.notes, state.confusions].some((l) => l?.some(stale))) return state;
  const keep = <T extends { id: string }>(l: T[] | undefined) => l?.filter((x) => !stale(x));
  return { ...state, bookmarks: keep(state.bookmarks), notes: keep(state.notes), confusions: keep(state.confusions) };
}

/* ------------------------------ selectors ------------------------------ */

/** Confusions with a review date on or before `today` that are not resolved, oldest review first. */
export function dueReviews(state: Pick<AppState, 'confusions'>, today: ISODate): Confusion[] {
  return (state.confusions ?? [])
    .filter((c) => !c.resolved && !!c.reviewOn && c.reviewOn <= today)
    .sort((a, b) => (a.reviewOn! < b.reviewOn! ? -1 : a.reviewOn! > b.reviewOn! ? 1 : 0));
}

/** True if two targets point at the same lecture / sheet(+question) / resource / module / general. */
export function sameTarget(a: NoteTarget, b: NoteTarget, ignoreDetail = true): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'general') return true;
  const bb = b as Exclude<NoteTarget, { kind: 'general' }>;
  if (a.id !== bb.id) return false;
  if (ignoreDetail) return true;
  if (a.kind === 'sheet' && b.kind === 'sheet') return a.questionId === b.questionId;
  return true;
}

export function notesFor(state: Pick<AppState, 'notes'>, target: NoteTarget): Note[] {
  return (state.notes ?? []).filter((n) => sameTarget(n.target, target));
}

export function confusionsFor(state: Pick<AppState, 'confusions'>, target: NoteTarget): Confusion[] {
  return (state.confusions ?? []).filter((c) => sameTarget(c.target, target));
}

/** Bookmarks of a lecture in recording order. */
export function bookmarksForLecture(state: Pick<AppState, 'bookmarks'>, lectureId: string): Bookmark[] {
  return (state.bookmarks ?? []).filter((b) => b.lectureId === lectureId).sort((a, b) => a.sec - b.sec);
}

/** A bookmark and a "confused" flag this close together on one lecture are about the same spot. */
export const SAME_SPOT_SEC = 10;

/**
 * Which bookmark and which flag belong together, closest first, each used once. Nothing is stored or changed:
 * the lists show the pair on one row's worth of information and both records stay.
 */
export function sameSpots(state: Pick<AppState, 'bookmarks' | 'confusions'>): { ofBookmark: Map<string, Confusion>; ofConfusion: Map<string, Bookmark> } {
  const near: { b: Bookmark; c: Confusion; gap: number }[] = [];
  for (const c of state.confusions ?? []) {
    if (c.target.kind !== 'lecture' || c.target.sec === undefined) continue;
    for (const b of state.bookmarks ?? []) {
      const gap = Math.abs(b.sec - c.target.sec);
      if (b.lectureId === c.target.id && gap <= SAME_SPOT_SEC) near.push({ b, c, gap });
    }
  }
  const ofBookmark = new Map<string, Confusion>();
  const ofConfusion = new Map<string, Bookmark>();
  for (const { b, c } of near.sort((x, y) => x.gap - y.gap)) {
    if (ofBookmark.has(b.id) || ofConfusion.has(c.id)) continue;
    ofBookmark.set(b.id, c);
    ofConfusion.set(c.id, b);
  }
  return { ofBookmark, ofConfusion };
}

/** Module a target belongs to, if it can be worked out. */
export function moduleOfTarget(state: Pick<AppState, 'lectures' | 'sheets'>, t: NoteTarget): string | undefined {
  if (t.kind === 'module') return t.id;
  if (t.kind === 'lecture') return state.lectures.find((l) => l.id === t.id)?.moduleId;
  if (t.kind === 'sheet') return state.sheets.find((s) => s.id === t.id)?.moduleId;
  return undefined;
}

export function weakNotes(state: Pick<AppState, 'notes'>): Note[] {
  return (state.notes ?? []).filter((n) => n.weak);
}
