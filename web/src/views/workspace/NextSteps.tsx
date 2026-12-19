import { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { nextPlannedTask, today as todayFn } from '@core';
import type { ProblemSheet } from '@core';
import { isResolved, isSheetComplete, nextUnresolvedId, unresolved } from '@core/questions';
import { getState } from '../../state/store';
import { navigate } from '../../router';
import { openTask } from '../../state/workspace';

function nextSheetOf(sheet: ProblemSheet): ProblemSheet | undefined {
  const all = getState().sheets.filter((s) => !s.done && s.id !== sheet.id);
  const key = (s: ProblemSheet) => s.afterLecture ?? 0;
  const same = all.filter((s) => s.moduleId === sheet.moduleId && key(s) >= key(sheet)).sort((a, b) => key(a) - key(b));
  const rest = all.filter((s) => s.moduleId !== sheet.moduleId).sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
  return same[0] ?? all.filter((s) => s.moduleId === sheet.moduleId)[0] ?? rest[0];
}

/** Shown when the selected question is resolved or the whole sheet is finished. */
export function NextSteps({ sheet, questionId, onSelect }: { sheet: ProblemSheet; questionId?: string; onSelect: (id: string) => void }) {
  const qs = sheet.questions ?? [];
  const q = qs.find((x) => x.id === questionId);
  const complete = isSheetComplete(qs);
  const resolvedHere = !!q && isResolved(q.status);
  const show = complete || resolvedHere;
  // Planning is not free: only compute it while the card is visible, and not on every timer tick.
  const task = useMemo(() => (show && complete ? nextPlannedTask(getState(), todayFn(), sheet.id) : undefined), [show, complete, sheet.id]);
  const nextSheet = useMemo(() => (show && complete ? nextSheetOf(sheet) : undefined), [show, complete, sheet.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!show) return null;

  const nextQ = nextUnresolvedId(qs, questionId);
  const nextQuestion = nextQ ? qs.find((x) => x.id === nextQ) : undefined;
  const open = unresolved(qs);

  return (
    <div className="rounded-md bg-accent/10 px-3 py-3">
      <div className="text-sm font-medium text-ink">
        {complete ? 'Sheet finished' : `Question ${q!.label} resolved`}
        {complete && qs.some((x) => x.status === 'skipped') && <span className="font-normal text-ink-2">, with some skipped</span>}
      </div>
      {!complete && open.length > 0 && (
        <div className="mt-0.5 text-xs text-ink-2">
          {open.length} still open, not counted as solved.
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {nextQuestion && (
          <button type="button" className="btn-primary" onClick={() => onSelect(nextQuestion.id)}>
            Next question {nextQuestion.label}
            <ArrowRight size={14} strokeWidth={2} />
          </button>
        )}
        {task && (
          <button type="button" className="btn" onClick={() => openTask({ kind: task.kind, refId: task.refId })} title={task.title}>
            Next {task.kind === 'lecture' ? 'lecture' : 'task'}
          </button>
        )}
        {nextSheet && (
          <button type="button" className="btn" onClick={() => navigate('sheet', nextSheet.id)} title={nextSheet.title}>
            Next sheet
          </button>
        )}
        <button type="button" className="btn-ghost" onClick={() => navigate('today')}>
          Back to plan
        </button>
      </div>
      {task && <div className="mt-2 truncate text-2xs text-ink-3">Up next in your plan: {task.title}</div>}
    </div>
  );
}
