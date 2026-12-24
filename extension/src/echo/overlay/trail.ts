/**
 * The lectures opened one after another in this tab, so "Previous lecture" goes back to the one you were
 * actually on (after a wrong click, or an automatic move to the next). Kept in the page's sessionStorage:
 * lesson ids only, for this tab only, gone when the tab closes.
 */
export const TRAIL_KEY = 'lc-trail';
const MAX = 20;

interface Trail {
  ids: string[];
  /** The lesson that was opened with Previous lecture: it must not count down to the next one again. */
  returned?: string;
}

function read(): Trail {
  try {
    const t = JSON.parse(sessionStorage.getItem(TRAIL_KEY) ?? 'null') as Partial<Trail> | null;
    const ids = Array.isArray(t?.ids) ? t.ids.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 300) : [];
    return { ids, ...(typeof t?.returned === 'string' ? { returned: t.returned } : {}) };
  } catch {
    return { ids: [] };
  }
}

function write(t: Trail): void {
  try {
    sessionStorage.setItem(TRAIL_KEY, JSON.stringify({ ...t, ids: t.ids.slice(-MAX) }));
  } catch {
    /* storage blocked: Previous lecture falls back to the one before in the module */
  }
}

/** This lesson is on screen. `previous`: the lesson open here before it. `returned`: it was opened with Previous lecture. */
export function visit(lessonId: string): { previous?: string; returned: boolean } {
  let t = read();
  if (t.ids[t.ids.length - 1] !== lessonId) {
    t = { ids: [...t.ids, lessonId] };
    write(t);
  }
  const previous = t.ids[t.ids.length - 2];
  return { ...(previous ? { previous } : {}), returned: t.returned === lessonId };
}

/** Previous lecture was pressed: step back to `lessonId`. Call the result if it could not be opened after all. */
export function stepBack(lessonId: string): () => void {
  const before = read();
  const i = before.ids.lastIndexOf(lessonId);
  write({ ids: i >= 0 ? before.ids.slice(0, i + 1) : [lessonId], returned: lessonId });
  return () => write(before);
}
