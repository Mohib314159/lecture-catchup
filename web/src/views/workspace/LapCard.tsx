import { Pause, Play, Undo2, X } from 'lucide-react';
import type { ProblemSheet, SheetQuestion } from '@core';
import type { LapOutcome } from '@core/questions';
import { lapTimer, type SheetRun } from '../../state/questions';
import { HelpChips } from './HelpChips';
import { useRating } from './hooks';
import { clock } from './labels';

/** The three presses that end a lap, with their keys. */
export const PRESSES: { outcome: LapOutcome; label: string; key: string }[] = [
  { outcome: 'solved', label: 'Solved', key: 'S' },
  { outcome: 'attempted', label: 'Attempted', key: 'A' },
  { outcome: 'skipped', label: 'Skip', key: 'K' },
];

const PAST: Record<LapOutcome, string> = { solved: 'solved', attempted: 'attempted', skipped: 'skipped' };

interface Props {
  sheet: ProblemSheet;
  run?: SheetRun;
  question: SheetQuestion;
  running: boolean;
  /** Live seconds of the open lap. */
  lapSec: number;
  onPause: () => void;
  onResume: () => void;
  /** Shown after Attempted when solutions exist and are still hidden. */
  solutionsOffer?: React.ReactNode;
}

const PAUSE_TEXT: Partial<Record<NonNullable<SheetRun['paused']>, string>> = {
  user: 'Paused',
  break: 'Paused for your break',
  sleep: 'Paused',
  closed: 'Paused while the page was closed',
  left: 'Paused',
};

/** The current question, its lap clock and the three lap buttons. */
export function LapCard({ sheet, run, question, running, lapSec, onPause, onResume, solutionsOffer }: Props) {
  const { open: rateOpen, last, question: lastQ } = useRating(sheet, run);
  const pausedText = !running ? (run?.paused === 'switched' ? `Paused: timing ${run.switchedTo ?? 'something else'}` : PAUSE_TEXT[run?.paused ?? 'user']) : null;
  const slept = run?.slept;

  return (
    <section data-lapcard aria-label="Question timer" className="[container-type:inline-size]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2 text-sm text-ink-3">
            <span className="font-medium text-ink-2">Question</span>
            {question.page && <span>page {question.page}</span>}
            {pausedText && <span className="text-warn">· {pausedText}</span>}
          </div>
          <div className="mt-0.5 truncate font-display text-[28px] font-bold leading-tight text-ink" title={question.label}>
            {question.label}
          </div>
        </div>
        {running ? (
          <button type="button" className="btn h-10 shrink-0 px-3.5" onClick={onPause} title="Pause (Space)">
            <Pause size={16} strokeWidth={2} />
            Pause
            <span className="kbd ml-0.5 hidden sm:inline-flex">Space</span>
          </button>
        ) : (
          <button type="button" className="btn-primary h-10 shrink-0 px-4" onClick={onResume} title="Resume (Space)">
            <Play size={16} strokeWidth={2} fill="currentColor" />
            Resume
            <span className="kbd ml-0.5 hidden border-accent-ink/20 bg-transparent text-accent-ink/70 sm:inline-flex">Space</span>
          </button>
        )}
      </div>

      <div
        className={`num mt-2 font-display text-[72px] font-light leading-none tracking-tight transition-colors duration-300 ${running ? 'text-ink' : 'text-ink-3'}`}
        aria-live="off"
        aria-label={`Time on this question ${clock(lapSec)}`}
      >
        {clock(lapSec)}
      </div>

      <div className="mt-5 grid grid-cols-3 gap-2">
        {PRESSES.map(({ outcome, label, key }) => (
          <button
            key={outcome}
            type="button"
            onClick={() => lapTimer.press(sheet.id, outcome)}
            className={`flex h-14 min-w-0 items-center justify-center gap-2 rounded-md px-1 text-[16px] font-bold transition-[background-color,filter] duration-150 [@container(max-width:300px)]:text-[13px] ${
              outcome === 'solved' ? 'bg-accent text-accent-ink hover:brightness-110' : 'bg-raised text-ink hover:bg-overlay'
            }`}
            title={`${label} (${key})`}
          >
            <span className="max-w-full truncate">{label}</span>
            <span aria-hidden className="hidden text-sm font-medium opacity-60 [@container(min-width:420px)]:inline">
              {key}
            </span>
          </button>
        ))}
      </div>

      {(rateOpen || run?.undo) && (
        <div className="mt-4 flex min-h-[32px] flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-2">
          {rateOpen && lastQ && last && (
            <>
              <span>
                {lastQ.label} {PAST[last.outcome]} in <span className="num text-ink">{clock(last.sec)}</span>
              </span>
              <span className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={`How hard was ${lastQ.label}?`}>
                <span className="mr-1 text-ink-3">How hard?</span>
                {([1, 2, 3, 4, 5] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={lastQ.difficulty === n}
                    onClick={() => lapTimer.rate(sheet.id, lastQ.id, lastQ.difficulty === n ? undefined : n)}
                    className={`num h-9 w-9 rounded-md text-sm font-semibold transition-colors ${
                      lastQ.difficulty === n ? 'bg-accent text-accent-ink' : 'bg-canvas/50 text-ink-2 hover:bg-overlay hover:text-ink'
                    }`}
                    title={`${n} of 5${n === 1 ? ' (easy)' : n === 5 ? ' (very hard)' : ''}`}
                  >
                    {n}
                  </button>
                ))}
              </span>
            </>
          )}
          {run?.undo && (
            <button type="button" className="btn-ghost ml-auto h-9 px-2" onClick={() => lapTimer.undo(sheet.id)} title="Undo the last press (U)">
              <Undo2 size={15} strokeWidth={2} />
              Undo
              <span className="kbd h-5">U</span>
            </button>
          )}
        </div>
      )}

      {rateOpen && lastQ && last?.outcome === 'solved' && (
        <div className="mt-2 flex flex-wrap gap-1">
          <HelpChips
            sheetId={sheet.id}
            question={lastQ}
            pressed={last.outcome}
            className="h-9 rounded-md bg-canvas/50 px-3 text-sm text-ink-2 transition-colors hover:bg-overlay hover:text-ink aria-pressed:bg-accent aria-pressed:text-accent-ink"
          />
        </div>
      )}

      {last?.outcome === 'attempted' && solutionsOffer && <div className="mt-3">{solutionsOffer}</div>}

      {slept && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-warn/10 px-3 py-2 text-sm text-ink-2" role="status">
          <span className="min-w-0 flex-1">
            Paused while your computer was asleep. {Math.round(slept.sec / 60)} min were not counted.
          </span>
          <button type="button" className="btn-ghost h-9 px-2 text-sm" onClick={() => lapTimer.countSleep(sheet.id)}>
            I was working, count it
          </button>
          <button type="button" className="btn-ghost h-9 w-9 justify-center px-0" onClick={() => lapTimer.dismissNote(sheet.id)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}
    </section>
  );
}
