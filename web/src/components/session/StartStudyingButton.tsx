import { Play } from 'lucide-react';
import { formatMin } from '../../lib/format';
import { session, useSession } from '../../state/session';
import { ModuleDot, hue } from '../ui';
import { clock, kindLabel, useModuleInfo, useTodayQueue } from './shared';

/**
 * Primary call to action on Today. Shows what will open first and how long it should take.
 * While a session is running it becomes "Back to your session".
 */
export function StartStudyingButton({ className = '' }: { className?: string }) {
  const snap = useSession();
  const { queue } = useTodayQueue();
  const mod = useModuleInfo();

  if (snap.active && snap.phase !== 'finished') {
    const c = snap.current;
    const label = snap.phase === 'break' ? 'On a break' : snap.phase === 'paused' ? 'Paused' : snap.phase === 'transition' ? 'Choose what is next' : 'Studying now';
    return (
      <button
        type="button"
        className={`group flex w-full items-center gap-3 rounded-md border border-accent/50 bg-accent/10 px-4 py-3 text-left transition-colors hover:bg-accent/15 ${className}`}
        onClick={() => (snap.phase === 'paused' || snap.phase === 'break' ? session.resume() : session.reopenCurrent())}
      >
        <span className="tile-icon" style={{ ['--tint' as string]: c ? hue(mod(c.moduleId).color) : 'rgb(var(--c-accent))' }}>
          <Play size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="label block">{label}</span>
          <span className="block truncate text-base font-medium text-ink">{c?.title ?? 'Session'}</span>
        </span>
        {snap.phase === 'running' && <span className="num text-sm text-ink-2">{clock(snap.elapsedSec)}</span>}
        <span className="text-sm font-medium text-accent">{snap.phase === 'paused' || snap.phase === 'break' ? 'Resume' : 'Open'}</span>
      </button>
    );
  }

  const first = queue.items[0];
  if (!first) {
    return (
      <div className={`flex w-full items-center gap-3 rounded-md border border-line px-4 py-3 text-ink-3 ${className}`}>
        <span className="tile-icon" style={{ ['--tint' as string]: 'rgb(var(--c-ink-3))' }}>
          <Play size={16} />
        </span>
        <span className="text-sm">Nothing left in today's queue.</span>
      </div>
    );
  }
  const m = mod(first.moduleId);
  return (
    <button
      type="button"
      className={`group flex w-full items-center gap-4 rounded-md bg-accent px-4 py-3 text-left text-accent-ink shadow-card transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${className}`}
      onClick={() => session.start()}
    >
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-ink/15">
        <Play size={18} fill="currentColor" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-display text-lg font-bold leading-tight">Start studying</span>
        <span className="mt-0.5 flex items-center gap-1.5 truncate text-sm opacity-80">
          <ModuleDot color={m.color} size={7} className="ring-1 ring-current" />
          <span className="truncate">
            {kindLabel(first)} · {first.title}
          </span>
        </span>
      </span>
      <span className="text-right">
        <span className="num block text-lg font-semibold leading-tight">{formatMin(first.minutes)}</span>
        <span className="block text-xs opacity-70">{queue.items.length > 1 ? `then ${queue.items.length - 1} more` : 'only item'}</span>
      </span>
    </button>
  );
}
