/**
 * Merging a backup into an app that found the same modules again by itself (a reinstall, another browser):
 * the same lecture then has another id there. Before merging, the ids in the backup are changed to the ones
 * already here, so nothing appears twice and notes stay on their lecture.
 */
import type { AppState, Lecture, Module, NoteTarget, ProblemSheet, SheetQuestion } from './types';

type Ids = Map<string, string>;

/** Both say what they are, and it is not the same. */
const clash = (a: unknown, b: unknown) => a !== undefined && b !== undefined && a !== b;
const words = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** MA258-15, MA 258 and ma258 are one module. */
const codeKey = (s: string | undefined) => /^([a-z]{2})\s*-?([0-9][0-9a-z]{2})/i.exec((s ?? '').trim())?.slice(1).join('').toUpperCase() ?? '';
const link = (u: string | undefined) => {
  if (!u) return '';
  try {
    const x = new URL(u);
    return x.host + decodeURI(x.pathname) + (x.searchParams.get('id') ? `?id=${x.searchParams.get('id')}` : '');
  } catch {
    return '';
  }
};

/**
 * Pairs items of `theirs` with the item here that is the same one, by the first key that names exactly one on
 * each side, unless `differ` knows they are two things. Items that share an id already are left alone, and an
 * item here is never paired twice.
 */
function pair<T extends { id: string }>(
  mine: readonly T[],
  theirs: readonly T[],
  keys: ((x: T, theirs: boolean) => string)[],
  differ: (x: T, y: T) => boolean = () => false,
): Ids {
  const both = new Set(mine.map((x) => x.id));
  const taken = new Set(theirs.filter((x) => both.has(x.id)).map((x) => x.id));
  const out: Ids = new Map();
  for (const key of keys) {
    const only = (list: readonly T[], theirSide: boolean) => {
      const by = new Map<string, T | null>();
      for (const x of list) {
        const k = key(x, theirSide);
        if (k) by.set(k, by.has(k) ? null : x);
      }
      return by;
    };
    const here = only(mine.filter((x) => !taken.has(x.id)), false);
    const there = only(theirs.filter((x) => !both.has(x.id) && !out.has(x.id)), true);
    for (const [k, y] of there) {
      const x = here.get(k);
      if (!x || !y || differ(x, y)) continue;
      out.set(y.id, x.id);
      taken.add(x.id);
    }
  }
  return out;
}

/** Module ids in `theirs` that are another id here. */
export function sameModules(mine: Pick<AppState, 'modules'>, theirs: Pick<AppState, 'modules'>): Map<string, string> {
  return pair<Module>(
    mine.modules,
    theirs.modules,
    [(m) => (m.moodleCourseId !== undefined ? String(m.moodleCourseId) : ''), (m) => m.echoSectionId ?? '', (m) => codeKey(m.code) || words(m.name)],
    // The same module in another year is another Moodle course.
    (x, y) => clash(x.moodleCourseId, y.moodleCourseId) || clash(x.echoSectionId, y.echoSectionId),
  );
}

