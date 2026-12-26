import { useEffect, useMemo, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { useAppState, useModuleLeft, actions } from '../../state/store';
import { withBackup } from '../../state/backup';
import { useViewState } from '../../state/viewState';
import { ModuleDot, ProgressBar } from '../../components/ui';
import { formatHours } from '../../lib/format';
import { Confirm, lectureMin, sheetMin } from './shared';
import AddModuleModal from './AddModuleModal';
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
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', off);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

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
        <FindingModules />
      ) : (
        <>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-ink">Modules</h2>
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            className="btn-ghost"
            aria-label="More options"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((v) => !v)}
          >
            <MoreHorizontal size={16} strokeWidth={1.75} />
          </button>
          {menu && (
            <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-52 rounded-lg border border-line-strong bg-overlay p-1 shadow-lg">
              <button
                role="menuitem"
                className="flex h-8 w-full items-center rounded px-2.5 text-left text-sm text-ink-2 hover:bg-raised hover:text-ink"
                onClick={() => {
                  setMenu(false);
                  setAdding(true);
                }}
              >
                Add module manually
              </button>
              {isSample && (
                <button
                  role="menuitem"
                  className="flex h-8 w-full items-center rounded px-2.5 text-left text-sm text-ink-2 hover:bg-raised hover:text-ink"
                  onClick={() => {
                    setMenu(false);
                    setClearing(true);
                  }}
                >
                  Clear sample data
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {!isSample && <EchoHistorySummary modules={modules} onOpen={(id) => setSel(id)} />}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-5">
        <aside className="lg:w-[208px] 2xl:w-[248px] shrink-0">
          <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0 lg:sticky lg:top-[72px]">
            {stats.map(({ m, lecDone, lecTotal, shDone, shTotal, min, frac }) => {
              const active = selected?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSel(m.id)}
                  className={`text-left rounded-lg border p-3 min-w-[230px] lg:min-w-0 transition-colors duration-150 ${
                    active ? 'bg-raised border-line-strong' : 'bg-transparent border-transparent hover:bg-raised/50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <ModuleDot color={m.color} />
                    <span className="truncate text-sm font-medium text-ink">{m.name}</span>
                    
                  </div>
                  <div className="num mt-2 text-2xl font-semibold leading-none text-ink">
                    {formatHours(left.get(m.id) ?? min)} <span className="text-xs font-normal text-ink-3">left</span>
                  </div>
                  <div className="mt-1.5 text-xs text-ink-3 num">
                    {lecDone}/{lecTotal} lectures · {shDone}/{shTotal} sheets
                  </div>
                  <ProgressBar value={frac} color={m.color} height={3} className="mt-2" />
                </button>
              );
            })}
          </div>
        </aside>

        <main className="flex-1 min-w-0 space-y-4">
          {selected && <ModuleDetail key={selected.id} module={selected} onDeleted={() => setSel(null)} />}
        </main>
      </div>
        </>
      )}

      <AddModuleModal open={adding} onClose={() => setAdding(false)} onAdded={(id) => setSel(id)} />
      <Confirm
        open={clearing}
        title="Clear sample data?"
        body="This removes all modules, lectures, sheets and logged sessions. Availability and plan settings stay."
        confirmLabel="Clear"
        onConfirm={() => withBackup('before-clear', () => actions.clearAll())}
        onClose={() => setClearing(false)}
      />
    </div>
  );
}
