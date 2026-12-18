import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useAppState, actions } from '../../state/store';
import { ModuleDot, ProgressBar } from '../../components/ui';
import { formatHours } from '../../lib/format';
import { Confirm, lectureMin, sheetMin } from './shared';
import AddModuleModal from './AddModuleModal';
import ModuleDetail from './ModuleDetail';
import ImportPanel from './ImportPanel';

export default function BacklogView() {
  const modules = useAppState((s) => s.modules).filter((m) => !m.archived);
  const lectures = useAppState((s) => s.lectures);
  const sheets = useAppState((s) => s.sheets);
  const isSample = useAppState((s) => !!s.isSample);
  const [sel, setSel] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const selected = modules.find((m) => m.id === sel) ?? modules[0];

  const stats = useMemo(
    () =>
      modules.map((m) => {
        const ls = lectures.filter((l) => l.moduleId === m.id);
        const ss = sheets.filter((x) => x.moduleId === m.id);
        const min = ls.reduce((a, l) => a + lectureMin(l, m), 0) + ss.reduce((a, x) => a + sheetMin(x), 0);
        const totalMin =
          ls.reduce((a, l) => a + (l.durationMin / m.playbackSpeed) * (1 + m.overhead), 0) +
          ss.reduce((a, x) => a + x.estMin, 0);
        return {
          m,
          lecDone: ls.filter((l) => l.done).length,
          lecTotal: ls.length,
          shDone: ss.filter((x) => x.done).length,
          shTotal: ss.length,
          min,
          frac: totalMin > 0 ? 1 - min / totalMin : 0,
        };
      }),
    [modules, lectures, sheets],
  );

  return (
    <div className="px-4 py-5 md:px-8 md:py-6 max-w-[1280px] mx-auto">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-xl text-ink">Backlog</h1>
        <button className="btn-primary" onClick={() => setAdding(true)}>
          <Plus size={14} strokeWidth={1.75} /> Add module
        </button>
      </div>

      {isSample && !dismissed && (
        <div className="card px-4 py-3 mb-4 flex flex-wrap items-center gap-3">
          <p className="text-sm text-ink-2 mr-auto">This is sample data. Start fresh?</p>
          <button className="btn" onClick={() => setClearing(true)}>
            Clear everything
          </button>
          <button className="btn-ghost" onClick={() => setDismissed(true)}>
            Keep editing
          </button>
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-4 lg:gap-6">
        <aside className="lg:w-72 shrink-0">
          <div className="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
            {stats.map(({ m, lecDone, lecTotal, shDone, shTotal, min, frac }) => {
              const active = selected?.id === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => setSel(m.id)}
                  className={`text-left rounded-lg border p-3 min-w-[230px] lg:min-w-0 transition-colors duration-150 ${
                    active ? 'bg-overlay border-line-strong' : 'bg-surface border-line hover:bg-raised'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <ModuleDot color={m.color} />
                    <span className="text-sm text-ink truncate">{m.name}</span>
                    <span className="ml-auto text-xs text-ink-3 num shrink-0">{formatHours(min)} left</span>
                  </div>
                  <div className="mt-1 text-xs text-ink-3 num">
                    {lecDone}/{lecTotal} lectures · {shDone}/{shTotal} sheets
                  </div>
                  <ProgressBar value={frac} color={m.color} height={3} className="mt-2" />
                </button>
              );
            })}
          </div>
        </aside>

        <main className="flex-1 min-w-0 space-y-6">
          {selected ? (
            <ModuleDetail key={selected.id} module={selected} onDeleted={() => setSel(null)} />
          ) : (
            <div className="card p-8 text-center">
              <p className="text-sm text-ink">No modules yet</p>
              <p className="text-sm text-ink-3 mt-1">Add one, then enter how many lectures you have and how many you've watched.</p>
              <button className="btn-primary mt-4" onClick={() => setAdding(true)}>
                <Plus size={14} strokeWidth={1.75} /> Add module
              </button>
            </div>
          )}
          <ImportPanel />
        </main>
      </div>

      <AddModuleModal open={adding} onClose={() => setAdding(false)} onAdded={(id) => setSel(id)} />
      <Confirm
        open={clearing}
        title="Clear everything?"
        body="This removes all modules, lectures, sheets and logged sessions. Availability and plan settings stay."
        confirmLabel="Clear everything"
        onConfirm={() => actions.clearAll()}
        onClose={() => setClearing(false)}
      />
    </div>
  );
}
