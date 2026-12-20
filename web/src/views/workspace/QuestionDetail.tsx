import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, NotebookPen, Trash2 } from 'lucide-react';
import type { ProblemSheet, QuestionStatus, SheetQuestion } from '@core';
import { QUESTION_STATUSES, STATUS_LABEL } from '@core/questions';
import { toast } from '../../lib/toast';
import { addNote } from '../../state/notes';
import { questionActions } from '../../state/questions';
import { SCALE_1_5, STATUS_TINT } from './labels';

/** Textarea that saves shortly after typing stops, on blur, and when it unmounts. */
function AutosaveText({ value, onSave, placeholder, rows = 3, label }: { value: string; onSave: (v: string) => void; placeholder: string; rows?: number; label: string }) {
  const [text, setText] = useState(value);
  const latest = useRef({ text, value, onSave });
  latest.current = { text, value, onSave };
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const flush = () => {
    clearTimeout(timer.current);
    const { text: t, value: v, onSave: save } = latest.current;
    if (t !== v) save(t);
  };
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea
      aria-label={label}
      className="input min-h-[64px] w-full resize-y py-2 leading-5"
      rows={rows}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, 600);
      }}
      onBlur={flush}
    />
  );
}

function Scale({ label, value, onChange, hint }: { label: string; value?: number; onChange: (v: 1 | 2 | 3 | 4 | 5 | undefined) => void; hint: [string, string] }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="label">{label}</span>
        <span className="text-2xs text-ink-3">
          {hint[0]} to {hint[1]}
        </span>
      </div>
      <div className="flex gap-1" role="radiogroup" aria-label={label}>
        {SCALE_1_5.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            onClick={() => onChange(value === n ? undefined : n)}
            className={`num h-8 flex-1 rounded-md text-sm font-medium transition-colors duration-150 ${
              value === n ? 'bg-accent text-accent-ink' : 'bg-raised/70 text-ink-2 hover:bg-overlay hover:text-ink'
            }`}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

export function QuestionDetail({ sheet, question, index, total }: { sheet: ProblemSheet; question: SheetQuestion; index: number; total: number }) {
  const [renaming, setRenaming] = useState(false);
  const [label, setLabel] = useState(question.label);
  const [subs, setSubs] = useState<{ style: 'alpha' | 'roman'; count: number } | null>(null);
  useEffect(() => setLabel(question.label), [question.id, question.label]);

  const set = (s: QuestionStatus) => questionActions.setStatus(sheet.id, question.id, s);

  const remove = () => {
    const removed = questionActions.remove(sheet.id, question.id);
    if (removed) toast(`Deleted question ${removed.question.label}`, { label: 'Undo', run: () => questionActions.restore(sheet.id, removed) }, 7000);
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="label">Status</span>
          <span className="text-2xs text-ink-3">keys 1 to 7</span>
        </div>
        <div className="grid grid-cols-2 gap-1 2xl:grid-cols-4">
          {QUESTION_STATUSES.map((s, i) => {
            const on = question.status === s;
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => set(s)}
                className={`flex h-8 items-center gap-1.5 rounded-md px-2 text-left text-xs font-medium transition-colors duration-150 ${
                  on ? 'text-ink' : 'bg-raised/60 text-ink-2 hover:bg-overlay hover:text-ink'
                } ${s === 'solved-with-help' ? 'col-span-1' : ''}`}
                style={on ? { backgroundColor: `color-mix(in srgb, ${STATUS_TINT[s]} 24%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${STATUS_TINT[s]} 40%, transparent)` } : undefined}
              >
                <span className="kbd h-4 min-w-[16px] shrink-0">{i + 1}</span>
                <span className="truncate">{STATUS_LABEL[s]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Scale label="Difficulty" value={question.difficulty} hint={['easy', 'very hard']} onChange={(v) => questionActions.update(sheet.id, question.id, { difficulty: v })} />
        <Scale label="Confidence" value={question.confidence} hint={['no idea', 'sure']} onChange={(v) => questionActions.update(sheet.id, question.id, { confidence: v })} />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="label">Note or mistake</span>
          {question.note?.trim() && (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-2xs text-ink-3 hover:text-ink"
              onClick={() => {
                addNote({ target: { kind: 'sheet', id: sheet.id, questionId: question.id, page: sheet.lastPage }, body: question.note! });
                toast('Added to your notes');
              }}
            >
              <NotebookPen size={12} strokeWidth={1.75} />
              Add to notes
            </button>
          )}
        </div>
        <AutosaveText
          key={`n-${question.id}`}
          label="Note or mistake"
          value={question.note ?? ''}
          placeholder="Where did it go wrong, or what finally worked?"
          onSave={(v) => questionActions.update(sheet.id, question.id, { note: v })}
        />
      </div>

      {(question.savedHint || (question.hints && question.hints.length > 0)) && (
        <div>
          <div className="label mb-1.5">Saved hint</div>
          <AutosaveText
            key={`h-${question.id}`}
            label="Saved hint"
            value={question.savedHint ?? ''}
            placeholder="A hint or lesson worth keeping"
            rows={2}
            onSave={(v) => questionActions.update(sheet.id, question.id, { savedHint: v })}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-t border-line/70 pt-3 text-xs text-ink-3">
        {renaming ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              questionActions.rename(sheet.id, question.id, label);
              setRenaming(false);
            }}
          >
            <input autoFocus className="input h-7 w-24 text-xs" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Question label" />
            <button className="btn-primary h-7" type="submit">
              Save
            </button>
            <button className="btn-ghost h-7" type="button" onClick={() => setRenaming(false)}>
              Cancel
            </button>
          </form>
        ) : (
          <button type="button" className="btn-ghost h-7" onClick={() => setRenaming(true)}>
            Rename
          </button>
        )}
        <button type="button" className="btn-ghost h-7" onClick={() => setSubs(subs ? null : { style: 'alpha', count: 4 })}>
          Subparts
        </button>
        <button type="button" className="btn-ghost h-7 w-7 justify-center px-0" disabled={index === 0} onClick={() => questionActions.move(sheet.id, question.id, -1)} aria-label="Move up">
          <ArrowUp size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className="btn-ghost h-7 w-7 justify-center px-0" disabled={index >= total - 1} onClick={() => questionActions.move(sheet.id, question.id, 1)} aria-label="Move down">
          <ArrowDown size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className="btn-ghost ml-auto h-7 text-bad hover:text-bad" onClick={remove}>
          <Trash2 size={14} strokeWidth={1.75} />
          Delete
        </button>
      </div>

      {subs && (
        <form
          className="flex flex-wrap items-center gap-2 text-sm text-ink-2"
          onSubmit={(e) => {
            e.preventDefault();
            questionActions.addSubparts(sheet.id, question.id, subs.style, subs.count);
            setSubs(null);
          }}
        >
          <span>Split {question.label} into</span>
          <select
            className="input w-28"
            value={subs.style}
            onChange={(e) => {
              const style = e.target.value as 'alpha' | 'roman';
              setSubs({ style, count: Math.min(subs.count, style === 'roman' ? 10 : 26) });
            }}
          >
            <option value="alpha">a, b, c</option>
            <option value="roman">i, ii, iii</option>
          </select>
          <input
            type="number"
            min={1}
            max={subs.style === 'roman' ? 10 : 26}
            className="input num w-16"
            value={subs.count}
            onChange={(e) => setSubs({ ...subs, count: Math.max(1, Number(e.target.value) || 1) })}
            aria-label="Number of subparts"
          />
          <button type="submit" className="btn-primary h-7">
            Add
          </button>
        </form>
      )}
    </div>
  );
}
