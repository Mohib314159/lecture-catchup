import { Square } from 'lucide-react';
import { useAppState } from '../../state/store';
import { timer, useTimer } from '../../state/timer';
import { formatClock } from '../../lib/format';

export function TimerChip() {
  const t = useTimer();
  const modules = useAppState((s) => s.modules);
  if (!t.running || !t.task) return null;
  const mod = modules.find((m) => m.id === t.task!.moduleId);
  return (
    <div className="flex h-8 min-w-0 items-center gap-2 rounded border border-line bg-surface pl-2.5 pr-1 text-sm">
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-40" style={{ backgroundColor: mod?.color ?? '#8B9CF7' }} />
        <span className="relative inline-flex h-2 w-2 rounded-full" style={{ backgroundColor: mod?.color ?? '#8B9CF7' }} />
      </span>
      <span className="num font-medium text-ink">{formatClock(t.elapsedSec)}</span>
      <span className="hidden min-w-0 truncate text-ink-3 lg:inline">
        · {mod ? `${mod.name} · ` : ''}
        {t.task.title}
      </span>
      <button
        type="button"
        onClick={() => timer.stop()}
        className="ml-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink"
        aria-label="Stop timer and log time"
        title="Stop and log time"
      >
        <Square size={12} strokeWidth={2} fill="currentColor" />
      </button>
    </div>
  );
}
