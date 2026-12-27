import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { MessageCircle, Plus } from 'lucide-react';
import type { ProblemSheet, SheetQuestion } from '@core';
import { STATUS_LABEL } from '@core/questions';
import { questionActions } from '../../state/questions';
import { openAssistant } from '../../state/assistant';
import { STATUS_TINT, shortTime, statusShort } from './labels';

interface Props {
  sheet: ProblemSheet;
  /** The question being timed (running or paused). */
  currentId?: string;
  running: boolean;
  /** Live total seconds for a question (includes the running segment). */
  liveSec: (q: SheetQuestion) => number;
  /** Click: bank the current lap and time this question instead. */
  onRevisit: (id: string) => void;
}

export function QuestionList({ sheet, currentId, running, liveSec, onRevisit }: Props) {
  const qs = sheet.questions ?? [];
  const [label, setLabel] = useState('');
  const curRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const before = useRef(currentId);

  // The timer sits above this list: following the current question must never push it off the screen.
  useEffect(() => {
    const was = before.current;
    before.current = currentId;
    const panel = listRef.current?.closest<HTMLElement>('[data-sheet-panel]');
    // Finishing the sheet (the summary) or starting on a question again (the timer): both are at the top.
    if (panel && !was !== !currentId) {
      panel.scrollTop = 0;
      return;
    }
    const card = panel?.querySelector('[data-lapcard]');
    if (card && card.getBoundingClientRect().bottom > panel!.getBoundingClientRect().top) return;
    curRef.current?.scrollIntoView({ block: 'nearest' });
  }, [currentId]);

  // Every row's words start in the same place, however long the longest number is.
  const longest = Math.max(3, ...qs.map((q) => q.label.length));

  return (
    <section ref={listRef} aria-label="Questions">
      <ul role="list" className="sp-list" style={{ '--n': longest } as CSSProperties}>
        {qs.map((q) => {
          const cur = q.id === currentId;
          const sec = liveSec(q);
          const laps = q.laps?.length ?? 0;
          return (
            <li key={q.id} className="sp-row" data-now={cur || undefined} data-todo={q.status === 'not-started' || undefined}>
              <button
                ref={cur ? curRef : undefined}
                type="button"
                className="sp-pick"
                aria-current={cur ? 'true' : undefined}
                onClick={() => onRevisit(q.id)}
                title={cur ? `Question ${q.label}: ${STATUS_LABEL[q.status]}` : `Work on ${q.label} now`}
              >
                <span className="sp-label">{q.label}</span>
                <span className="sp-was">
                  <span>
                    <i className={cur && running ? 'animate-pulse' : ''} style={{ backgroundColor: STATUS_TINT[q.status], opacity: q.status === 'not-started' ? 0.45 : undefined }} aria-hidden />
                    {cur && running && <span className="sr-only">timing, </span>}
                    {statusShort(q)}
                  </span>
                  {laps > 1 && <span className="sp-more">{laps} laps</span>}
                  {q.difficulty && (
                    <span className="sp-more" title={`Difficulty ${q.difficulty} of 5`}>
                      D{q.difficulty}
                    </span>
                  )}
                </span>
              </button>
              {/* Opens the assistant for this question only. Does not revisit, change status or touch the timer. */}
              <button
                type="button"
                className="sp-hint"
                aria-label={`Hint for question ${q.label}`}
                title="Hint: opens ChatGPT with this question's page ready"
                onClick={() => openAssistant({ action: 'hint', questionId: q.id, viaHint: true })}
              >
                <MessageCircle size={14} strokeWidth={1.75} aria-hidden />
                <span>Hint</span>
              </button>
              <span className="sp-took">{shortTime(sec)}</span>
            </li>
          );
        })}
      </ul>
      <form
        className="mt-1 flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          questionActions.addQuestion(sheet.id, label);
          setLabel('');
        }}
      >
        <input
          className="input h-10 min-w-0 flex-1 border-transparent bg-transparent px-0 text-sm hover:border-transparent focus:border-transparent"
          placeholder="Add a question"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-label="New question label"
        />
        {label.trim() && (
          <button type="submit" className="btn-ghost h-9" aria-label="Add question">
            <Plus size={16} strokeWidth={2} />
            Add
          </button>
        )}
      </form>
    </section>
  );
}

/** No questions yet: detection in progress, nothing found, or no PDF. Manual setup is always offered. */
export function QuestionSetup({ sheet, detecting, last, onDetect }: { sheet: ProblemSheet; detecting: boolean; last?: string; onDetect?: () => void }) {
  const [count, setCount] = useState(6);
  if (detecting) {
    return (
      <div role="status">
        <div className="text-[15px] font-medium text-ink">Reading the questions from the PDF…</div>
        <p className="mt-1 text-sm text-ink-3">The first question's timer starts as soon as they are found.</p>
      </div>
    );
  }
  const msg = !sheet.resourceId
    ? 'Link the sheet PDF and its questions are found automatically. Or set them up by hand.'
    : sheet.questionsDetectedFrom?.count === 0
      ? 'No numbered questions were found in this PDF. Set them up by hand.'
      : last === 'unavailable'
        ? 'The PDF is not saved on this computer yet. Its questions are found once it has downloaded.'
        : 'Set up the questions on this sheet.';
  return (
    <div>
      <p className="text-[15px] text-ink-2">{msg}</p>
      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          questionActions.quickSetup(sheet.id, count);
        }}
      >
        <label className="text-sm text-ink-2" htmlFor="qcount">
          Questions 1 to
        </label>
        <input
          id="qcount"
          type="number"
          min={1}
          max={60}
          value={count}
          onChange={(e) => setCount(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
          className="input num w-16"
        />
        <button type="submit" className="btn-primary">
          Start
        </button>
        {onDetect && sheet.resourceId && (
          <button type="button" className="btn-ghost" onClick={onDetect}>
            Try detecting again
          </button>
        )}
      </form>
      {(sheet.progress > 0 || sheet.done) && (
        <p className="mt-3 text-xs text-ink-3">This sheet is at {Math.round(sheet.progress * 100)}%. That number is kept until you switch to question progress.</p>
      )}
    </div>
  );
}
