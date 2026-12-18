import type { AppState, Plan } from '@core';
import { formatDate, formatHours, formatMin, pct } from '../../lib/format';
import { EmptyState, ModuleDot, ProgressBar } from '../../components/ui';
import { CardHeader } from './chart';

export function ModuleTable({ state, plan }: { state: AppState; plan: Plan }) {
  const forecast = new Map(plan.modules.map((f) => [f.moduleId, f]));
  const studied = new Map<string, number>();
  for (const s of state.sessions) studied.set(s.moduleId, (studied.get(s.moduleId) ?? 0) + s.minutes);

  const rows = state.modules
    .filter((m) => !m.archived)
    .map((m) => {
      const lec = state.lectures.filter((l) => l.moduleId === m.id);
      const sh = state.sheets.filter((s) => s.moduleId === m.id);
      const f = forecast.get(m.id);
      return {
        m,
        lDone: lec.filter((l) => l.done).length,
        lTotal: lec.length,
        sDone: sh.filter((s) => s.done).length,
        sTotal: sh.length,
        studied: studied.get(m.id) ?? 0,
        left: f ? f.remainingLectureMin + f.remainingSheetMin : null,
        finish: f?.finishDate ?? null,
        onTrack: f?.onTrack ?? true,
        complete: lec.length + sh.length > 0 && lec.every((l) => l.done) && sh.every((s) => s.done),
      };
    });

  if (!rows.length) {
    return (
      <div className="card p-5">
        <CardHeader title="Modules" />
        <EmptyState title="No modules yet" body="Add a module in Settings to track progress here." />
      </div>
    );
  }

  const finishCell = (r: (typeof rows)[number]) =>
    r.complete ? (
      <span className="text-ink-3">Complete</span>
    ) : r.finish ? (
      <span className={r.onTrack ? 'text-ink' : 'text-warn'}>
        {formatDate(r.finish, 'short')}
        {!r.onTrack && <span className="ml-1.5 text-xs">late</span>}
      </span>
    ) : (
      <span className="text-ink-4">—</span>
    );

  return (
    <div className="card">
      <div className="px-5 pt-5">
        <CardHeader title="Modules" sub="Progress and forecast finish per module" />
      </div>

      {/* wide */}
      <table className="mt-3 hidden w-full text-sm md:table">
        <thead>
          <tr className="border-b border-line text-left">
            <th className="label py-2 pl-5 font-medium">Module</th>
            <th className="label w-[34%] py-2 font-medium">Lectures</th>
            <th className="label py-2 text-right font-medium">Sheets</th>
            <th className="label py-2 text-right font-medium">Studied</th>
            <th className="label py-2 text-right font-medium">Left</th>
            <th className="label py-2 pr-5 text-right font-medium">Finish</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.m.id} className="border-b border-line last:border-0 hover:bg-raised/50">
              <td className="py-3 pl-5">
                <div className="flex items-center gap-2.5">
                  <ModuleDot color={r.m.color} />
                  <span className="truncate text-ink">{r.m.name}</span>
                </div>
              </td>
              <td className="py-3 pr-8">
                <div className="flex items-center gap-3">
                  <ProgressBar value={r.lTotal ? r.lDone / r.lTotal : 0} color={r.m.color} height={4} label={`${r.m.name} lectures`} />
                  <span className="num w-[52px] shrink-0 text-right text-ink-2">
                    {r.lDone}
                    <span className="text-ink-4">/{r.lTotal}</span>
                  </span>
                </div>
              </td>
              <td className="num py-3 text-right text-ink-2">
                {r.sDone}
                <span className="text-ink-4">/{r.sTotal}</span>
              </td>
              <td className="num py-3 text-right text-ink-2">{formatMin(r.studied)}</td>
              <td className="num py-3 text-right text-ink-2">{r.left == null ? <span className="text-ink-4">—</span> : formatHours(r.left)}</td>
              <td className="num py-3 pr-5 text-right">{finishCell(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* narrow */}
      <ul className="mt-3 divide-y divide-line border-t border-line md:hidden">
        {rows.map((r) => (
          <li key={r.m.id} className="px-5 py-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <ModuleDot color={r.m.color} />
                <span className="truncate text-sm text-ink">{r.m.name}</span>
              </div>
              <span className="num shrink-0 text-sm">{finishCell(r)}</span>
            </div>
            <ProgressBar
              className="mt-2.5"
              value={r.lTotal ? r.lDone / r.lTotal : 0}
              color={r.m.color}
              height={4}
              label={`${r.m.name} lectures`}
            />
            <div className="num mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3">
              <span>
                Lectures <span className="text-ink-2">{r.lDone}/{r.lTotal}</span> · {pct(r.lTotal ? r.lDone / r.lTotal : 0)}
              </span>
              <span>
                Sheets <span className="text-ink-2">{r.sDone}/{r.sTotal}</span>
              </span>
              <span>
                Studied <span className="text-ink-2">{formatMin(r.studied)}</span>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
