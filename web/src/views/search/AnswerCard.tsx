/** What the student's own material says about a whole question, one source at a time, written on this device. */
import { Square } from 'lucide-react';
import type { Answer } from '@core';
import { openSearchTarget } from '../../state/search';
import { useAnswer, useAnswerModel } from '../../state/answer';

/** Four words or a question mark: someone asking, not looking up a name. */
export const isQuestion = (q: string) => /\?\s*$/.test(q) || q.trim().split(/\s+/).length >= 4;

export function AnswerCard({ question, moduleId }: { question: string; moduleId?: string }) {
  const model = useAnswerModel();
  const { state, ask, stop } = useAnswer(question, moduleId);
  if (!model || model === 'unavailable') return null;
  return (
    <section className="card mb-4 px-4 py-3" aria-label="Answer from your material" aria-live="polite">
      {state.step === 'idle' && (
        <div className="flex items-center gap-4">
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-ink-3">
            {model === 'available'
              ? 'Your browser can answer this from the matches below. It runs on this device and nothing is sent.'
              : 'Your browser can answer this from the matches below, on this device. The first time, it downloads its own model. That is large, and needs about 20 GB of free space.'}
          </p>
          <button type="button" className="btn shrink-0" onClick={() => void ask()}>
            {model === 'available' ? 'Answer from my material' : 'Download and answer'}
          </button>
        </div>
      )}
      {(state.step === 'reading' || state.step === 'model') && (
        <div className="flex items-center gap-4 text-sm text-ink-2">
          <span className="num min-w-0 flex-1">
            {state.step === 'model' ? `Your browser is downloading its model: ${Math.round(state.part * 100)}%` : `Reading match ${state.at} of ${state.of}`}
          </span>
          <button type="button" className="btn-ghost" onClick={stop}>
            <Square size={12} strokeWidth={1.75} /> Stop
          </button>
        </div>
      )}
      {state.step === 'reading' && state.answers.length > 0 && <Found answers={state.answers} />}
      {state.step === 'failed' && (
        <div className="flex items-center gap-4 text-sm text-ink-2">
          <span className="min-w-0 flex-1">{state.message}</span>
          <button type="button" className="btn" onClick={() => void ask()}>
            Try again
          </button>
        </div>
      )}
      {state.step === 'done' && !state.answers.length && (
        <p className="text-sm text-ink-2">I couldn’t find an answer in your saved material. The closest matches are below.</p>
      )}
      {state.step === 'done' && state.answers.length > 0 && (
        <>
          <Found answers={state.answers} />
          <p className="mt-3 text-2xs text-ink-3">Experimental. Written on this device by a small model that is often wrong: in our test, 6 of 16 answers were. Open the source before you rely on one.</p>
        </>
      )}
    </section>
  );
}

function Found({ answers }: { answers: Answer[] }) {
  return (
    <ul className="space-y-4">
      {answers.map((a) => (
        <li key={a.source.label}>
          <p className="text-sm leading-relaxed text-ink">{a.text}</p>
          <p className="mt-1.5 line-clamp-3 border-l-2 border-line pl-3 text-xs leading-relaxed text-ink-3">{a.quote}</p>
          <button type="button" className="mt-1.5 max-w-full truncate text-left text-xs text-ink-2 underline decoration-line underline-offset-4 hover:text-ink" onClick={() => openSearchTarget(a.source.target)}>
            {a.source.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
