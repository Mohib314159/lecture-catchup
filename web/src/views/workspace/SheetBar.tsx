/** The one bar over a sheet at full size: which question, how long on it, what to do with it. Everything else is under ⋯. */
import { useEffect, useRef, type RefObject } from 'react';
import { ArrowLeft, MoreHorizontal, Pause, Play } from 'lucide-react';
import type { ProblemSheet, SheetQuestion } from '@core';
import { isFresh } from '@core/questions';
import { useRelevantNotes } from '../../components/notes/RelevantNotes';
import { Menu, type MenuItem } from '../../components/ui/Menu';
import { openAssistant } from '../../state/assistant';
import { lapTimer, type SheetRun } from '../../state/questions';
import { HelpChips } from './HelpChips';
import { PRESSES } from './LapCard';
import type { PaneHandle } from './PdfPane';
import { useRating } from './hooks';
import { STATUS_SHORT, clock } from './labels';
import './sheetbar.css';

interface Props {
  sheet: ProblemSheet;
  run?: SheetRun;
  current?: SheetQuestion;
  running: boolean;
  lapSec: number;
  pane: RefObject<PaneHandle>;
  /** "Back to Today" and going there. */
  back: { label: string; go: () => void };
  onPause: () => void;
  onResume: () => void;
  onPick: (questionId: string) => void;
  /** Showing the solutions, once there are some to show. */
  solutions?: { label: string; title?: string; go: () => void };
  /** Back to the sheet with its question list beside it. */
  onExit: () => void;
}

export function SheetBar({ sheet, run, current, running, lapSec, pane, back, onPause, onResume, onPick, solutions, onExit }: Props) {
  const qs = sheet.questions ?? [];
  const pressed = qs.filter((q) => !isFresh(q.status)).length;
  const own = current?.notesLink?.resourceId;
  const notes = useRelevantNotes({ kind: 'sheet', id: sheet.id, ...(own ? { questionId: current.id } : {}) }, sheet.moduleId, own ?? sheet.notesLink?.resourceId);
  const here = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    here.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [current?.id]);

  // Asked when the menu opens: there is no PDF to search or zoom until it has loaded.
  const tools = (): MenuItem[] => {
    const viewer = pane.current?.viewer;
    return [
      { label: 'Show the question list', hint: 'Esc', onSelect: onExit },
      ...(viewer
        ? [
            { label: 'Search in the sheet', hint: 'Ctrl F', onSelect: () => viewer.find() },
            { label: 'Zoom in', hint: 'Ctrl +', onSelect: () => viewer.zoomIn() },
            { label: 'Zoom out', hint: 'Ctrl -', onSelect: () => viewer.zoomOut() },
            { label: 'Fit to the window', onSelect: () => viewer.fit() },
          ]
        : []),
      ...(notes.available ? [{ label: own ? `Open the notes for ${current.label}` : 'Open relevant notes', onSelect: () => void notes.open() }] : []),
      ...(current ? [{ label: `Hint for ${current.label}`, onSelect: () => openAssistant({ action: 'hint', questionId: current.id }) }] : []),
      ...(solutions ? [{ label: solutions.label, title: solutions.title, onSelect: solutions.go }] : []),
      ...(pane.current?.files ?? []).map(({ icon: _, ...f }) => f),
    ];
  };

  return (
    <header className="sb">
      <div className="sb-row">
        <button type="button" className="sb-icon" onClick={back.go} aria-label={back.label} title={`${back.label} (Alt+Left)`}>
          <ArrowLeft size={20} strokeWidth={2.25} />
        </button>
        <nav className="sb-qs" aria-label="Questions">
          {qs.map((q) => (
            <button
              key={q.id}
              ref={q.id === current?.id ? here : undefined}
              type="button"
              aria-current={q.id === current?.id ? 'step' : undefined}
              data-status={q.status}
              onClick={() => onPick(q.id)}
              title={q.id === current?.id ? 'You are on this one' : `${STATUS_SHORT[q.status]}. Go to ${q.label}`}
            >
              {q.label}
            </button>
          ))}
        </nav>
        <Said sheet={sheet} run={run} solutions={solutions} />
        {current ? (
          <div className="sb-now">
            <button type="button" className="sb-icon" onClick={running ? onPause : onResume} aria-label={running ? 'Pause' : 'Resume'} title={`${running ? 'Pause' : 'Resume'} (Space)`}>
              {running ? <Pause size={18} strokeWidth={3} /> : <Play size={18} fill="currentColor" />}
            </button>
            <span className="sb-time" data-paused={!running || undefined} aria-label={`Time on question ${current.label} ${clock(lapSec)}`}>
              {clock(lapSec)}
            </span>
            {PRESSES.map((p) => (
              <button key={p.outcome} type="button" className="sb-press" data-press={p.outcome} onClick={() => lapTimer.press(sheet.id, p.outcome)} title={`${p.label} (${p.key})`}>
                {p.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="sb-now">
            <span className="sb-word">{qs.length ? 'All done' : 'No questions yet'}</span>
            <button type="button" className="sb-press" data-press="solved" onClick={onExit}>
              {qs.length ? 'See how it went' : 'Add questions'}
            </button>
          </div>
        )}
        <Menu label="Tools" triggerClassName="sb-icon" trigger={<MoreHorizontal size={22} strokeWidth={2.5} />} items={tools} />
      </div>
      <div className="sb-done" role="progressbar" aria-label="Questions done" aria-valuemin={0} aria-valuemax={qs.length} aria-valuenow={pressed}>
        <i style={{ width: `${qs.length ? (pressed / qs.length) * 100 : 0}%` }} />
      </div>
      {notes.modal}
    </header>
  );
}

/** What just happened, for a few seconds: undo it, or say how hard it was. In the bar when it fits, else along the bottom. */
function Said({ sheet, run, solutions }: Pick<Props, 'sheet' | 'run' | 'solutions'>) {
  const { open, last, question } = useRating(sheet, run);
  const slept = run?.slept;
  if (!slept && !(open && last && question)) return null;
  return (
    <div className="sb-said" role="status">
      {slept && (
        <p>
          Paused while your computer was asleep. {Math.round(slept.sec / 60)} min not counted.
          <button type="button" onClick={() => lapTimer.countSleep(sheet.id)}>
            Count it
          </button>
          <button type="button" onClick={() => lapTimer.dismissNote(sheet.id)}>
            OK
          </button>
        </p>
      )}
      {open && last && question && (
        <>
          <p>
            <span className="sb-what">
              {question.label} {last.outcome} in {clock(last.sec)}.
            </span>
            <button type="button" onClick={() => lapTimer.undo(sheet.id)} title="Undo (U)">
              Undo
            </button>
          </p>
          {last.outcome !== 'skipped' && (
            <div role="radiogroup" aria-label={`How hard was ${question.label}?`}>
              <span>How hard?</span>
              {([1, 2, 3, 4, 5] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={question.difficulty === n}
                  title={`${n} of 5${n === 1 ? ' (easy)' : n === 5 ? ' (very hard)' : ''}`}
                  onClick={() => lapTimer.rate(sheet.id, question.id, question.difficulty === n ? undefined : n)}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          {/* Along the bottom at every width: the bar has no room for three more. */}
          {last.outcome === 'solved' && (
            <p className="sb-help">
              <HelpChips sheetId={sheet.id} question={question} pressed={last.outcome} className="sb-chip" />
            </p>
          )}
          {last.outcome === 'attempted' && solutions && (
            <p>
              <button type="button" title={solutions.title} onClick={solutions.go}>
                {solutions.label}
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
