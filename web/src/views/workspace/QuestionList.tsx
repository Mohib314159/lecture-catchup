import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { ProblemSheet, SheetQuestion } from '@core';
import { isUnresolved } from '@core/questions';
import { questionActions } from '../../state/questions';
import { STATUS_SHORT, STATUS_TINT, shortTime } from './labels';

interface Props {
  sheet: ProblemSheet;
  selectedId?: string;
  runningId?: string | null;
  /** Live active seconds for a question (includes the running segment). */
  liveSec: (q: SheetQuestion) => number;
  onSelect: (id: string) => void;
}

export function QuestionList({ sheet, selectedId, runningId, liveSec, onSelect }: Props) {
  const qs = sheet.questions ?? [];
  const [count, setCount] = useState(6);
  const [label, setLabel] = useState('');
  const selRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    selRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  if (qs.length === 0) {
    return (
      <div className="px-1 py-2">
        <div className="label mb-2">Questions</div>
        <p className="mb-3 text-sm text-ink-2">
          Add the questions on this sheet to track status, difficulty and time for each one.
        </p>
        <form
          className="flex flex-wrap items-center gap-2"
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
            Create
          </button>
        </form>
        {(sheet.progress > 0 || sheet.done) && (
          <p className="mt-3 text-xs text-ink-3">
            This sheet is already at {Math.round(sheet.progress * 100)}%. That number is kept until you switch to question progress.
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between px-1">
        <span className="label">Questions</span>
        <span className="text-2xs text-ink-3">
          <span className="kbd">J</span> <span className="kbd">K</span> move
        </span>
      </div>
      <ul role="listbox" aria-label="Questions" className="max-h-[232px] space-y-0.5 overflow-y-auto pr-1">
        {qs.map((q) => {
          const sel = q.id === selectedId;
          const tint = STATUS_TINT[q.status];
          const sec = liveSec(q);
          const loud = isUnresolved(q.status) && q.status !== 'not-started';
          return (
            <li key={q.id}>
              <button
                ref={sel ? selRef : undefined}
                type="button"
                role="option"
                aria-selected={sel}
                onClick={() => onSelect(q.id)}
                className={`flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-left transition-colors duration-150 ${
                  sel ? 'bg-overlay' : 'hover:bg-raised/70'
                }`}
              >
                <span
                  className="num w-10 shrink-0 truncate text-sm font-semibold text-ink"
                  title={q.label}
                >
                  {q.label}
                </span>
                <span className="pill w-[78px] shrink-0 justify-center" style={{ ['--tint' as string]: tint, opacity: q.status === 'not-started' ? 0.7 : 1 }}>
                  {STATUS_SHORT[q.status]}
                </span>
                <span className="num min-w-0 flex-1 truncate text-xs text-ink-3">
                  {[q.difficulty ? `D${q.difficulty}` : '', q.confidence ? `C${q.confidence}` : ''].filter(Boolean).join(' ')}
                  {q.note ? ' · note' : ''}
                </span>
                {runningId === q.id && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent" aria-label="timer running" />}
                <span className={`num w-12 shrink-0 text-right text-xs ${loud ? 'text-ink-2' : 'text-ink-3'}`}>{shortTime(sec)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="mt-2 flex items-center gap-2 px-1"
        onSubmit={(e) => {
          e.preventDefault();
          questionActions.addQuestion(sheet.id, label);
          setLabel('');
        }}
      >
        <input
          className="input h-7 min-w-0 flex-1 text-xs"
          placeholder={`Add question (next: ${qs.length + 1})`}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-label="New question label"
        />
        <button type="submit" className="btn-ghost h-7" aria-label="Add question">
          <Plus size={14} strokeWidth={2} />
        </button>
      </form>
    </div>
  );
}
