/** What just happened, for a few seconds: undo it, or say how hard it was. In the full-size bar, and along the bottom of the panel beside the sheet. */
import type { ProblemSheet } from '@core';
import { lapTimer, type SheetRun } from '../../state/questions';
import { HelpChips } from './HelpChips';
import { useRating } from './hooks';
import { clock } from './labels';

export interface SaidProps {
  sheet: ProblemSheet;
  run?: SheetRun;
  /** Showing the solutions, once there are some to show. */
  solutions?: { label: string; title?: string; go: () => void };
  /** The panel says the part about sleep itself, where it stays until it is answered. */
  sleep?: boolean;
  className?: string;
}

export function Said({ sheet, run, solutions, sleep = true, className = 'sb-said' }: SaidProps) {
  const { open, last, question } = useRating(sheet, run);
  const slept = sleep ? run?.slept : undefined;
  if (!slept && !(open && last && question)) return null;
  return (
    <div className={className} role="status">
      {slept && (
        <p>
          Paused while your computer was asleep. {Math.round(slept.sec / 60)} min not counted.
          <button type="button" onClick={() => lapTimer.countSleep(sheet.id)}>
            Count it
          </button>
          <button type="button" onClick={() => lapTimer.dismissNote(sheet.id)}>
            OK
          </button>
        </p>
      )}
      {open && last && question && (
        <>
          <p>
            <span className="sb-what">
              {question.label} {last.outcome} in {clock(last.sec)}.
            </span>
            <button type="button" onClick={() => lapTimer.undo(sheet.id)} title="Undo (U)">
              Undo
            </button>
          </p>
          {last.outcome !== 'skipped' && (
            <div role="radiogroup" aria-label={`How hard was ${question.label}?`}>
              <span>How hard?</span>
              {([1, 2, 3, 4, 5] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={question.difficulty === n}
                  title={`${n} of 5${n === 1 ? ' (easy)' : n === 5 ? ' (very hard)' : ''}`}
                  onClick={() => lapTimer.rate(sheet.id, question.id, question.difficulty === n ? undefined : n)}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          {/* Along the bottom at every width: the bar has no room for three more. */}
          {last.outcome === 'solved' && (
            <p className="sb-help">
              <HelpChips sheetId={sheet.id} question={question} pressed={last.outcome} className="sb-chip" />
            </p>
          )}
          {last.outcome === 'attempted' && solutions && (
            <p>
              <button type="button" title={solutions.title} onClick={solutions.go}>
                {solutions.label}
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
