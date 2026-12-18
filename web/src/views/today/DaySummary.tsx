import { formatDate, formatMin, pct } from '../../lib/format';
import { ProgressBar, Ring } from '../../components/ui';
import type { TodayModel } from './model';

function Split({ label, done, total }: { label: string; done: number; total: number }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-ink-2">{label}</span>
        <span className="num text-ink-3">
          <span className="text-ink-2">{formatMin(done)}</span> / {formatMin(total)}
        </span>
      </div>
      <ProgressBar value={total > 0 ? done / total : 0} height={4} color="#A4AAB6" className="mt-1.5" />
    </div>
  );
}

export function DaySummary({ model }: { model: TodayModel }) {
  const t = model.totals;
  const frac = t.plannedMin > 0 ? t.doneMin / t.plannedMin : 0;
  const overBy = t.plannedMin - t.capacityMin;
  const doneCount = model.rows.filter((r) => r.done).length;

  return (
    <section className="card flex min-w-0 flex-col p-5" aria-label="Today's progress">
      <div className="flex items-center justify-between gap-2">
        <span className="label">Today</span>
        <span className="text-xs text-ink-3">{formatDate(model.today, 'short')}</span>
      </div>

      <div className="mt-4 flex items-center gap-4">
        <Ring value={frac} size={64} stroke={5} color={frac >= 0.999 ? '#5FC4A0' : '#8B9CF7'}>
          <span className="num text-sm font-semibold text-ink">{pct(frac)}</span>
        </Ring>
        <div className="min-w-0">
          <div className="num text-xl font-semibold text-ink">{formatMin(t.doneMin)}</div>
          <div className="num text-sm text-ink-3">of {formatMin(t.plannedMin)} planned</div>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        <Split label="Lectures" done={t.lectureDoneMin} total={t.lectureMin} />
        <Split label="Problem sheets" done={t.sheetDoneMin} total={t.sheetMin} />
      </div>

      <div className="mt-auto space-y-1 pt-4 text-xs text-ink-3">
        <div className="num flex justify-between gap-2">
          <span>
            {doneCount} of {model.rows.length} done
          </span>
          <span>Logged {formatMin(t.loggedTodayMin)}</span>
        </div>
        {overBy > 5 && t.capacityMin > 0 && (
          <div className="text-warn">
            {formatMin(overBy)} more than the {formatMin(t.capacityMin)} you have today
          </div>
        )}
        {t.capacityMin === 0 && t.plannedMin > 0 && <div className="text-warn">Planned on a day off</div>}
      </div>
    </section>
  );
}
