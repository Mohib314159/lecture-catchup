import type {
  AppState,
  EchoLessonSnapshot,
  EchoWatchRecord,
  ExtensionData,
  ISODate,
  Lecture,
  Module,
  MoodleCourseSnapshot,
  MoodleSnapshot,
  ProblemSheet,
  StudySession,
} from './types';
import { toISODate } from './dates';

/* ------------------------------ matching ------------------------------ */

const ROMAN: Record<string, string> = {
  i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10',
};

/** Lowercase, drop years like 2026/27, drop punctuation, roman numerals I-X -> digits. */
function norm(s: string): string {
  const noYears = s.toLowerCase().replace(/\b(19|20)\d{2}(\s*[/-]\s*\d{2,4})?\b/g, ' ');
  return noYears
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => ROMAN[t] ?? t)
    .join(' ');
}

function plain(s: string): string {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ');
}

function moduleMatches(m: Module, text: string): boolean {
  if (m.code) {
    const code = plain(m.code);
    if (code && ` ${plain(text)} `.includes(` ${code} `)) return true;
  }
  const name = norm(m.name);
  return !!name && ` ${norm(text)} `.includes(` ${name} `);
}

function uniqueMatch(candidates: Module[], text: string): Module | undefined {
  const hits = candidates.filter((m) => moduleMatches(m, text));
  return hits.length === 1 ? hits[0] : undefined;
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  taken.add(id);
  return id;
}

const GENERIC_TITLE = /^\s*lecture\s*\d*\s*$/i;

function localDate(iso: string): ISODate | undefined {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : toISODate(d);
}

/* ------------------------------ echo360 ------------------------------ */

function mergeEcho(s: AppState, ext: ExtensionData): void {
  const sections = ext.echoSections ?? {};
  const sectionIds = Object.keys(sections).sort();
  const lectureIds = new Set(s.lectures.map((l) => l.id));

  for (const sid of sectionIds) {
    const section = sections[sid];
    let mod = s.modules.find((m) => m.echoSectionId === sid);
    if (!mod) {
      const candidates = s.modules.filter((m) => !m.echoSectionId);
      mod = uniqueMatch(candidates, section.name);
      if (!mod) continue;
      mod.echoSectionId = sid;
    }
    const moduleId = mod.id;
    const lessons: EchoLessonSnapshot[] = section.lessons
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => !l.future)
      .sort((a, b) => (a.l.startISO ?? '').localeCompare(b.l.startISO ?? '') || a.i - b.i)
      .map(({ l }) => l);

    const byLesson = new Map<string, Lecture>();
    for (const lec of s.lectures) {
      if (lec.moduleId === moduleId && lec.echoLessonId) byLesson.set(lec.echoLessonId, lec);
    }
    const manual = s.lectures
      .filter((l) => l.moduleId === moduleId && !l.echoLessonId)
      .sort((a, b) => a.index - b.index);
    let maxIndex = s.lectures.filter((l) => l.moduleId === moduleId).reduce((x, l) => Math.max(x, l.index), 0);

    for (const lesson of lessons) {
      let lec = byLesson.get(lesson.lessonId);
      if (!lec) {
        const adopt = manual.shift();
        if (adopt) {
          lec = adopt;
        } else {
          lec = {
            id: uniqueId(`${moduleId}-echo-${hash(lesson.lessonId)}`, lectureIds),
            moduleId,
            index: ++maxIndex,
            title: lesson.title || 'Lecture',
            durationMin: lesson.scheduledMin ?? 50,
            watchedFraction: 0,
            done: false,
            source: 'echo360',
          };
          s.lectures.push(lec);
        }
        byLesson.set(lesson.lessonId, lec);
      }
      lec.source = 'echo360';
      lec.echoLessonId = lesson.lessonId;
      lec.url = lesson.url;
      if (lesson.startISO) lec.recordedAt = lesson.startISO;
      if (lesson.title && GENERIC_TITLE.test(lec.title) && lec.title !== lesson.title) lec.title = lesson.title;
    }

    // Renumber: echo-linked lectures chronologically, then manual-only lectures in their old order.
    const own = s.lectures.filter((l) => l.moduleId === moduleId);
    const echoL = own
      .filter((l) => l.echoLessonId)
      .sort((a, b) => {
        const ra = a.recordedAt ?? '\uffff';
        const rb = b.recordedAt ?? '\uffff';
        return ra.localeCompare(rb) || a.index - b.index;
      });
    if (echoL.length === 0) continue;
    const rest = own.filter((l) => !l.echoLessonId).sort((a, b) => a.index - b.index);
    [...echoL, ...rest].forEach((l, i) => {
      if (l.index !== i + 1) l.index = i + 1;
    });
  }
}

