/** The top of the panel beside the sheet: which question, how long on it, what to do with it. The full-size bar's twin, so the same colours. */
import type { CSSProperties, ReactNode } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Module, ProblemSheet, SheetQuestion } from '@core';
import type { LapOutcome } from '@core/questions';
import { lapTimer, type SheetRun } from '../../state/questions';
import { clock } from './labels';

/** The three presses that end a lap, with their keys. */
export const PRESSES: { outcome: LapOutcome; label: string; key: string }[] = [
  { outcome: 'solved', label: 'Solved', key: 'S' },
  { outcome: 'attempted', label: 'Attempted', key: 'A' },
  { outcome: 'skipped', label: 'Skip', key: 'K' },
];

const PAUSE_TEXT: Partial<Record<NonNullable<SheetRun['paused']>, string>> = {
  user: 'Paused',
  break: 'Paused for your break',
  sleep: 'Paused',
  closed: 'Paused while the page was closed',
  left: 'Paused',
};

/** "Question 4(a)"; a name of the student's own stands alone. */
export const questionName = (label: string) => (/^\d/.test(label) ? `Question ${label}` : label);

/** The coloured block: whose sheet it is, one large line, whatever goes under it, and how far along the sheet is. */
export function PanelTop({ sheet, module, title, children, ...rest }: { sheet: ProblemSheet; module?: Module; title: string; children?: ReactNode; 'data-lapcard'?: boolean; 'aria-label'?: string }) {
  const own = title === sheet.title;
  return (
    <section className="sp-now" {...rest}>
      <h2 className="sp-where">{own ? (module?.name ?? 'Module') : `${module?.name ?? 'Module'}, ${sheet.title}`}</h2>
      <div className="sp-q" data-own={own || undefined} style={{ '--n': title.length } as CSSProperties} title={title}>
        {title}
      </div>
      {children}
      <div className="sp-done" role="progressbar" aria-label={`${sheet.title} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(sheet.progress * 100)}>
        <i style={{ width: `${sheet.progress * 100}%` }} />
      </div>
    </section>
  );
}

/** The small line: what there is to say, and taking the last press back. */
export function Quiet({ sheetId, run, children }: { sheetId: string; run?: SheetRun; children: ReactNode }) {
  return (
    <div className="sp-quiet">
      <span>{children}</span>
      {run?.undo && (
        <button type="button" onClick={() => lapTimer.undo(sheetId)} title="Undo the last press (U)">
          Undo <span className="sp-key">U</span>
        </button>
      )}
    </div>
  );
}

interface Props {
  sheet: ProblemSheet;
  module?: Module;
  run?: SheetRun;
  question: SheetQuestion;
  running: boolean;
  /** Live seconds of the open lap. */
  lapSec: number;
  onPause: () => void;
  onResume: () => void;
}

/**
 * The current question, its lap clock and the three lap buttons. Everything keeps its place when the timer stops:
 * only the weight moves, from the three presses to Resume.
 */
export function LapCard({ sheet, module, run, question, running, lapSec, onPause, onResume }: Props) {
  const pausedText = !running ? (run?.paused === 'switched' ? `Paused: timing ${run.switchedTo ?? 'something else'}` : PAUSE_TEXT[run?.paused ?? 'user']) : null;
  const page = question.page ? `page ${question.page}` : '';
  // A longer reason has the line to itself.
  const quiet = !pausedText ? page.replace('p', 'P') : page && pausedText === 'Paused' ? `Paused, ${page}` : pausedText;

  return (
    <PanelTop data-lapcard aria-label="Question timer" sheet={sheet} module={module} title={questionName(question.label)}>
      <div className="sp-main" data-paused={!running || undefined}>
        <div className="sp-time" data-long={lapSec >= 3600 || undefined} style={{ '--n': clock(lapSec).length } as CSSProperties} aria-live="off" aria-label={`Time on this question ${clock(lapSec)}`}>
          {clock(lapSec)}
        </div>
        <button type="button" className="sp-go" onClick={running ? onPause : onResume} title={`${running ? 'Pause' : 'Resume'} (Space)`}>
          {running ? <Pause size={18} strokeWidth={2.5} aria-hidden /> : <Play size={18} fill="currentColor" aria-hidden />}
          <span className="sp-word">{running ? 'Pause' : 'Resume'}</span>
          <span className="sp-key">Space</span>
        </button>
        <Quiet sheetId={sheet.id} run={run}>
          {quiet}
        </Quiet>
        <div className="sp-presses">
          {PRESSES.map(({ outcome, label, key }) => (
            <button key={outcome} type="button" data-press={outcome} onClick={() => lapTimer.press(sheet.id, outcome)} title={`${label} (${key})`}>
              {label}
              <span className="sp-key">{key}</span>
            </button>
          ))}
        </div>
      </div>
    </PanelTop>
  );
}
