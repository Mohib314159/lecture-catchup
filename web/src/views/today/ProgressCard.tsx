import { formatMin } from '../../lib/format';
import { ProgressBar, tok } from '../../components/ui';
import type { TodayModel } from './model';

interface Props {
  model: TodayModel;
  /** Minutes chosen for today's minimum viable day, if one is applied. */
  shortDayMin?: number;
  onShortDay: () => void;
  onCooked: () => void;
  onUndoShortDay: () => void;
}

/**
 * The one progress element on Today: done versus planned, as a line of text and a hairline bar,
 * plus the "short on time" entry and a warning when today holds more than the time you have.
 * (Lecture / sheet split is on the list groups; logged time is under More.)
 */
export function TodayProgress({ model, shortDayMin, onShortDay, onCooked, onUndoShortDay }: Props) {
  const t = model.totals;
  const frac = t.plannedMin > 0 ? t.doneMin / t.plannedMin : 0;
  const doneCount = model.rows.filter((r) => r.done).length;
  const overBy = t.plannedMin - t.capacityMin;
  const open = model.rows.some((r) => !r.done);
  const complete = frac >= 0.999;

  return (
    <div aria-label="Today's progress">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold text-ink">Today's list</h2>
        <div className="num flex flex-wrap items-baseline gap-x-2 text-sm text-ink-3">
          <span>
            <span className="text-ink-2">{formatMin(t.doneMin)}</span> of {formatMin(t.plannedMin)}
          </span>
          <span aria-hidden>·</span>
          <span>
            {doneCount} of {model.rows.length} done
          </span>
          {shortDayMin != null ? (
            <>
              <span aria-hidden>·</span>
              <span>
                Short day <span className="text-ink-2">{formatMin(shortDayMin)}</span>
              </span>
              <button type="button" className="text-ink-3 underline-offset-4 hover:text-ink hover:underline" onClick={onShortDay}>
                Change
              </button>
              <button type="button" className="text-ink-3 underline-offset-4 hover:text-ink hover:underline" onClick={onUndoShortDay}>
                Undo
              </button>
            </>
          ) : open ? (
            <>
              <span aria-hidden>·</span>
              <button type="button" className="text-ink-3 underline-offset-4 hover:text-ink hover:underline" onClick={onShortDay}>
                Short on time?
              </button>
            </>
          ) : null}
          <span aria-hidden>·</span>
          <button type="button" className="text-ink-3 underline-offset-4 hover:text-ink hover:underline" onClick={onCooked}>
            I'm cooked
          </button>
        </div>
      </div>
      <ProgressBar value={frac} color={complete ? tok('good') : tok('accent')} height={3} className="mt-3" label="Done today" />
      {overBy > 5 && t.capacityMin > 0 && (
        <p className="num mt-2 text-sm text-warn">
          {formatMin(overBy)} more than the {formatMin(t.capacityMin)} you have today
        </p>
      )}
      {t.capacityMin === 0 && t.plannedMin > 0 && <p className="mt-2 text-sm text-warn">Planned on a day off</p>}
    </div>
  );
}
