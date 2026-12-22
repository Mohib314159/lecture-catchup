/**
 * Revisit queue: questions left attempted ('stuck'), skipped or marked needs-revision, brought back a
 * few days later. It is its own list; the planner does not schedule these.
 *
 * SheetQuestion.revisitAt (local YYYY-MM-DD) overrides the default due date. "Snooze" stores a later
 * date. "Dismiss" stores REVISIT_DISMISSED ('9999-12-31'), which hides the question for good.
 */
import { addDays, toISODate } from './dates';
import type { AppState, ISODate, ModuleId, QuestionStatus, SheetQuestion } from './types';

export const REVISIT_DISMISSED: ISODate = '9999-12-31';
export const REVISIT_AFTER_DAYS = 3;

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
