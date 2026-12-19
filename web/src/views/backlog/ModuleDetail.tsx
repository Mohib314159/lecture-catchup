import { useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { MODULE_COLORS, type Module } from '@core';
import { actions, useAppState } from '../../state/store';
import { formatHours } from '../../lib/format';
import { Segmented } from '../../components/ui';
import { Confirm, InlineText, Swatches, lectureMin, sheetMin } from './shared';
import { ThroughModal } from './ThroughModal';
import LecturesTable from './LecturesTable';
import SheetsTable from './SheetsTable';

export default function ModuleDetail({ module: m, onDeleted }: { module: Module; onDeleted: () => void }) {
  const [confirmDel, setConfirmDel] = useState(false);
  const [through, setThrough] = useState<number | null>(null);
  const lectures = useAppState((s) => s.lectures);
  const sheets = useAppState((s) => s.sheets);
  const leftMin =
    lectures.filter((l) => l.moduleId === m.id).reduce((a, l) => a + lectureMin(l, m), 0) +
    sheets.filter((x) => x.moduleId === m.id).reduce((a, x) => a + sheetMin(x), 0);
  const up = (patch: Partial<Module>) => actions.updateModule(m.id, patch);
  const step = (d: number) => up({ playbackSpeed: Math.min(3, Math.max(1, Math.round((m.playbackSpeed + d) * 4) / 4)) });
  const ohPct = Math.round(m.overhead * 100);
  const example = Math.round((60 / m.playbackSpeed) * (1 + m.overhead));

  return (
    <>
      <section className="card p-4 space-y-4">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full shrink-0" style={{ background: m.color }} />
          <InlineText value={m.name} onCommit={(v) => up({ name: v })} className="!text-lg !h-8 font-medium" />
          <div className="w-24 shrink-0">
            <InlineText value={m.code ?? ''} placeholder="Code" onCommit={(v) => up({ code: v })} className="font-mono !text-xs text-ink-2" />
          </div>
          <button className="btn-ghost shrink-0 hover:!text-bad" onClick={() => setConfirmDel(true)} aria-label="Delete module">
            <Trash2 size={14} strokeWidth={1.75} />
          </button>
        </div>

        <div className="grid gap-x-5 gap-y-4 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]">
          <div>
            <div className="label mb-1.5">Colour</div>
            <Swatches value={m.color} onChange={(c) => up({ color: c })} colors={MODULE_COLORS} />
          </div>
          <div>
            <div className="label mb-1.5">Playback speed</div>
            <div className="inline-flex items-center border border-line rounded bg-raised">
              <button className="h-9 w-9 flex items-center justify-center text-ink-2 hover:text-ink disabled:opacity-40" disabled={m.playbackSpeed <= 1} onClick={() => step(-0.25)} aria-label="Slower">
                <Minus size={14} strokeWidth={1.75} />
              </button>
              <span className="w-12 text-center text-sm num">{m.playbackSpeed}×</span>
              <button className="h-9 w-9 flex items-center justify-center text-ink-2 hover:text-ink disabled:opacity-40" disabled={m.playbackSpeed >= 3} onClick={() => step(0.25)} aria-label="Faster">
                <Plus size={14} strokeWidth={1.75} />
              </button>
            </div>
          </div>
          <div>
            <div className="label mb-1.5">Notes and pausing</div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={ohPct}
                onChange={(e) => up({ overhead: +e.target.value / 100 })}
                className="h-8 w-24 min-w-0 flex-1"
                style={{ accentColor: m.color }}
                aria-label="Overhead percent"
              />
              <span className="text-sm num w-10">{ohPct}%</span>
            </div>
            <p className="text-xs text-ink-3 mt-1 num">
              60 min recorded at {m.playbackSpeed}× + {ohPct}% ≈ {example} min
            </p>
          </div>
          <div>
            <div className="label mb-1.5">Priority</div>
            <Segmented
              options={[
                { value: '1', label: 'Low' },
                { value: '2', label: 'Normal' },
                { value: '3', label: 'High' },
              ]}
              value={String(m.priority)}
              onChange={(v) => up({ priority: +v as 1 | 2 | 3 })}
            />
          </div>
        </div>
        <p className="text-xs text-ink-3 num">
          {formatHours(leftMin)} left in {m.name} at these settings. Changing speed, priority or overhead keeps everything you have ticked and all measured watch time.
        </p>
      </section>

      <QuickSetup module={m} onThrough={setThrough} />
      <LecturesTable module={m} onThrough={setThrough} />
      <SheetsTable module={m} />

      <ThroughModal moduleId={m.id} n={through} onClose={() => setThrough(null)} />
      <Confirm
        open={confirmDel}
        title={`Delete ${m.name}?`}
        body="This also deletes its lectures and problem sheets. It can't be undone."
        confirmLabel="Delete module"
        onConfirm={() => {
          actions.removeModule(m.id);
          onDeleted();
        }}
        onClose={() => setConfirmDel(false)}
      />
    </>
  );
}

function QuickSetup({ module: m, onThrough }: { module: Module; onThrough: (n: number) => void }) {
  const have = useAppState((s) => s.lectures.filter((l) => l.moduleId === m.id).length);
  const [n, setN] = useState(have > 0 ? 0 : 24);
  const [dur, setDur] = useState(60);
  const doneNow = useAppState((s) => s.lectures.filter((l) => l.moduleId === m.id && l.done).length);
  const [k, setK] = useState(doneNow);

  const apply = () => {
    if (n > 0) actions.addLectures(m.id, n, dur);
    // "Watched K" only ever ticks lectures 1..K, after showing exactly what will change (with undo).
    if (k > doneNow) onThrough(Math.min(k, have + n));
    setN(0);
  };
  const num = (set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(Math.max(0, Math.floor(+e.target.value || 0)));
  const field = 'input w-16 text-center num mx-1';

  return (
    <section className="card px-4 py-3">
      <div className="flex flex-wrap items-center gap-y-2 text-sm text-ink-2">
        <span className="label mr-3">Quick setup</span>
        <span>{have > 0 ? 'Add' : 'I have'}</span>
        <input className={field} type="number" min={0} value={n} onChange={num(setN)} aria-label="Number of lectures" />
        <span>lectures of</span>
        <input className={field} type="number" min={1} value={dur} onChange={(e) => setDur(Math.max(1, +e.target.value || 1))} aria-label="Minutes each" />
        <span>min, I have completed through lecture</span>
        <input className={field} type="number" min={0} value={k} onChange={num(setK)} aria-label="Completed through lecture" />
        <button className="btn-primary ml-3" onClick={apply} disabled={n === 0 && k <= doneNow}>
          Apply
        </button>
      </div>
      <p className="mt-2 text-xs text-ink-3 num">
        {have > 0
          ? `${have} lectures already here; new ones are numbered ${have + 1}+. Completing through a lecture ticks 1 to that number (never unticks, never touches watch data) and asks you first.`
          : 'Lectures are created numbered 1 to N. You will be asked to confirm before the first K are marked done.'}
      </p>
    </section>
  );
}
