import { useMemo } from 'react';
import { addDays, type AppState, type ISODate } from '@core';
import { dueReviews } from '@core/captures';
import { resolveConfusion, scheduleReview } from '../../state/notes';
import { openLecture, openSheet } from '../../state/workspace';

const SHOWN = 3;

/** Confusions the user chose to come back to, due today or earlier. Only shown when there are some. */
export function ReviewsCard({ state, today }: { state: AppState; today: ISODate }) {
  const due = useMemo(() => dueReviews(state, today), [state, today]);
  if (due.length === 0) return null;
  const lectures = new Map(state.lectures.map((l) => [l.id, l.title]));
  const sheets = new Map(state.sheets.map((s) => [s.id, s.title]));

  return (
    <section className="card p-4" aria-label="Reviews due">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="heading text-lg">To review</h3>
        <a href="#/notes" className="num text-xs text-ink-3 transition-colors hover:text-ink">
          {due.length} due
        </a>
      </div>
      <ul className="mt-3 space-y-3">
        {due.slice(0, SHOWN).map((c) => {
          const t = c.target;
          const where = t.kind === 'lecture' ? lectures.get(t.id) : t.kind === 'sheet' ? sheets.get(t.id) : undefined;
          const open = t.kind === 'lecture' ? () => openLecture(t.id) : t.kind === 'sheet' ? () => openSheet(t.id) : undefined;
          return (
            <li key={c.id} className="min-w-0">
              <p className="line-clamp-2 text-sm text-ink">{c.text}</p>
              <div className="mt-1 flex items-center gap-1 text-xs text-ink-3">
                {where && open ? (
                  <button type="button" className="min-w-0 truncate text-left hover:text-ink" onClick={open}>
                    {where}
                  </button>
                ) : (
                  <span className="min-w-0 truncate">{where ?? 'General'}</span>
                )}
                <span className="ml-auto flex shrink-0 gap-1">
                  <button type="button" className="btn-ghost h-6 px-1.5 text-xs" onClick={() => scheduleReview(c.id, addDays(today, 1))}>
                    Tomorrow
                  </button>
                  <button type="button" className="btn-ghost h-6 px-1.5 text-xs" onClick={() => resolveConfusion(c.id)}>
                    Understood
                  </button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
