import { useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { MODULE_COLORS, type Module } from '@core';
import { actions, useAppState } from '../../state/store';
import { Segmented } from '../../components/ui';
import { Confirm, InlineText, Swatches } from './shared';
import LecturesTable from './LecturesTable';
import SheetsTable from './SheetsTable';

export default function ModuleDetail({ module: m, onDeleted }: { module: Module; onDeleted: () => void }) {
  const [confirmDel, setConfirmDel] = useState(false);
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

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div>
            <div className="label mb-1.5">Colour</div>
            <Swatches value={m.color} onChange={(c) => up({ color: c })} colors={MODULE_COLORS} />
          </div>
          <div>
            <div className="label mb-1.5">Playback speed</div>
            <div className="inline-flex items-center border border-line rounded bg-raised">
              <button className="h-8 w-8 flex items-center justify-center text-ink-2 hover:text-ink disabled:opacity-40" disabled={m.playbackSpeed <= 1} onClick={() => step(-0.25)} aria-label="Slower">
                <Minus size={14} strokeWidth={1.75} />
              </button>
              <span className="w-12 text-center text-sm num">{m.playbackSpeed}×</span>
              <button className="h-8 w-8 flex items-center justify-center text-ink-2 hover:text-ink disabled:opacity-40" disabled={m.playbackSpeed >= 3} onClick={() => step(0.25)} aria-label="Faster">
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
                className="w-24 accent-[#8B9CF7]"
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
      </section>

      <QuickSetup module={m} />
      <LecturesTable module={m} />
      <SheetsTable module={m} />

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

function QuickSetup({ module: m }: { module: Module }) {
  const have = useAppState((s) => s.lectures.filter((l) => l.moduleId === m.id).length);
  const [n, setN] = useState(have > 0 ? 0 : 24);
  const [dur, setDur] = useState(60);
  const doneNow = useAppState((s) => s.lectures.filter((l) => l.moduleId === m.id && l.done).length);
  const [k, setK] = useState(doneNow);

  const apply = () => {
    if (n > 0) actions.addLectures(m.id, n, dur);
    // Treat K as the number watched out of the full list.
    actions.setLecturesDoneUpTo(m.id, Math.min(k, have + n));
    setN(0);
  };
  const num = (set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(Math.max(0, Math.floor(+e.target.value || 0)));
  const field = 'input w-16 text-center num mx-1';

  return (
    <section className="card p-4">
      <div className="label mb-2">Quick setup</div>
      <div className="flex flex-wrap items-center gap-y-2 text-sm text-ink-2">
        <span>{have > 0 ? 'Add' : 'I have'}</span>
        <input className={field} type="number" min={0} value={n} onChange={num(setN)} aria-label="Number of lectures" />
        <span>lectures of</span>
        <input className={field} type="number" min={1} value={dur} onChange={(e) => setDur(Math.max(1, +e.target.value || 1))} aria-label="Minutes each" />
        <span>min, I've watched</span>
        <input className={field} type="number" min={0} value={k} onChange={num(setK)} aria-label="Lectures watched" />
        <button className="btn-primary ml-3" onClick={apply} disabled={n === 0 && have === 0}>
          Apply
        </button>
      </div>
      <p className="text-xs text-ink-3 mt-2 num">
        {have > 0
          ? `${have} lectures already here. New ones are numbered ${have + 1}+. "Watched" counts from lecture 1 across all ${have + n}.`
          : 'Lectures are created numbered 1 to N. The first K are marked done.'}
      </p>
    </section>
  );
}
