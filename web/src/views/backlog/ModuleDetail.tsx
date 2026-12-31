import { useState } from 'react';
import { Archive, ChevronRight, Minus, Plus, Trash2 } from 'lucide-react';
import { MODULE_COLORS, type Module } from '@core';
import { actions, useAppState, useModuleLeft } from '../../state/store';
import { useViewState } from '../../state/viewState';
import { formatHours } from '../../lib/format';
import { toast } from '../../lib/toast';
import { navigate } from '../../router';
import { ModuleDot, Segmented, hue } from '../../components/ui';
import { Confirm, Disclosure, InlineText, Swatches, lectureMin, sheetMin } from './shared';
import { ThroughModal } from './ThroughModal';
import LecturesTable from './LecturesTable';
import EchoHistoryLine from './EchoHistoryLine';
import ModuleTranscripts from '../transcript/ModuleTranscripts';
import SheetsTable from './SheetsTable';
import ModuleLinks from './ImportPanel';
import ManualTools from './ManualTools';

export default function ModuleDetail({ module: m, onDeleted }: { module: Module; onDeleted: () => void }) {
  const [confirmDel, setConfirmDel] = useState(false);
  const [settingsOpen, setSettingsOpen] = useViewState(`backlog.settings:${m.id}`, false);
  const [through, setThrough] = useState<number | null>(null);
  const lectures = useAppState((s) => s.lectures);
  const sheets = useAppState((s) => s.sheets);
  const planned = useModuleLeft().get(m.id);
  const leftMin = planned ??
    lectures.filter((l) => l.moduleId === m.id).reduce((a, l) => a + lectureMin(l, m), 0) +
    sheets.filter((x) => x.moduleId === m.id).reduce((a, x) => a + sheetMin(x), 0);
  const hasLectures = lectures.some((l) => l.moduleId === m.id);
  const empty = !hasLectures && !sheets.some((x) => x.moduleId === m.id);
  const up = (patch: Partial<Module>) => actions.updateModule(m.id, patch);
  const linked = m.moodleCourseId !== undefined || !!m.echoSectionId;
  const archive = () => {
    up({ archived: true });
    toast(`${m.name} is archived and out of your plan. It is at the bottom of Modules.`, { label: 'Undo', run: () => up({ archived: false }) }, 8000);
  };
  const step = (d: number) => up({ playbackSpeed: Math.min(3, Math.max(1, Math.round((m.playbackSpeed + d) * 4) / 4)) });
  const ohPct = Math.round(m.overhead * 100);
  const example = Math.round((60 / m.playbackSpeed) * (1 + m.overhead));

  return (
    <>
      <section className="card">
        <div className="flex items-center gap-3 px-4 py-3.5">
          <ModuleDot color={m.color} size={12} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-medium text-ink !font-sans">{m.name}</h2>
            <p className="num mt-0.5 truncate text-xs text-ink-3">
              {m.code ? `${m.code} · ` : ''}
              {empty ? 'Nothing added yet' : leftMin > 0 ? `${formatHours(leftMin)} left${hasLectures ? ` at ${m.playbackSpeed}×` : ''}` : 'All done'}
            </p>
          </div>
          <button type="button" onClick={() => navigate('exam', m.id)} className="btn-ghost shrink-0">
            Exam priorities
          </button>
          <button
            type="button"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded px-2 text-sm text-ink-2 transition-colors duration-150 hover:bg-raised/60 hover:text-ink"
          >
            Module settings
            <ChevronRight size={14} strokeWidth={1.75} className={`transition-transform duration-150 ${settingsOpen ? 'rotate-90' : ''}`} />
          </button>
        </div>

        {settingsOpen && (
        <div className="space-y-5 border-t border-line/70 px-4 py-4">
        <div className="grid gap-3 [grid-template-columns:minmax(0,1fr)_120px]">
          <label className="block">
            <span className="label">Name</span>
            <InlineText value={m.name} onCommit={(v) => up({ name: v })} className="mt-1 !border-line" />
          </label>
          <label className="block">
            <span className="label">Code</span>
            <InlineText value={m.code ?? ''} placeholder="Code" onCommit={(v) => up({ code: v })} className="mt-1 !border-line font-mono !text-xs text-ink-2" />
          </label>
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
                style={{ accentColor: hue(m.color) }}
                aria-label="Notes and pausing, percent"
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
        <ModuleLinks module={m} />
        <p className="text-xs text-ink-3 num">
          Changing speed, priority or note time keeps everything you have ticked and all measured watch time.
        </p>
        <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
          <button className="btn-ghost" onClick={archive}>
            <Archive size={14} strokeWidth={1.75} /> Archive module
          </button>
          <button className="btn-ghost hover:!text-bad" onClick={() => setConfirmDel(true)}>
            <Trash2 size={14} strokeWidth={1.75} /> Delete module
          </button>
        </div>
        <Disclosure label="Manual tools" hint="add lectures and sheets yourself">
          <ManualTools moduleId={m.id} />
        </Disclosure>
        </div>
        )}
      </section>

      <EchoHistoryLine module={m} />
      <ModuleTranscripts module={m} />
      <LecturesTable module={m} onThrough={setThrough} />
      <SheetsTable module={m} />

      <ThroughModal moduleId={m.id} n={through} onClose={() => setThrough(null)} />
      <Confirm
        open={confirmDel}
        title={`Delete ${m.name}?`}
        body={
          linked
            ? 'It goes out of your plan and is not filled in from your uni any more. What you have done is kept, and you can bring it back from Archived at the bottom of Modules.'
            : "This also deletes everything in it: lectures, sheets and what you have ticked. It can't be undone. Archive it instead to keep them."
        }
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

