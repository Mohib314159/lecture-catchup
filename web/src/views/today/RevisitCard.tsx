import { useMemo } from 'react';
import { unfinishedQuestions, type AppState, type ISODate } from '@core';
import { useRevisitSettings } from '../../state/revisit';

/** A quiet pointer to questions due for another go. Nothing when none are due or Revisit is off. */
export function RevisitCard({ state, today }: { state: AppState; today: ISODate }) {
  const { enabled, afterDays } = useRevisitSettings();
  const n = useMemo(() => unfinishedQuestions(state, today, { afterDays }).filter((q) => q.due).length, [state, today, afterDays]);
  if (!enabled || n === 0) return null;
  return (
    <a href="#/revisit" className="card mt-8 flex items-center justify-between px-4 py-3 text-sm text-ink transition-colors hover:bg-raised/60">
      <span>
        Revisit <span className="num text-ink-3">· {n} due</span>
      </span>
      <span aria-hidden className="text-ink-4">
        →
      </span>
    </a>
  );
}
