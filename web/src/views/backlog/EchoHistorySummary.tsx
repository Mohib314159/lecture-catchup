import { useMemo } from 'react';
import { pendingHistory, type Module } from '@core';
import { useAppState } from '../../state/store';
import { confirmEchoHistoryAll } from '../../state/completion';
import { toast } from '../../lib/toast';

/**
 * One quiet line above the modules when Echo360 shows earlier lectures as viewed in any of them, so
 * the suggestions can be accepted in one go instead of module by module. Uncertain ones (viewed after
 * a gap) are left for each module's Review.
 */
export default function EchoHistorySummary({ modules, onOpen }: { modules: Module[]; onOpen: (id: string) => void }) {
  const lectures = useAppState((s) => s.lectures);
  const rows = useMemo(
    () => modules.map((m) => ({ m, p: pendingHistory(lectures, m.id) })).filter((x) => x.p.likelyDone.length + x.p.uncertain.length > 0),
    [modules, lectures],
  );
  if (!rows.length) return null;
  const likely = rows.reduce((n, x) => n + x.p.likelyDone.length, 0);
  const unsure = rows.reduce((n, x) => n + x.p.uncertain.length, 0);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  const markAll = () => {
    const { count, undo } = confirmEchoHistoryAll(rows.map((x) => x.m.id));
    if (count > 0) toast(`Marked ${plural(count, 'lecture')} as watched`, { label: 'Undo', run: undo }, 12000);
  };

  return (
    <div className="card mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
      <span className="min-w-0 flex-1 text-ink-2">
        Echo360 shows {plural(likely + unsure, 'earlier lecture')} as viewed in {plural(rows.length, 'module')}
      </span>
      {rows.length > 1 && (
        <span className="flex flex-wrap gap-x-3 text-ink-3">
          {rows.map(({ m }) => (
            <button key={m.id} type="button" className="underline-offset-2 hover:text-ink hover:underline" onClick={() => onOpen(m.id)}>
              {m.code ?? m.name}
            </button>
          ))}
        </span>
      )}
      {likely > 0 && (
        <button type="button" className="btn-primary" onClick={markAll}>
          Mark {plural(likely, 'lecture')} as watched
        </button>
      )}
    </div>
  );
}
