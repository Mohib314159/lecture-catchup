/** After Solved: whether it took some help. One press, never asked for; the same press again takes it back. */
import type { SheetQuestion } from '@core';
import type { LapOutcome } from '@core/questions';
import { questionActions } from '../../state/questions';

const CHOICES = [
  { id: 'hint', label: 'With a hint' },
  { id: 'solution', label: 'With the solution' },
  { id: 'stuck', label: 'Still stuck' },
] as const;

export function HelpChips({ sheetId, question, pressed, className }: { sheetId: string; question: SheetQuestion; pressed: LapOutcome; className: string }) {
  const on = question.status === 'stuck' ? 'stuck' : question.status === 'solved-with-help' ? question.help : undefined;
  return (
    <span role="group" aria-label={`How question ${question.label} went`} className="contents">
      {CHOICES.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={on === c.id}
          className={className}
          title={c.id === 'stuck' ? 'Not solved after all: it goes to Revisit' : `Solved ${c.label.toLowerCase()}`}
          onClick={() => questionActions.help(sheetId, question.id, on === c.id ? undefined : c.id, pressed)}
        >
          {c.label}
        </button>
      ))}
    </span>
  );
}
