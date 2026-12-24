import { useEffect, useState } from 'react';
import { ArrowRight, Coffee, LayoutDashboard } from 'lucide-react';
import { formatMin } from '../../lib/format';
import { navigate, useRoute } from '../../router';
import { session, useSession } from '../../state/session';
import { ModuleDot } from '../ui';
import { kindLabel, useModuleInfo } from './shared';

/** Shown when a task is finished: actual vs estimated, minutes ahead or behind, and what to do next. */
export function TransitionCard({ className = '' }: { className?: string }) {
  const snap = useSession();
  const mod = useModuleInfo();
  const route = useRoute();
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const t = snap.transition;
  const visible = (snap.phase === 'transition' || snap.phase === 'finished') && !!t && hiddenFor !== t.key;

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'Escape') {
        session.cancelAutoAdvance();
        setHiddenFor(t!.key);
      } else if (e.key === 'Enter' && !(el && el.tagName === 'BUTTON')) {
        e.preventDefault();
        primary();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, t?.key, t?.breakDue, snap.phase]);

  if (!visible || !t) return null;
  const next = snap.next;
  const finished = snap.phase === 'finished';
  const m = mod(t.moduleId);
  const ahead = t.aheadMin;
  const verdict = Math.abs(ahead) < 2 ? { text: 'On estimate', color: 'rgb(var(--c-ink-2))' } : ahead > 0 ? { text: `${formatMin(ahead)} ahead`, color: 'rgb(var(--c-good))' } : { text: `${formatMin(-ahead)} behind`, color: 'rgb(var(--c-warn))' };

  function primary() {
    if (!t) return;
    if (finished) session.stop();
    else if (t.breakDue) session.startBreak();
    else session.advance();
  }

  return (
    <div
      role="dialog"
      aria-label="Task finished"
      className={`lc-done card pointer-events-auto w-[392px] max-w-full p-4 shadow-pop ${className}`}
      style={{ animation: 'lc-pop 160ms cubic-bezier(0.2, 0.8, 0.2, 1)' }}
    >
      <style>{`@keyframes lc-pop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}`}</style>
      <div className="lc-done-top">
        <div className="label">{finished ? 'Queue finished' : t.reason === 'done' ? 'Finished' : 'Moved on'}</div>
        <div className="mt-1 flex items-center gap-2">
          <ModuleDot color={m.color} size={8} />
          <div className="truncate font-display text-lg font-bold text-ink">{t.title}</div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          <div className="tile px-2.5 py-2">
            <div className="label">Actual</div>
            <div className="num text-lg font-semibold text-ink">{formatMin(t.actualMin)}</div>
          </div>
          <div className="tile px-2.5 py-2">
            <div className="label">Estimate</div>
            <div className="num text-lg font-semibold text-ink-2">{t.estMin > 0 ? formatMin(t.estMin) : '-'}</div>
          </div>
          <div className="tile px-2.5 py-2">
            <div className="label">Pace</div>
            <div className="text-sm font-semibold leading-[28px]" style={{ color: t.estMin > 0 ? verdict.color : 'rgb(var(--c-ink-3))' }}>
              {t.estMin > 0 ? verdict.text : 'No estimate'}
            </div>
          </div>
        </div>
      </div>

      {finished ? (
        <p className="mt-3 text-sm text-ink-2">
          That was the last item for today. {snap.completedCount} completed, {formatMin(Math.round(snap.totalSec / 60))} studied.
        </p>
      ) : (
        next && (
          <div className="lc-done-next mt-3 flex items-center gap-2 rounded-md border border-line px-3 py-2">
            <ModuleDot color={mod(next.moduleId).color} size={8} />
            <div className="min-w-0 flex-1">
              <div className="label">Up next</div>
              <div className="truncate text-sm text-ink">
                {kindLabel(next)} · {next.title}
              </div>
            </div>
            <span className="num shrink-0 text-sm text-ink-2">{formatMin(next.minutes)}</span>
          </div>
        )
      )}

      {t.breakDue && !finished && (
        <p className="mt-2 text-xs text-ink-3">You have done about {formatMin(snap.config.breakEveryMin)} of focused work. A short break first is a good idea.</p>
      )}

      {t.autoAt !== undefined && snap.countdownSec !== undefined && (
        <div className="mt-3 flex items-center gap-2 text-xs text-ink-3">
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-raised" aria-hidden>
            <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (1 - snap.countdownSec / Math.max(1, snap.config.autoAdvanceSec)) * 100)}%`, transition: 'width 1s linear' }} />
          </span>
          <span className="num">{t.breakDue ? 'Break' : 'Next'} in {snap.countdownSec}s</span>
          <button type="button" className="font-semibold text-ink hover:underline" onClick={() => session.cancelAutoAdvance()}>
            Cancel
          </button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary h-9" onClick={primary} autoFocus>
          {finished ? (
            'Done for now'
          ) : t.breakDue ? (
            <>
              <Coffee size={14} /> Take {snap.config.breakMin} min break
            </>
          ) : (
            <>
              Start next <ArrowRight size={14} />
            </>
          )}
          <span className="kbd ml-1 border-accent-ink/25 bg-accent-ink/10 text-accent-ink/80">Enter</span>
        </button>
        {!finished && (
          <button type="button" className="btn h-9" onClick={() => (t.breakDue ? session.advance() : session.startBreak())}>
            {t.breakDue ? 'Skip break' : <><Coffee size={14} /> Break</>}
          </button>
        )}
        {route !== 'today' && (
          <button type="button" className="btn-ghost h-9" onClick={() => navigate('today')}>
            <LayoutDashboard size={14} /> Dashboard
          </button>
        )}
        {!finished && (
          <button
            type="button"
            className="btn-ghost h-9"
            onClick={() => {
              session.cancelAutoAdvance();
              setHiddenFor(t.key);
            }}
          >
            Stay here <span className="kbd">Esc</span>
          </button>
        )}
        {!finished && (
          <button type="button" className="btn-ghost ml-auto h-9 text-ink-3" onClick={() => session.stop()}>
            End session
          </button>
        )}
      </div>
    </div>
  );
}
