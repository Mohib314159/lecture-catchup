/**
 * Revisit queue: questions left attempted ('stuck'), skipped or marked needs-revision, brought back a
 * few days later. It is its own list; the planner does not schedule them, but takes their time off the day
 * they are due when settings.countRevisit is set (revisitMinutes).
 *
 * SheetQuestion.revisitAt (local YYYY-MM-DD) overrides the default due date. "Snooze" stores a later
 * date. "Dismiss" stores REVISIT_DISMISSED ('9999-12-31'), which hides the question for good.
 */
import { addDays, diffDays, toISODate } from './dates';
import type { AppState, ISODate, ModuleId, QuestionStatus, SheetQuestion } from './types';

export const REVISIT_DISMISSED: ISODate = '9999-12-31';
export const REVISIT_AFTER_DAYS = 3;

/** At most this share of a day goes on questions due again; the rest waits for the next day. */
const REVISIT_SHARE = 1 / 3;

const UNFINISHED: ReadonlySet<QuestionStatus> = new Set(['stuck', 'skipped', 'needs-revision']);

export interface UnfinishedQuestion {
  sheetId: string;
  sheetTitle: string;
  moduleId: ModuleId;
  questionId: string;
  label: string;
  status: QuestionStatus;
  difficulty?: SheetQuestion['difficulty'];
  /** Total active seconds spent on the question. */
  sec: number;
  /** Local date of the latest lap (or of the last edit, when it has no laps). */
  lastAttempt?: ISODate;
  dueDate: ISODate;
  due: boolean;
}

function localDate(iso: string | undefined): ISODate | undefined {
  const t = iso ? new Date(iso) : undefined;
  return t && !Number.isNaN(t.getTime()) ? toISODate(t) : undefined;
}

function lastAttemptOf(q: SheetQuestion): ISODate | undefined {
  const latest = (q.laps ?? []).reduce((a, l) => (l.endedAt > a ? l.endedAt : a), '');
  return localDate(latest || q.updatedAt);
}

/** Due first, then hardest, then the one left longest. Dismissed, sample and solved questions never appear. */
export function unfinishedQuestions(state: AppState, today: ISODate, opts: { afterDays?: number } = {}): UnfinishedQuestion[] {
  const after = Math.max(0, Math.round(opts.afterDays ?? REVISIT_AFTER_DAYS));
  const modules = new Set(state.modules.filter((m) => m.origin !== 'sample' && !m.archived).map((m) => m.id));
  const out: UnfinishedQuestion[] = [];
  for (const s of state.sheets) {
    if (s.sample || !modules.has(s.moduleId)) continue;
    for (const q of s.questions ?? []) {
      if (!UNFINISHED.has(q.status) || q.revisitAt === REVISIT_DISMISSED) continue;
      const lastAttempt = lastAttemptOf(q);
      // A date that a later attempt has already passed is stale: count again from that attempt.
      const hasLaps = (q.laps?.length ?? 0) > 0;
      const stale = !!q.revisitAt && hasLaps && !!lastAttempt && lastAttempt >= q.revisitAt;
      const dueDate = q.revisitAt && !stale ? q.revisitAt : addDays(lastAttempt ?? today, after);
      out.push({
        sheetId: s.id,
        sheetTitle: s.title,
        moduleId: s.moduleId,
        questionId: q.id,
        label: q.label,
        status: q.status,
        difficulty: q.difficulty,
        sec: Math.max(0, q.activeSec || 0),
        lastAttempt,
        dueDate,
        due: dueDate <= today,
      });
    }
  }
  return out.sort(
    (a, b) =>
      Number(b.due) - Number(a.due) ||
      (b.difficulty ?? 0) - (a.difficulty ?? 0) ||
      (a.lastAttempt ?? '').localeCompare(b.lastAttempt ?? ''),
  );
}

/**
 * Minutes that questions due for another look take from each day, for days with `caps[i]` minutes from `today` on.
 * A question gets its share of the sheet's estimate. Overdue ones come first; what does not fit in a third of a day
 * moves to the next. A stuck question on an unfinished sheet is left out: the sheet's own time still covers it.
 */
export function revisitMinutes(state: AppState, today: ISODate, afterDays: number, caps: readonly number[], paceOf: (id: ModuleId) => number = () => 1): number[] {
  const sheets = new Map(state.sheets.map((s) => [s.id, s]));
  const due = caps.map(() => 0);
  for (const q of unfinishedQuestions(state, today, { afterDays })) {
    const s = sheets.get(q.sheetId)!;
    if (q.status === 'stuck' && !s.done) continue;
    const day = Math.max(0, diffDays(today, q.dueDate));
    const min = (s.estMin / Math.max(1, s.questions?.length ?? 1)) * paceOf(s.moduleId);
    if (day < due.length && min > 0 && Number.isFinite(min)) due[day] += min;
  }
  let waiting = 0;
  return caps.map((cap, i) => {
    waiting += due[i];
    const now = Math.min(waiting, Math.max(0, cap) * REVISIT_SHARE);
    waiting -= now;
    return now;
  });
}