function mergeWatch(s: AppState, ext: ExtensionData): void {
  const watch = ext.watch ?? {};
  const sessionIdx = new Map<string, number>();
  s.sessions.forEach((x, i) => sessionIdx.set(x.id, i));

  for (const lec of s.lectures) {
    if (!lec.echoLessonId) continue;
    const rec: EchoWatchRecord | undefined = watch[lec.echoLessonId];
    if (!rec) continue;

    if (rec.durationSec && rec.durationSec > 0) {
      const dm = Math.max(1, Math.round(rec.durationSec / 60));
      if (lec.durationMin !== dm) lec.durationMin = dm;
      const frac = Math.min(1, Math.max(0, rec.coveredSec / rec.durationSec));
      if (frac > lec.watchedFraction) lec.watchedFraction = frac;
    }
    if (rec.completed && !lec.done) {
      lec.done = true;
      if (!lec.doneAt) lec.doneAt = rec.updatedAt;
      if (lec.watchedFraction < 1 && !(rec.durationSec && rec.durationSec > 0)) lec.watchedFraction = 1;
    }
    const active = Math.round((rec.activeSec / 60) * 10) / 10;
    const cur = lec.actualMin ?? 0;
    if (active > cur) lec.actualMin = active;

    const dates = Object.keys(rec.activeByDate ?? {}).sort();
    for (const date of dates) {
      const minutes = Math.round(rec.activeByDate[date] / 60);
      if (minutes < 1) continue;
      const id = `ext:${rec.lessonId}:${date}`;
      const at = sessionIdx.get(id);
      if (at !== undefined) {
        const ex = s.sessions[at];
        if (ex.minutes !== minutes) ex.minutes = minutes;
        if (ex.refId !== lec.id) ex.refId = lec.id;
        if (ex.moduleId !== lec.moduleId) ex.moduleId = lec.moduleId;
      } else {
        const sess: StudySession = {
          id,
          date,
          kind: 'lecture',
          refId: lec.id,
          moduleId: lec.moduleId,
          minutes,
          source: 'extension',
        };
        sessionIdx.set(id, s.sessions.length);
        s.sessions.push(sess);
      }
    }
  }
}

/* ------------------------------ moodle ------------------------------ */

function sheetNumber(title: string): number | undefined {
  const t = title.replace(/\b(19|20)\d{2}(\s*[/-]\s*\d{2,4})?\b/g, ' ');
  const m = /\d+/.exec(t);
  return m ? parseInt(m[0], 10) : undefined;
}

function mergeMoodle(s: AppState, moodle: MoodleSnapshot): void {
  const courses = [...(moodle.courses ?? [])].sort((a, b) => a.id - b.id);
  const sheetIds = new Set(s.sheets.map((x) => x.id));

  for (const course of courses) {
    let mod = s.modules.find((m) => m.moodleCourseId === course.id);
    if (!mod) {
      const candidates = s.modules.filter((m) => m.moodleCourseId === undefined);
      mod = uniqueMatch(candidates, `${course.fullname} ${course.shortname}`) ??
        uniqueMatch(candidates, course.fullname) ??
        uniqueMatch(candidates, course.shortname);
      if (!mod) continue;
      mod.moodleCourseId = course.id;
    }
    mergeMoodleCourse(s, mod, course, moodle, sheetIds);
  }
}

function mergeMoodleCourse(
  s: AppState,
  mod: Module,
  course: MoodleCourseSnapshot,
  moodle: MoodleSnapshot,
  sheetIds: Set<string>,
): void {
  const items = course.items.filter((i) => i.kind === 'sheet' || i.kind === 'assignment');
  const nums = items.map((i) => sheetNumber(i.title)).filter((n): n is number => n !== undefined);
  const maxNum = nums.length ? Math.max(...nums) : 0;
  const totalLectures = s.lectures.filter((l) => l.moduleId === mod.id).length;
  const events = moodle.events ?? [];

  for (const item of items) {
    const ev =
      events.find((e) => e.url && e.url === item.url) ??
      events.find(
        (e) =>
          (e.courseId === undefined || e.courseId === course.id) &&
          norm(e.name) === norm(item.title) &&
          norm(item.title) !== '',
      );
    const dueISO = ev?.dueISO ?? item.dueISO;
    const due = dueISO ? localDate(dueISO) : undefined;

    const existing = s.sheets.find((x) => x.url === item.url);
    if (existing) {
      if (existing.source === 'moodle' && existing.dueDate === undefined && due) existing.dueDate = due;
      continue;
    }
    const k = sheetNumber(item.title);
    let afterLecture: number | undefined;
    if (k !== undefined && maxNum > 0 && totalLectures > 0) {
      afterLecture = Math.min(totalLectures, Math.round((k * totalLectures) / maxNum));
    }
    const sheet: ProblemSheet = {
      id: uniqueId(`${mod.id}-moodle-${hash(item.url)}`, sheetIds),
      moduleId: mod.id,
      title: item.title,
      estMin: 150,
      progress: 0,
      done: false,
      source: 'moodle',
      url: item.url,
    };
    if (afterLecture !== undefined) sheet.afterLecture = afterLecture;
    if (due) sheet.dueDate = due;
    s.sheets.push(sheet);
  }
}

/* ------------------------------ entry ------------------------------ */

/**
 * Merge what the extension collected into the app state. Pure and idempotent;
 * returns the same reference when nothing changes.
 */
export function mergeExtensionData(state: AppState, ext: ExtensionData): AppState {
  const next: AppState = structuredClone(state);
  mergeEcho(next, ext);
  mergeWatch(next, ext);
  if (ext.moodle) mergeMoodle(next, ext.moodle);
  return JSON.stringify(next) === JSON.stringify(state) ? state : next;
}
