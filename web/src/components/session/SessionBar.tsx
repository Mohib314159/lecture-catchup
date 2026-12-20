import { Coffee, Pause, Play, SkipForward, Square, EyeOff, ExternalLink } from 'lucide-react';
import { formatMin } from '../../lib/format';
import { session, useSession } from '../../state/session';
import { ModuleDot, hue } from '../ui';
import { clock, kindLabel, useModuleInfo } from './shared';

/** Compact bar shown while a session is active. Mounted by SessionHost. */
export function SessionBar({ className = '' }: { className?: string }) {
  const snap = useSession();
  const mod = useModuleInfo();
  if (!snap.active) return null;
  const cfg = snap.config;
  const c = snap.current;
  const color = c ? mod(c.moduleId).color : 'rgb(var(--c-accent))';

  const shell = (children: React.ReactNode, tint = color) => (
    <div
      role="region"
      aria-label="Study session"
      className={`card pointer-events-auto relative flex min-h-[52px] w-full max-w-[860px] items-center gap-3 overflow-hidden px-3 py-2 ${className}`}
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ backgroundColor: hue(tint) }} />
      {children}
    </div>
  );

  if (snap.phase === 'break') {
    return shell(
      <>
        <Coffee size={16} className="ml-1 shrink-0 text-ink-2" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-ink">{snap.breakOver ? 'Break is over' : 'On a break'}</div>
          <div className="num text-xs text-ink-3">{snap.breakOver ? 'Ready when you are.' : `${clock(snap.breakRemainingSec)} left`}</div>
        </div>
        <button type="button" className="btn-primary" onClick={() => session.endBreak()}>
          <Play size={14} /> Back to work
        </button>
        <button type="button" className="btn-ghost" onClick={() => session.stop()}>
          <Square size={14} /> End session
        </button>
      </>,
      'rgb(var(--c-ink-3))',
    );
  }

  if (snap.phase === 'finished') {
    return shell(
      <>
        <div className="ml-1 min-w-0 flex-1">
          <div className="text-sm font-medium text-ink">Queue finished</div>
          <div className="num text-xs text-ink-3">
            {snap.completedCount} completed · {formatMin(Math.round(snap.totalSec / 60))} studied
          </div>
        </div>
        <button type="button" className="btn" onClick={() => session.stop()}>
          Close
        </button>
      </>,
      'rgb(var(--c-good))',
    );
  }

  if (snap.phase === 'transition') {
    const t = snap.transition;
    return shell(
      <>
        <div className="ml-1 min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-ink">Finished: {t?.title}</div>
          <div className="truncate text-xs text-ink-3">{snap.next ? `Next: ${snap.next.title}` : 'Nothing else queued'}</div>
        </div>
        {t?.autoAt !== undefined && (
          <button type="button" className="btn-ghost" onClick={() => session.cancelAutoAdvance()}>
            Cancel ({snap.countdownSec}s)
          </button>
        )}
        <button type="button" className="btn-primary" onClick={() => session.advance()}>
          <SkipForward size={14} /> Continue
        </button>
        <button type="button" className="btn-ghost" onClick={() => session.stop()} aria-label="Stop session">
          <Square size={14} />
        </button>
      </>,
    );
  }

  const paused = snap.phase === 'paused';
  const over = snap.estMin > 0 && snap.elapsedSec > snap.estMin * 60;
  const frac = snap.estMin > 0 ? Math.min(1, snap.elapsedSec / (snap.estMin * 60)) : 0;

  return shell(
    <>
      <span className="ml-1 flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-2">
          <ModuleDot color={color} size={8} />
          <span className="truncate text-sm font-medium text-ink">{c?.title}</span>
          <span className="shrink-0 text-xs text-ink-3">{c ? kindLabel(c) : ''}</span>
          {paused && <span className="pill shrink-0" style={{ ['--tint' as string]: 'rgb(var(--c-warn))' }}>Paused</span>}
        </span>
        {snap.breakSuggested ? (
          <span className="flex items-center gap-2 text-xs text-ink-2">
            You have worked about {formatMin(Math.round(snap.config.breakEveryMin))}. A {cfg.breakMin} min break helps.
            <button type="button" className="font-semibold text-accent hover:underline" onClick={() => session.startBreak()}>
              Take it
            </button>
            <button type="button" className="text-ink-3 hover:text-ink" onClick={() => session.snoozeBreak()}>
              Not now
            </button>
          </span>
        ) : (
          <span className="flex items-center gap-2 text-xs text-ink-3">
            <span className="num">
              <span className={over ? 'text-warn' : 'text-ink-2'}>{clock(snap.elapsedSec)}</span>
              {snap.estMin > 0 && <> / {formatMin(snap.estMin)}</>}
            </span>
            {snap.estMin > 0 && (
              <span className="h-1 w-24 overflow-hidden rounded-full bg-raised" aria-hidden>
                <span className="block h-full rounded-full" style={{ width: `${frac * 100}%`, backgroundColor: over ? 'rgb(var(--c-warn))' : hue(color) }} />
              </span>
            )}
            <span className="truncate">{snap.next ? `Next: ${snap.next.title}` : 'Last item'}</span>
          </span>
        )}
      </span>
      <button type="button" className="btn-ghost" onClick={() => session.reopenCurrent()} title="Reopen this task's window">
        <ExternalLink size={14} />
      </button>
      {paused ? (
        <button type="button" className="btn-primary" onClick={() => session.resume()}>
          <Play size={14} /> Resume
        </button>
      ) : (
        <button type="button" className="btn" onClick={() => session.pause()}>
          <Pause size={14} /> Pause
        </button>
      )}
      <button type="button" className="btn" onClick={() => session.next()} title="Move on without finishing this one">
        <SkipForward size={14} /> Next
      </button>
      <button type="button" className="btn-ghost hidden lg:inline-flex" onClick={() => session.skip()} title="Hide this for today; it rolls into tomorrow's plan">
        <EyeOff size={14} /> Skip today
      </button>
      <button type="button" className="btn-ghost" onClick={() => session.startBreak()} title="Take a break now">
        <Coffee size={14} /> Break
      </button>
      <button type="button" className="btn-ghost" onClick={() => session.stop()} title="End the session (time is saved)">
        <Square size={14} /> Stop
      </button>
    </>,
  );
}
