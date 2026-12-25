import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Plus } from 'lucide-react';
import type { ProblemSheet, SheetQuestion } from '@core';
import { STATUS_LABEL } from '@core/questions';
import { questionActions } from '../../state/questions';
import { openAssistant } from '../../state/assistant';
import { STATUS_SHORT, STATUS_TINT, shortTime } from './labels';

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

  return (
    <section ref={listRef} aria-label="Questions">
      <ul role="list" className="space-y-px">
        {qs.map((q) => {
          const cur = q.id === currentId;
          const sec = liveSec(q);
          const laps = q.laps?.length ?? 0;
          return (
            <li key={q.id} className="group/row relative">
              <button
                ref={cur ? curRef : undefined}
                type="button"
                aria-current={cur ? 'true' : undefined}
                onClick={() => onRevisit(q.id)}
                title={cur ? `Question ${q.label}: ${STATUS_LABEL[q.status]}` : `Work on ${q.label} now`}
                className={`group relative flex h-12 w-full items-center gap-3 rounded-lg pr-3 text-left transition-colors duration-150 ${
                  q.parentLabel ? 'pl-7' : 'pl-3'
                } ${cur ? 'bg-overlay' : 'hover:bg-raised/70'}`}
              >
                {cur && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-accent" aria-hidden />}
                <span className={`num min-w-[44px] shrink-0 truncate text-[15px] font-semibold ${cur ? 'text-ink' : 'text-ink-2'}`}>{q.label}</span>
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: STATUS_TINT[q.status], opacity: q.status === 'not-started' ? 0.45 : 1 }}
                    aria-hidden
                  />
                  <span className={`truncate text-sm ${q.status === 'not-started' ? 'text-ink-3' : 'text-ink-2'}`}>{STATUS_SHORT[q.status]}</span>
                  {laps > 1 && <span className="shrink-0 text-xs text-ink-3">{laps} laps</span>}
                  {q.difficulty && (
                    <span className="num shrink-0 text-xs text-ink-3" title={`Difficulty ${q.difficulty} of 5`}>
                      D{q.difficulty}
                    </span>
                  )}
                </span>
                {cur && running && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent" aria-label="timing" />}
                <span className={`num w-14 shrink-0 text-right text-sm ${cur ? 'text-ink' : 'text-ink-3'}`}>{shortTime(sec)}</span>
              </button>
              {/* Opens the assistant for this question only. Does not revisit, change status or touch the timer. */}
              <button
                type="button"
                aria-label={`Hint for question ${q.label}`}
                title="Hint: opens ChatGPT with this question's page ready"
                onClick={() => openAssistant({ action: 'hint', questionId: q.id, viaHint: true })}
                className={`absolute right-[84px] top-1/2 inline-flex h-9 -translate-y-1/2 items-center gap-1 rounded-md px-2.5 text-[13px] font-medium text-ink-3 transition-opacity duration-150 hover:bg-raised hover:text-ink focus-visible:opacity-100 ${
                  cur ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100'
                }`}
              >
                <MessageCircle size={13} strokeWidth={1.75} className="shrink-0" />
                Hint
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="mt-2 flex items-center gap-2 pl-3"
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
      <div className="rounded-xl border border-line bg-raised/40 px-5 py-6">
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
    <div className="rounded-xl border border-line bg-raised/40 px-5 py-5">
      <p className="text-[15px] text-ink-2">{msg}</p>
      <form
        className="mt-4 flex flex-wrap items-center gap-2"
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