/** `theirs` with the ids of `mine` wherever both hold the same module, lecture, sheet or question. */
export function withSameIds(mine: AppState, theirs: AppState): AppState {
  const modules = sameModules(mine, theirs);
  const mod = (id: string) => modules.get(id) ?? id;
  const modOf = (x: { moduleId: string }, theirSide: boolean) => (theirSide ? mod(x.moduleId) : x.moduleId);
  const lectures = pair<Lecture>(mine.lectures, theirs.lectures, [
    (l) => l.echoLessonId ?? '',
    (l) => link(l.url),
    (l, t) => `${modOf(l, t)}|${l.index}|${words(l.title)}`,
  ], (x, y) => clash(x.echoLessonId, y.echoLessonId));
  const sheets = pair<ProblemSheet>(mine.sheets, theirs.sheets, [
    (s) => link(s.url),
    (s) => s.resourceId ?? '',
    (s, t) => (words(s.title) ? `${modOf(s, t)}|${words(s.title)}` : ''),
  ], (x, y) => clash(x.url && link(x.url), y.url && link(y.url)));
  const lec = (id: string) => lectures.get(id) ?? id;
  const sheet = (id: string) => sheets.get(id) ?? id;

  // Questions found on each side have ids of their own: the same label on the same sheet is the same question.
  const mySheets = new Map(mine.sheets.map((s) => [s.id, s]));
  const questions = new Map<string, Ids>();
  for (const s of theirs.sheets) {
    const same = mySheets.get(sheet(s.id));
    if (!same?.questions?.length || !s.questions?.length) continue;
    const ids = pair<SheetQuestion>(same.questions, s.questions, [(q) => `${words(q.parentLabel)}|${words(q.label)}`]);
    if (ids.size) questions.set(s.id, ids);
  }
  if (!modules.size && !lectures.size && !sheets.size && !questions.size) return theirs;

  const question = (sheetId: string, id: string) => questions.get(sheetId)?.get(id) ?? id;
  const target = (t: NoteTarget): NoteTarget => {
    if (t.kind === 'lecture') return { ...t, id: lec(t.id) };
    if (t.kind === 'sheet') return { ...t, id: sheet(t.id), ...(t.questionId ? { questionId: question(t.id, t.questionId) } : {}) };
    if (t.kind === 'module') return { ...t, id: mod(t.id) };
    return t;
  };
  const keys = <V>(o: Record<string, V>, f: (id: string) => string) => Object.fromEntries(Object.entries(o).map(([k, v]) => [f(k), v]));
  /** "lecture:<id>" or "sheet:<id>", with whatever follows the id. */
  const task = (key: string) => {
    const [kind, id, ...rest] = key.split(':');
    return [kind, kind === 'lecture' ? lec(id ?? '') : kind === 'sheet' ? sheet(id ?? '') : id, ...rest].join(':');
  };

  return {
    ...theirs,
    modules: theirs.modules.map((m) => ({ ...m, id: mod(m.id) })),
    lectures: theirs.lectures.map((l) => ({ ...l, id: lec(l.id), moduleId: mod(l.moduleId) })),
    sheets: theirs.sheets.map((s) => ({
      ...s,
      id: sheet(s.id),
      moduleId: mod(s.moduleId),
      ...(s.selectedQuestionId ? { selectedQuestionId: question(s.id, s.selectedQuestionId) } : {}),
      ...(s.questions ? { questions: s.questions.map((q) => ({ ...q, id: question(s.id, q.id) })) } : {}),
    })),
    sessions: theirs.sessions.map((x) => ({
      ...x,
      refId: x.kind === 'lecture' ? lec(x.refId) : sheet(x.refId),
      moduleId: mod(x.moduleId),
      ...(x.questionId ? { questionId: question(x.refId, x.questionId) } : {}),
    })),
    ...(theirs.bookmarks ? { bookmarks: theirs.bookmarks.map((b) => ({ ...b, lectureId: lec(b.lectureId) })) } : {}),
    ...(theirs.notes ? { notes: theirs.notes.map((n) => ({ ...n, target: target(n.target) })) } : {}),
    ...(theirs.confusions ? { confusions: theirs.confusions.map((c) => ({ ...c, target: target(c.target) })) } : {}),
    ...(theirs.resourceEdits
      ? { resourceEdits: Object.fromEntries(Object.entries(theirs.resourceEdits).map(([k, e]) => [k, e.moduleId ? { ...e, moduleId: mod(e.moduleId) } : e])) }
      : {}),
    ...(theirs.exams
      ? {
          exams: keys(
            Object.fromEntries(
              Object.entries(theirs.exams).map(([k, e]) => [
                k,
                {
                  ...e,
                  papers: e.papers.map((p) => ({ ...p, questions: p.questions.map((q) => ({ ...q, lectures: keys(q.lectures, lec) })) })),
                  ...(e.grasp ? { grasp: keys(e.grasp, lec) } : {}),
                },
              ]),
            ),
            mod,
          ),
        }
      : {}),
    ...(theirs.queue
      ? { queue: { ...theirs.queue, order: theirs.queue.order.map(task), skipped: theirs.queue.skipped.map(task), ...(theirs.queue.added ? { added: theirs.queue.added.map(task) } : {}) } }
      : {}),
    ...(theirs.mvd ? { mvd: { ...theirs.mvd, taskIds: theirs.mvd.taskIds.map(task) } } : {}),
    ...(theirs.kept ? { kept: { ...theirs.kept, items: theirs.kept.items.map(([k, d, m]) => [task(k), d, m] as [string, string, number]) } } : {}),
  };
}
