import { useMemo } from 'react';
import { useViewState } from '../../state/viewState';
import { historyRowLabel, pendingHistory, historyLine, type Module } from '@core';
import { Modal } from '../../components/ui';
import { useAppState } from '../../state/store';
import { confirmEchoHistory, dismissEchoHistory } from '../../state/completion';
import { toast } from '../../lib/toast';
import { cleanLectureTitle } from './present';

/**
 * One quiet line when Echo360's Viewed markers suggest lectures were already watched.
 * It is a suggestion only: nothing counts as done (or changes the plan) until "Mark as watched".
 */
export default function EchoHistoryLine({ module: m }: { module: Module }) {
  const lectures = useAppState((s) => s.lectures);
  const [open, setOpen] = useViewState(`backlog.echo:${m.id}`, false);
  const line = useMemo(() => historyLine(lectures, m.id), [lectures, m.id]);
  const pending = useMemo(() => pendingHistory(lectures, m.id), [lectures, m.id]);
  const all = [...pending.likelyDone, ...pending.uncertain];

  const markAll = () => {
    const { count, undo } = confirmEchoHistory(m.id);
    if (count > 0) toast(`Marked ${count} ${count === 1 ? 'lecture' : 'lectures'} as watched in ${m.name}`, { label: 'Undo', run: undo }, 12000);
  };
  const one = (id: string, watched: boolean) => {
    const { count, undo } = watched ? confirmEchoHistory(m.id, [id]) : dismissEchoHistory(m.id, [id]);
    if (count > 0) toast(watched ? 'Marked as watched' : 'Marked as not watched', { label: 'Undo', run: undo }, 8000);
  };

  if (!line && !open) return null;
  return (
    <>
      {line && (
        <p className="card flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm text-ink-3">
          <span className="min-w-0 flex-1">{line}</span>
          {pending.likelyDone.length > 0 && (
            <button type="button" className="text-ink-2 underline-offset-2 hover:text-ink hover:underline" onClick={markAll}>
              Mark as watched
            </button>
          )}
          <button type="button" className="text-ink-2 underline-offset-2 hover:text-ink hover:underline" onClick={() => setOpen(true)}>
            Review
          </button>
        </p>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Viewed on Echo360" width={480}>
        <p className="mb-3 text-xs text-ink-3">
          Echo360 only shows whether you opened a lecture, not how much you watched. Nothing here counts as watch time.
        </p>
        {all.length === 0 ? (
          <p className="text-sm text-ink-2">Nothing left to review.</p>
        ) : (
          <ul className="divide-y divide-line/70">
            {all.map((l) => (
              <li key={l.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">
                    {l.index}. {cleanLectureTitle(l, m)}
                  </span>
                  <span className="block text-xs text-ink-3">{historyRowLabel(l)}</span>
                </div>
                <button className="btn" onClick={() => one(l.id, false)}>Not watched</button>
                <button className="btn-primary" onClick={() => one(l.id, true)}>Watched</button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex justify-end">
          <button className="btn" onClick={() => setOpen(false)}>Done</button>
        </div>
      </Modal>
    </>
  );
}
