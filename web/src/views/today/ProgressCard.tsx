import { Clock3 } from 'lucide-react';
import { formatMin, pct } from '../../lib/format';
import { Ring } from '../../components/ui';
import type { TodayModel } from './model';

interface Props {
  model: TodayModel;
  /** Minutes chosen for today's minimum viable day, if one is applied. */
  shortDayMin?: number;
  onShortDay: () => void;
  onUndoShortDay: () => void;
}

/** Done versus planned today, as a ring, plus the "short on time" entry. */
export function ProgressCard({ model, shortDayMin, onShortDay, onUndoShortDay }: Props) {
  const t = model.totals;
  const frac = t.plannedMin > 0 ? t.doneMin / t.plannedMin : 0;
  const doneCount = model.rows.filter((r) => r.done).length;
  const overBy = t.plannedMin - t.capacityMin;
  const open = model.rows.some((r) => !r.done);

  return (
    <section className="card flex min-w-0 flex-col p-5" aria-label="Today's progress">
      <span className="label">Today's progress</span>

      <div className="mt-4 flex items-center gap-4">
        <Ring value={frac} size={76} stroke={6} color={frac >= 0.999 ? '#3DD68C' : '#8B7CF6'} trackColor="#1C2335">
          <span className="num text-base font-semibold text-ink">{pct(frac)}</span>
        </Ring>
        <div className="min-w-0">
          <div className="num font-display text-2xl font-bold text-ink">{formatMin(t.doneMin)}</div>
          <div className="num text-sm text-ink-3">of {formatMin(t.plannedMin)} planned</div>
          <div className="num mt-1 text-sm text-ink-2">
            {doneCount}/{model.rows.length} <span className="text-ink-3">tasks done</span>
          </div>
        </div>
      </div>

      <div className="num mt-4 space-y-1 text-xs text-ink-3">
        {t.lectureMin > 0 && (
          <div className="flex justify-between gap-2">
            <span>Lectures</span>
            <span>
              <span className="text-ink-2">{formatMin(t.lectureDoneMin)}</span> / {formatMin(t.lectureMin)}
            </span>
          </div>
        )}
        {t.sheetMin > 0 && (
          <div className="flex justify-between gap-2">
            <span>Problem sheets</span>
            <span>
              <span className="text-ink-2">{formatMin(t.sheetDoneMin)}</span> / {formatMin(t.sheetMin)}
            </span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span>Logged today</span>
          <span className="text-ink-2">{formatMin(t.loggedTodayMin)}</span>
        </div>
      </div>

      <div className="mt-auto text-xs text-ink-3">
        {overBy > 5 && t.capacityMin > 0 && (
          <div className="mt-2 text-warn">
            {formatMin(overBy)} more than the {formatMin(t.capacityMin)} you have today
          </div>
        )}
        {t.capacityMin === 0 && t.plannedMin > 0 && <div className="mt-2 text-warn">Planned on a day off</div>}
      </div>

      {shortDayMin != null ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-md bg-raised/70 px-3 py-2 text-sm">
          <span className="min-w-0 truncate text-ink-2">
            Short day: <span className="num text-ink">{formatMin(shortDayMin)}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            <button type="button" className="btn-ghost h-7 px-2" onClick={onShortDay}>
              Change
            </button>
            <button type="button" className="btn-ghost h-7 px-2" onClick={onUndoShortDay}>
              Undo
            </button>
          </span>
        </div>
      ) : open ? (
        <button type="button" className="btn-ghost mt-3 justify-start px-2 text-ink-3" onClick={onShortDay}>
          <Clock3 size={14} strokeWidth={1.75} />
          Short on time today?
        </button>
      ) : null}
    </section>
  );
}
