import { useMemo, useState } from 'react';
import type { AppState, ISODate, MoodleEvent, TaskKind } from '@core';
import { baseStateForMvd, minimumViableDay, withMvd, type MvdPick } from '@core/mvd';
import { formatDate, formatMin } from '../../lib/format';
import { toast } from '../../lib/toast';
import { Modal, ModuleDot } from '../../components/ui';
import { getState, mutate } from '../../state/store';

const PRESETS = [30, 60, 90, 120, 180];

/** Put back today's availability override and minimum-viable-day record exactly as they were. */
function restore(today: ISODate, prev: { override?: number; mvd?: AppState['mvd'] }) {
  mutate((s) => {
    const overrides = { ...s.availability.overrides };
    if (prev.override === undefined) delete overrides[today];
    else overrides[today] = prev.override;
    const next: AppState = { ...s, availability: { ...s.availability, overrides } };
    if (prev.mvd) next.mvd = prev.mvd;
    else delete next.mvd;
    return next;
  });
}

/** Remove today's minimum viable day (back to the normal plan for today). */
export function clearShortDay(today: ISODate) {
  const s = getState();
  if (s.mvd?.date !== today) return;
  const prev = { override: s.availability.overrides[today], mvd: s.mvd };
  mutate((st) => baseStateForMvd(st, today));
  toast('Back to the full plan for today', { label: 'Undo', run: () => restore(today, prev) });
}

function reasonLabel(p: MvdPick): string {
  if (p.reason === 'deadline') return p.dueDate ? `Due ${formatDate(p.dueDate, 'short')}` : 'Deadline';
  if (p.reason === 'in-progress') return 'In progress';
  if (p.reason === 'priority') return 'High priority';
  return 'Next in plan';
}

interface Props {
  open: boolean;
  onClose: () => void;
  state: AppState;
  today: ISODate;
  events?: MoodleEvent[];
  activeRef?: { kind: TaskKind; refId: string } | null;
  moduleOf: (id: string) => { name: string; color: string };
}

/** "Short on time today?": pick how long you have, see what matters most and what moves. */
export function MvdModal({ open, onClose, state, today, events, activeRef, moduleOf }: Props) {
  const current = state.mvd?.date === today ? state.mvd.minutes : undefined;
  const [minutes, setMinutes] = useState<number>(current ?? 60);
  const [custom, setCustom] = useState('');

  const r = useMemo(
    () => (open ? minimumViableDay(state, today, minutes, { events, activeRef: activeRef ?? undefined }) : null),
    [open, state, today, minutes, events, activeRef],
  );

  const apply = () => {
    if (!r) return;
    const s = getState();
    const prev = { override: s.availability.overrides[today], mvd: s.mvd };
    mutate((st) => withMvd(baseStateForMvd(st, today), r));
    onClose();
    toast(r.minutes === 0 ? 'Today is a day off' : `Today set to ${formatMin(r.minutes)}`, { label: 'Undo', run: () => restore(today, prev) }, 6000);
  };

  const pickCustom = (v: string) => {
    setCustom(v);
    const n = Math.round(Number(v));
    if (v !== '' && Number.isFinite(n) && n >= 0 && n <= 24 * 60) setMinutes(n);
  };

  return (
    <Modal open={open} onClose={onClose} title="Short on time today?" width={600}>
      <div className="space-y-5">
        <div>
          <div className="label">How much time do you have left today?</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                className={`chip ${minutes === p && custom === '' ? 'chip-on' : ''}`}
                onClick={() => {
                  setCustom('');
                  setMinutes(p);
                }}
              >
                {formatMin(p)}
              </button>
            ))}
            <label className="ml-1 flex items-center gap-2 text-sm text-ink-3">
              <input
                className="input num h-7 w-20"
                type="number"
                min={0}
                max={1440}
                step={5}
                inputMode="numeric"
                placeholder="Other"
                value={custom}
                onChange={(e) => pickCustom(e.target.value)}
                aria-label="Minutes left today"
              />
              min
            </label>
          </div>
        </div>

        {r && (
          <>
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="label">{r.picks.length ? 'Do these, in this order' : 'Today'}</div>
                {r.picks.length > 0 && <span className="num text-xs text-ink-3">{formatMin(r.pickedMin)}</span>}
              </div>
              {r.picks.length ? (
                <ol className="mt-2 space-y-1.5">
                  {r.picks.map((p, i) => {
                    const m = moduleOf(p.moduleId);
                    return (
                      <li key={p.id} className="flex items-center gap-3 rounded-md bg-raised/60 px-3 py-2">
                        <span className="num w-4 shrink-0 text-xs text-ink-3">{i + 1}</span>
                        <ModuleDot color={m.color} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-ink">
                            {p.title}
                            {p.isPartial && <span className="text-ink-3"> (part)</span>}
                          </div>
                          <div className="truncate text-xs text-ink-3">
                            {m.name} · {reasonLabel(p)}
                          </div>
                        </div>
                        <span className="num shrink-0 text-sm text-ink-2">{formatMin(p.minutes)}</span>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="mt-2 text-sm text-ink-2">A day off. Everything planned for today moves to the coming days.</p>
              )}
            </div>

            {r.rollForward.length > 0 && (
              <div>
                <div className="label">Moves to the coming days</div>
                <p className="mt-1.5 text-sm text-ink-2">
                  {r.rollForward
                    .slice(0, 3)
                    .map((x) => x.title)
                    .join(', ')}
                  {r.rollForward.length > 3 ? ` and ${r.rollForward.length - 3} more` : ''}
                  <span className="num text-ink-3"> · {formatMin(r.rollForwardMin)}</span>
                </p>
              </div>
            )}

            <div>
              <div className="label">What this changes</div>
              <ul className="mt-1.5 space-y-1 text-sm text-ink-2">
                {r.notes.map((n, i) => (
                  <li key={i} className={/doesn't fit|out of reach|past your target|after /.test(n) ? 'text-warn' : undefined}>
                    {n}
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={apply} disabled={!r}>
            {current != null ? 'Update today' : 'Use this for today'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
