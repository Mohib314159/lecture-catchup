import { useMemo } from 'react';
import { CheckCheck } from 'lucide-react';
import { Modal } from '../../components/ui';
import { useAppState } from '../../state/store';
import { completeThrough } from '../../state/completion';
import { toast } from '../../lib/toast';

/**
 * "Completed through lecture N": says exactly which lectures change before anything happens,
 * then offers Undo. Only completion flags move; measured watch data is never touched.
 */
export function ThroughModal({ moduleId, n, onClose }: { moduleId: string; n: number | null; onClose: () => void }) {
  const lectures = useAppState((s) => s.lectures);
  const moduleName = useAppState((s) => s.modules.find((m) => m.id === moduleId)?.name ?? 'this module');

  const info = useMemo(() => {
    if (n == null) return null;
    const mine = lectures.filter((l) => l.moduleId === moduleId).sort((a, b) => a.index - b.index);
    const through = mine.filter((l) => l.index <= n);
    const change = through.filter((l) => !l.done);
    return {
      total: mine.length,
      change,
      already: through.length - change.length,
      later: mine.filter((l) => l.index > n),
      laterDone: mine.filter((l) => l.index > n && l.done).length,
      measured: change.filter((l) => l.watchedFraction > 0).length,
      unmeasured: change.filter((l) => l.watchedFraction <= 0).length,
    };
  }, [lectures, moduleId, n]);

  const range = (ls: { index: number }[]) => {
    if (ls.length === 0) return '';
    return ls.length === 1 ? `lecture ${ls[0].index}` : `lectures ${ls[0].index} to ${ls[ls.length - 1].index}`;
  };

  const apply = () => {
    if (n == null || !info) return;
    const count = info.change.length;
    const undo = completeThrough(moduleId, n);
    toast(`Marked ${count} ${count === 1 ? 'lecture' : 'lectures'} done in ${moduleName}`, { label: 'Undo', run: undo }, 12000);
    onClose();
  };

  return (
    <Modal open={n != null && !!info} onClose={onClose} title={n != null ? `Completed through lecture ${n}` : ''} width={460}>
      {info && n != null && (
        <>
          {info.change.length === 0 ? (
            <p className="text-sm text-ink-2">Nothing to change: every lecture up to {n} in {moduleName} is already done.</p>
          ) : (
            <ul className="space-y-2 text-sm text-ink-2">
              <li>
                <span className="font-medium text-ink">{info.change.length} {info.change.length === 1 ? 'lecture' : 'lectures'} will be marked done</span> in {moduleName}
                {' '}({range(info.change)}).
              </li>
              {info.already > 0 && <li>{info.already} up to lecture {n} {info.already === 1 ? 'is' : 'are'} already done and stay as they are.</li>}
              {info.later.length > 0 && (
                <li>
                  Lectures after {n} ({info.later.length}) are not touched
                  {info.laterDone > 0 ? `, including ${info.laterDone} you already ticked` : ''}.
                </li>
              )}
              <li className="text-ink-3">
                Measured watch data is not changed.
                {info.measured > 0 && ` ${info.measured} of these ${info.measured === 1 ? 'has' : 'have'} recorded watching; it stays.`}
                {info.unmeasured > 0 && ` ${info.unmeasured} ${info.unmeasured === 1 ? 'has' : 'have'} none and will show as done without watch time.`}
              </li>
            </ul>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            {info.change.length > 0 && (
              <button className="btn-primary" onClick={apply} autoFocus>
                <CheckCheck size={14} strokeWidth={1.75} /> Mark {info.change.length} done
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
