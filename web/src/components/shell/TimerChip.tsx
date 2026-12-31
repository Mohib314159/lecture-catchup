import { Pause, Square } from 'lucide-react';
import { useAppState } from '../../state/store';
import { lapTimer, useLapTimer } from '../../state/questions';
import { timer, useTimer } from '../../state/timer';
import { formatClock } from '../../lib/format';
import { navigate, useRoute, useRouteParam } from '../../router';
import { hue } from '../ui';

/**
 * The one running timer, in the header: a sheet's question lap, else the focus timer. Hidden on the
 * workspace of the sheet being timed (the lap clock is already the centre of that screen).
 */
export function TimerChip() {
  const t = useTimer();
  const lap = useLapTimer().running;
  const modules = useAppState((s) => s.modules);
  const lapSheet = useAppState((s) => (lap ? s.sheets.find((x) => x.id === lap.sheetId) : undefined));
  const route = useRoute();
  const param = useRouteParam();

  if (lap && lapSheet) {
    if (route === 'sheet' && param === lap.sheetId) return null;
    const q = lapSheet.questions?.find((x) => x.id === lap.questionId);
    const banked = q ? Math.max(0, (q.activeSec || 0) - (q.laps ?? []).reduce((a, l) => a + l.sec, 0)) : 0;
    const mod = modules.find((m) => m.id === lapSheet.moduleId);
    return (
      <Chip
        color={mod?.color}
        clock={formatClock(banked + lap.segSec)}
        label={`${lapSheet.title}${q ? ` · ${q.label}` : ''}`}
        onOpen={() => navigate('sheet', lapSheet.id)}
        action={
          <button type="button" onClick={() => lapTimer.pause(lapSheet.id, 'user')} className={ACTION} aria-label="Pause question timer" title="Pause">
            <Pause size={12} strokeWidth={2.25} />
          </button>
        }
      />
    );
  }

  if (!t.running || !t.task) return null;
  const mod = modules.find((m) => m.id === t.task!.moduleId);
  return (
    <Chip
      color={mod?.color}
      clock={formatClock(t.elapsedSec)}
      label={`${mod ? `${mod.name} · ` : ''}${t.task.title}`}
      action={
        <button type="button" onClick={() => timer.stop()} className={ACTION} aria-label="Stop timer and log time" title="Stop and log time">
          <Square size={12} strokeWidth={2} fill="currentColor" />
        </button>
      }
    />
  );
}

const ACTION =
  'ml-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink';

function Chip({ color, clock, label, action, onOpen }: { color?: string; clock: string; label: string; action: React.ReactNode; onOpen?: () => void }) {
  const c = hue(color ?? 'rgb(var(--c-accent))');
  const body = (
    <>
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-40" style={{ backgroundColor: c }} />
        <span className="relative inline-flex h-2 w-2 rounded-full" style={{ backgroundColor: c }} />
      </span>
      <span className="num font-medium text-ink">{clock}</span>
      <span className="lc-timer-name hidden min-w-0 truncate text-ink-3 lg:inline">· {label}</span>
    </>
  );
  return (
    <div className="lc-timer-chip flex h-9 min-w-0 items-center gap-2 rounded-md border border-line bg-surface pl-2.5 pr-1 text-sm">
      {onOpen ? (
        <button type="button" onClick={onOpen} className="flex min-w-0 items-center gap-2" title="Back to this sheet">
          {body}
        </button>
      ) : (
        body
      )}
      {action}
    </div>
  );
}
