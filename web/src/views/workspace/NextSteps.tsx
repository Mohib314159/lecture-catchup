import { useMemo } from 'react';
import { ArrowRight, Coffee } from 'lucide-react';
import { nextPlannedTask, today as todayFn } from '@core';
import type { ProblemSheet } from '@core';
import { getState } from '../../state/store';
import { navigate } from '../../router';
import { leaveSheetScreen, sheetOrigin } from '../../state/viewState';
import { TITLES } from '../../components/shell/nav';
import { session, useSession } from '../../state/session';
import { openTask } from '../../state/workspace';
import { nextOpenSheet } from '../../state/libraryOpen';
import { useAppState } from '../../state/store';

function nextSheetOf(sheet: ProblemSheet): ProblemSheet | undefined {
  const all = getState().sheets.filter((s) => !s.done && s.id !== sheet.id);
  const key = (s: ProblemSheet) => s.afterLecture ?? 0;
  const same = all.filter((s) => s.moduleId === sheet.moduleId && key(s) >= key(sheet)).sort((a, b) => key(a) - key(b));
  const rest = all.filter((s) => s.moduleId !== sheet.moduleId).sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
  return same[0] ?? all.filter((s) => s.moduleId === sheet.moduleId)[0] ?? rest[0];
}

/** Where to go once the sheet's pass is finished. Inside a study session, Next moves the session on. */
export function NextSteps({ sheet }: { sheet: ProblemSheet }) {
  const task = useMemo(() => nextPlannedTask(getState(), todayFn(), sheet.id), [sheet.id]);
  const nextSheet = useMemo(() => nextSheetOf(sheet), [sheet.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const sheets = useAppState((st) => st.sheets);
  const moduleName = useAppState((st) => st.modules.find((m) => m.id === sheet.moduleId));
  const sameModule = useMemo(() => nextOpenSheet(sheets, sheet.moduleId, sheet.id), [sheets, sheet.moduleId, sheet.id]);
  const s = useSession();
  const inSession = s.active && s.current?.kind === 'sheet' && s.current.refId === sheet.id && (s.phase === 'running' || s.phase === 'paused' || s.phase === 'transition');
  const next = () => {
    if (inSession) session.next();
    else if (task) openTask({ kind: task.kind, refId: task.refId });
  };
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {(task || inSession) && (
          <button type="button" className="btn-primary" onClick={next} title={task?.title}>
            Next {task?.kind === 'lecture' ? 'lecture' : 'task'}
            <ArrowRight size={16} strokeWidth={2} />
          </button>
        )}
        {sameModule && task?.refId !== sameModule.id && (
          <button type="button" className={`max-w-full [&>svg]:shrink-0 ${task || inSession ? 'btn' : 'btn-primary'} h-auto min-h-10 py-2 text-left`} onClick={() => navigate('sheet', sameModule.id)} title={sameModule.title}>
            <span className="min-w-0 break-words">Next sheet in {moduleName?.code || moduleName?.name || 'this module'}: {sameModule.title}</span>
            <ArrowRight size={16} strokeWidth={2} />
          </button>
        )}
        {nextSheet && !sameModule && (!task || task.refId !== nextSheet.id) && (
          <button type="button" className="btn h-10" onClick={() => navigate('sheet', nextSheet.id)} title={nextSheet.title}>
            Next sheet
          </button>
        )}
        {(inSession || !s.active) && (
          <button type="button" className="btn-ghost h-10" onClick={() => session.startBreak()}>
            <Coffee size={16} strokeWidth={1.75} /> Take a break
          </button>
        )}
        <button type="button" className="btn-ghost h-10" onClick={leaveSheetScreen}>
          Back to {TITLES[sheetOrigin() as keyof typeof TITLES] ?? 'Today'}
        </button>
      </div>
      {task && <div className="mt-2 truncate text-xs text-ink-3">Up next: {task.title}</div>}
    </div>
  );
}
