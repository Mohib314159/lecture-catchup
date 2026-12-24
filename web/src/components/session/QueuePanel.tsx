import { useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { ArrowLeftRight, ChevronDown, EyeOff, FileText, GripVertical, Play, RotateCcw, Undo2, Video } from 'lucide-react';
import { moveInQueue, nudgeInQueue, resetQueue, skipForToday, substitute, substituteCandidates, unskip, type QueueItem } from '@core/queue';
import { formatMin } from '../../lib/format';
import { session, useSession } from '../../state/session';
import { getState, mutate } from '../../state/store';
import { ModuleDot } from '../ui';
import { useModuleInfo, useTodayQueue } from './shared';

/**
 * Today's queue: reorder (drag, or Alt+Up / Alt+Down on a focused row), skip for today, swap in another task,
 * or do something else right now. Nothing here changes the plan or the target.
 */
export function QueuePanel({ className = '' }: { className?: string }) {
  const { queue, date } = useTodayQueue();
  const snap = useSession();
  const mod = useModuleInfo();
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);
  const rows = useRef(new Map<string, HTMLLIElement>());
  const adjusted = !!getState().queue && getState().queue!.date === date && (getState().queue!.skipped.length > 0 || getState().queue!.order.length > 0);

  const current = snap.phase === 'running' || snap.phase === 'paused' ? snap.current?.key : undefined;
  const fits = queue.spareMin >= 0;
  const frac = queue.availableMin > 0 ? Math.min(1, queue.totalMin / queue.availableMin) : queue.totalMin > 0 ? 1 : 0;

  const focusRow = (key: string) => requestAnimationFrame(() => rows.current.get(key)?.focus());

  function onKey(e: KeyboardEvent<HTMLLIElement>, item: QueueItem) {
    if (e.target !== e.currentTarget) return;
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      mutate((s) => nudgeInQueue(s, date, item.key, e.key === 'ArrowUp' ? -1 : 1));
      focusRow(item.key);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const i = queue.items.findIndex((x) => x.key === item.key) + (e.key === 'ArrowUp' ? -1 : 1);
      const k = queue.items[i]?.key;
      if (k) rows.current.get(k)?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      session.switchTo(item.key);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      mutate((s) => skipForToday(s, date, item.key));
    }
  }

  function onDrop(e: DragEvent, index: number) {
    e.preventDefault();
    if (dragKey) mutate((s) => moveInQueue(s, date, dragKey, index));
    setDragKey(null);
    setOverIndex(null);
  }

  return (
    <section className={`lc-queue card p-4 ${className}`} aria-label="Today's queue">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="heading">Today's queue</h3>
          <p className="num mt-0.5 text-xs text-ink-3">
            {queue.items.length} {queue.items.length === 1 ? 'task' : 'tasks'} · {formatMin(queue.totalMin)} of {formatMin(queue.availableMin)} available
          </p>
        </div>
        {adjusted && (
          <button type="button" className="btn-ghost h-7" onClick={() => mutate(resetQueue)} title="Go back to the plan's own order">
            <RotateCcw size={13} /> Reset
          </button>
        )}
      </header>

      <div className="lc-queue-track mt-3 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${frac * 100}%`, backgroundColor: fits ? 'rgb(var(--c-accent))' : 'rgb(var(--c-warn))' }} />
      </div>
      <p className="mt-1.5 text-xs" style={{ color: fits ? 'rgb(var(--c-ink-3))' : 'rgb(var(--c-warn))' }}>
        {queue.availableMin === 0 && queue.totalMin === 0
          ? 'Nothing planned.'
          : fits
            ? `${formatMin(queue.spareMin)} to spare today`
            : `${formatMin(-queue.spareMin)} more than today's time. Skip or swap something, or it rolls over.`}
      </p>

      {queue.items.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-line px-3 py-6 text-center text-sm text-ink-3">Today's queue is empty.</p>
      ) : (
        <ol className="mt-3 space-y-1.5" onDragLeave={(e) => e.currentTarget === e.target && setOverIndex(null)}>
          {queue.items.map((item, i) => {
            const m = mod(item.moduleId);
            const isCurrent = current === item.key;
            const Icon = item.kind === 'lecture' ? Video : FileText;
            return (
              <li
                key={item.key}
                ref={(el) => {
                  if (el) rows.current.set(item.key, el);
                  else rows.current.delete(item.key);
                }}
                tabIndex={0}
                draggable
                aria-label={`${i + 1}. ${item.title}, ${formatMin(item.minutes)}. Alt and arrow keys reorder.`}
                onKeyDown={(e) => onKey(e, item)}
                onDragStart={(e) => {
                  setDragKey(item.key);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', item.key);
                }}
                onDragEnd={() => {
                  setDragKey(null);
                  setOverIndex(null);
                }}
                onDragOver={(e) => {
                  if (!dragKey) return;
                  e.preventDefault();
                  setOverIndex(i);
                }}
                onDrop={(e) => onDrop(e, i)}
                className={`group relative rounded-md border outline-none transition-colors focus-visible:border-accent ${
                  isCurrent ? 'border-accent/60 bg-accent/10' : 'border-line bg-raised/40 hover:bg-raised/70'
                } ${dragKey === item.key ? 'opacity-40' : ''} ${overIndex === i && dragKey && dragKey !== item.key ? 'border-accent' : ''}`}
              >
                <div className="flex items-center gap-2 px-2 py-2">
                  <GripVertical size={14} className="shrink-0 cursor-grab text-ink-4 group-hover:text-ink-3" aria-hidden />
                  <span className="num w-4 shrink-0 text-center text-xs text-ink-3">{i + 1}</span>
                  <ModuleDot color={m.color} size={8} />
                  <Icon size={14} className="shrink-0 text-ink-3" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-ink" title={item.title}>{item.title}</div>
                    <div className="truncate text-xs text-ink-3">
                      {m.name}
                      {item.isPartial ? ` · part, ${Math.round(item.fraction * 100)}%` : ''}
                      {!item.planned ? ' · swapped in' : ''}
                    </div>
                  </div>
                  {/* Minutes and actions share one slot, so hidden actions never take width from the title. */}
                  <div className="relative flex h-7 min-w-[3.25rem] shrink-0 items-center justify-end">
                    <span
                      className={`num pr-1 text-sm text-ink-2 transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 [@media(hover:none)]:opacity-100 ${
                        picking === item.key ? 'opacity-0' : ''
                      }`}
                    >
                      {formatMin(item.minutes)}
                    </span>
                    <div
                      className={`absolute right-0 top-0 flex h-7 items-center rounded-md bg-overlay opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:bg-transparent [@media(hover:none)]:opacity-100 [@media(hover:none)]:shadow-none ${
                        picking === item.key ? 'opacity-100' : ''
                      }`}
                    >
                    <button type="button" className="btn-ghost h-7 px-1.5" title={isCurrent ? 'Doing this now' : 'Do this now'} aria-label="Do this now" onClick={() => session.switchTo(item.key)}>
                      <Play size={13} />
                    </button>
                    <button type="button" className="btn-ghost h-7 px-1.5" title="Swap for another task" aria-label="Swap for another task" aria-expanded={picking === item.key} onClick={() => setPicking(picking === item.key ? null : item.key)}>
                      <ArrowLeftRight size={13} />
                    </button>
                    <button type="button" className="btn-ghost h-7 px-1.5" title="Skip for today" aria-label="Skip for today" onClick={() => mutate((s) => skipForToday(s, date, item.key))}>
                      <EyeOff size={13} />
                    </button>
                    </div>
                  </div>
                </div>
                {picking === item.key && <SubstitutePicker date={date} from={item} onDone={() => setPicking(null)} />}
              </li>
            );
          })}
        </ol>
      )}

      {queue.skipped.length > 0 && (
        <div className="mt-3 border-t border-line pt-2">
          <button type="button" className="flex w-full items-center gap-1.5 text-xs font-semibold text-ink-3 hover:text-ink" onClick={() => setShowSkipped((v) => !v)} aria-expanded={showSkipped}>
            <ChevronDown size={13} className={showSkipped ? '' : '-rotate-90'} />
            Skipped for today ({queue.skipped.length})
          </button>
          {showSkipped && (
            <ul className="mt-1.5 space-y-1">
              {queue.skipped.map((item) => (
                <li key={item.key} className="flex items-center gap-2 px-1 text-sm text-ink-3">
                  <ModuleDot color={mod(item.moduleId).color} size={7} />
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  <span className="num text-xs">{formatMin(item.minutes)}</span>
                  <button type="button" className="btn-ghost h-6 px-1.5 text-xs" onClick={() => mutate((s) => unskip(s, date, item.key))}>
                    <Undo2 size={12} /> Restore
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1.5 text-xs text-ink-4">Skipped items come back in tomorrow's plan.</p>
        </div>
      )}
      <p className="mt-3 hidden text-xs text-ink-4 md:block">
        <span className="kbd">Alt</span> <span className="kbd">↑</span> <span className="kbd">↓</span> reorder · <span className="kbd">Enter</span> do now · <span className="kbd">Del</span> skip
      </p>
    </section>
  );
}

function SubstitutePicker({ date, from, onDone }: { date: string; from: QueueItem; onDone: () => void }) {
  const { queue } = useTodayQueue();
  const mod = useModuleInfo();
  void queue; // re-render when the queue changes
  const options = substituteCandidates(getState(), date);
  return (
    <div className="border-t border-line px-2 py-2">
      <div className="label mb-1 px-1">Do this instead</div>
      {options.length === 0 ? (
        <p className="px-1 py-1 text-xs text-ink-3">Nothing else is left to swap in.</p>
      ) : (
        <ul className="max-h-48 space-y-0.5 overflow-auto">
          {options.map((o) => (
            <li key={o.key}>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1.5 text-left text-sm text-ink-2 hover:bg-overlay hover:text-ink"
                onClick={() => {
                  mutate((s) => substitute(s, date, from.key, o.key));
                  onDone();
                }}
              >
                <ModuleDot color={mod(o.moduleId).color} size={7} />
                <span className="min-w-0 flex-1 truncate">{o.title}</span>
                <span className="num text-xs text-ink-3">{formatMin(o.minutes)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
