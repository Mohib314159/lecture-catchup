import { useEffect, useMemo, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { STORE_EDITION } from '@core';
import { useAppState, useModuleLeft, actions } from '../../state/store';
import { withBackup } from '../../state/backup';
import { replaceHash, useViewState } from '../../state/viewState';
import { useRouteParam } from '../../router';
import { Menu } from '../../components/ui/Menu';
import { ModuleDot, ProgressBar } from '../../components/ui';
import { formatHours } from '../../lib/format';
import { Confirm, lectureMin, sheetMin } from './shared';
import AddModuleModal from './AddModuleModal';
import { byHand } from './AddWork';
import Archived from './Archived';
import ModuleDetail from './ModuleDetail';
import { FindingModules } from '../../components/status/FindingModules';
import EchoHistorySummary from './EchoHistorySummary';

export default function BacklogView() {
  const modules = useAppState((s) => s.modules).filter((m) => !m.archived);
  const lectures = useAppState((s) => s.lectures);
  const sheets = useAppState((s) => s.sheets);
  const isSample = useAppState((s) => !!s.isSample);
  const [sel, setSel] = useViewState<string | null>('backlog.module', null);
  const [adding, setAdding] = useState(false);
  const [clearing, setClearing] = useState(false);
  // The sidebar's modules open here as #/backlog/<module>; once shown, the address goes back to plain #/backlog.
  const asked = useRouteParam();
  useEffect(() => {
    if (!asked) return;
    if (modules.some((m) => m.id === asked)) setSel(asked);
    replaceHash('#/backlog');
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = modules.find((m) => m.id === sel) ?? modules[0];

  const left = useModuleLeft();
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
    <div className="mx-auto w-full max-w-[1280px] px-4 py-5 md:px-8 md:py-6">
      {modules.length === 0 ? (
        <>
          <FindingModules />
          <div className="mt-8">
            <Archived onBack={setSel} />
          </div>
        </>
      ) : (
        <>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="heading">{modules.length === 1 ? '1 module' : `${modules.length} modules`}</h2>
        <div className="flex items-center gap-2">
        {/* With nothing found by itself, the way to add one is in plain sight. */}
        {STORE_EDITION && (
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            Add a module
          </button>
        )}
        <Menu
          label="More options"
          trigger={<MoreHorizontal size={16} strokeWidth={1.75} />}
          triggerClassName="btn-ghost"
          items={[
            { label: 'Add module manually', onSelect: () => setAdding(true) },
            ...(isSample ? [{ label: 'Clear sample data', onSelect: () => setClearing(true) }] : []),
          ]}
        />
        </div>
      </div>

      {!isSample && <EchoHistorySummary modules={modules} onOpen={(id) => setSel(id)} />}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-5">
        <aside className="lg:w-[208px] 2xl:w-[248px] shrink-0">
          <div className="flex gap-2 overflow-x-auto pb-1 lg:sticky lg:top-[72px] lg:max-h-[calc(100vh-88px)] lg:-m-1 lg:flex-col lg:gap-0.5 lg:overflow-y-auto lg:p-1">
            {stats.map(({ m, lecDone, lecTotal, shDone, shTotal, min: work, frac }) => {
              // What the plan has left for it, so it says what Today and Insights say.
              const min = left.get(m.id) ?? work;
              const active = selected?.id === m.id;
              const empty = lecTotal + shTotal === 0;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={active}
                  title={min > 0 ? `${m.name}: ${formatHours(min)} left` : m.name}
                  onClick={() => setSel(m.id)}
                  className={`text-left shrink-0 rounded-lg border px-3 py-1.5 min-w-[230px] lg:min-w-0 transition-colors duration-150 ${
                    active ? 'bg-raised border-line-strong' : 'bg-transparent border-transparent hover:bg-raised/50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <ModuleDot color={m.color} />
                    <span className="min-w-0 truncate text-sm font-medium text-ink">{m.name}</span>
                  </div>
                  <div className="num mt-0.5 text-base font-semibold leading-5 text-ink">
                    {empty ? <span className="text-xs font-normal text-ink-3">Nothing added yet</span> : min > 0 ? formatHours(min) : 'Done'} {min > 0 && <span className="text-xs font-normal text-ink-3">left</span>}
                  </div>
                  {!empty && (
                    <>
                      <div className="num text-xs leading-4 text-ink-3">
                        {[lecTotal > 0 && `${lecDone}/${lecTotal} lectures`, shTotal > 0 && `${shDone}/${shTotal} ${byHand(m) && m.moodleCourseId === undefined ? 'other' : 'sheets'}`].filter(Boolean).join(' · ')}
                      </div>
                      <ProgressBar value={frac} color={m.color} height={3} className="mt-1.5" />
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        <main className="flex-1 min-w-0 space-y-4">
          {selected && <ModuleDetail key={selected.id} module={selected} onDeleted={() => setSel(null)} />}
          <Archived onBack={setSel} />
        </main>
      </div>
        </>
      )}

      <AddModuleModal open={adding} onClose={() => setAdding(false)} onAdded={(id) => setSel(id)} />
      <Confirm
        open={clearing}
        title="Clear sample data?"
        body="This removes the made-up modules and everything logged on them. A backup is kept first."
        confirmLabel="Clear"
        onConfirm={() => withBackup('before-clear', () => actions.clearAll())}
        onClose={() => setClearing(false)}
      />
    </div>
  );
}
