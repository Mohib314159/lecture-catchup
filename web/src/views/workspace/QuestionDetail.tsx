import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, NotebookPen, Trash2 } from 'lucide-react';
import type { ProblemSheet, QuestionStatus, SheetQuestion } from '@core';
import { useRelevantNotes } from '../../components/notes/RelevantNotes';
import { QUESTION_STATUSES, STATUS_LABEL } from '@core/questions';
import { toast } from '../../lib/toast';
import { addNote } from '../../state/notes';
import { questionActions } from '../../state/questions';
import { SCALE_1_5, clock } from './labels';

const OPEN_KEY = 'lc:ws:details';
const readOpen = () => {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
};

/** Textarea that saves shortly after typing stops, on blur, when it unmounts and when the page goes away. */
function AutosaveText({ value, onSave, placeholder, rows = 3, label }: { value: string; onSave: (v: string) => void; placeholder: string; rows?: number; label: string }) {
  const [text, setText] = useState(value);
  // Only what was typed here is ever saved: a box left open in one window must not undo what another one wrote.
  const typed = useRef<string | null>(null);
  const latest = useRef(onSave);
  latest.current = onSave;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const flush = () => {
    clearTimeout(timer.current);
    const t = typed.current;
    typed.current = null;
    if (t !== null) latest.current(t);
  };
  useEffect(() => {
    if (typed.current === null) setText(value);
  }, [value]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea
      aria-label={label}
      className="input min-h-[64px] w-full resize-y py-2 leading-5"
      rows={rows}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        typed.current = e.target.value;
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
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2">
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

export function QuestionDetail({ sheet, question, index, total, totalSec }: { sheet: ProblemSheet; question: SheetQuestion; index: number; total: number; totalSec: number }) {
  const [open, setOpen] = useState(readOpen);
  const [renaming, setRenaming] = useState(false);
  const [label, setLabel] = useState(question.label);
  const [subs, setSubs] = useState<{ style: 'alpha' | 'roman'; count: number } | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  useEffect(() => setLabel(question.label), [question.id, question.label]);
  const linked = question.notesLink?.resourceId;
  const notes = useRelevantNotes({ kind: 'sheet', id: sheet.id, questionId: question.id }, sheet.moduleId, linked);
  // The one below it, or for the last question the one above.
  const beside = sheet.questions?.[index + 1] ?? sheet.questions?.[index - 1];

  const toggle = () => {
    setOpen((v) => {
      try {
        localStorage.setItem(OPEN_KEY, v ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !v;
    });
  };

  const remove = () => {
    const removed = questionActions.remove(sheet.id, question.id);
    if (removed) toast(`Deleted question ${removed.question.label}`, { label: 'Undo', run: () => questionActions.restore(sheet.id, removed) }, 7000);
  };

  const merge = () => {
    const done = beside && questionActions.merge(sheet.id, question.id, beside.id);
    if (done) toast(`Merged ${done.gone} into ${done.label}`, { label: 'Undo', run: done.undo }, 7000);
  };

  return (
    <section className="border-t border-line/70 pt-3">
      <button type="button" className="flex h-9 w-full items-center gap-2 text-left text-sm font-medium text-ink-2 hover:text-ink" onClick={toggle} aria-expanded={open}>
        <ChevronRight size={16} strokeWidth={2} className={`transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
        Notes and details for {question.label}
        {question.note?.trim() && !open && <span className="text-xs font-normal text-ink-3">· has a note</span>}
      </button>
      {open && (
        <div className="mt-3 space-y-5 pl-6">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="label">Note or mistake</span>
              {question.note?.trim() && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"
                  onClick={() => {
                    addNote({ target: { kind: 'sheet', id: sheet.id, questionId: question.id, page: question.page ?? sheet.lastPage }, body: question.note! });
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

          {notes.available && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {notes.hasLink ? (
                <>
                  <button type="button" className="min-h-9 text-ink-2 hover:text-ink disabled:text-ink-3" disabled={notes.busy} onClick={() => void notes.open()}>
                    Open the notes for {question.label}
                  </button>
                  <button type="button" className="min-h-9 text-xs text-ink-3 hover:text-ink" onClick={notes.change}>
                    Change them
                  </button>
                </>
              ) : (
                <button type="button" className="min-h-9 text-ink-3 hover:text-ink" onClick={notes.change} title="Without its own, this question uses the sheet's notes">
                  Link notes to {question.label}
                </button>
              )}
              {notes.modal}
            </div>
          )}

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

          <div className="grid grid-cols-2 gap-4">
            <Scale label="Difficulty" value={question.difficulty} hint={['easy', 'very hard']} onChange={(v) => questionActions.update(sheet.id, question.id, { difficulty: v })} />
            <Scale label="Confidence" value={question.confidence} hint={['no idea', 'sure']} onChange={(v) => questionActions.update(sheet.id, question.id, { confidence: v })} />
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm text-ink-2">
            <label className="flex items-center gap-2">
              <span className="label">Status</span>
              <select className="input h-8 py-0" value={question.status} onChange={(e) => questionActions.setStatus(sheet.id, question.id, e.target.value as QuestionStatus)}>
                {QUESTION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABEL[st]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <span className="label">Page</span>
              <input
                type="number"
                min={1}
                className="input num h-8 w-16"
                value={question.page ?? ''}
                onChange={(e) => {
                  const n = Math.floor(Number(e.target.value));
                  questionActions.update(sheet.id, question.id, { page: n >= 1 ? n : undefined });
                }}
                aria-label="PDF page of this question"
              />
            </label>
            {fixing === null ? (
              <button type="button" className="text-ink-3 underline-offset-2 hover:text-ink hover:underline" onClick={() => setFixing(String(Math.round(totalSec / 60)))}>
                Total {clock(totalSec)} · correct it
              </button>
            ) : (
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const m = Number(fixing);
                  if (Number.isFinite(m) && m >= 0) questionActions.fixTime(sheet.id, question.id, Math.round(m * 60));
                  setFixing(null);
                }}
              >
                <span>Took</span>
                <input autoFocus type="number" min={0} className="input num h-8 w-16" value={fixing} onChange={(e) => setFixing(e.target.value)} aria-label="Minutes spent" />
                <span>min</span>
                <button type="submit" className="btn-primary h-8">
                  Save
                </button>
                <button type="button" className="btn-ghost h-8" onClick={() => setFixing(null)}>
                  Cancel
                </button>
              </form>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1 text-xs text-ink-3">
            {renaming ? (
              <form
                className="flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  questionActions.rename(sheet.id, question.id, label);
                  setRenaming(false);
                }}
              >
                <input autoFocus className="input h-8 w-24 text-sm" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Question label" />
                <button className="btn-primary h-8" type="submit">
                  Save
                </button>
                <button className="btn-ghost h-8" type="button" onClick={() => setRenaming(false)}>
                  Cancel
                </button>
              </form>
            ) : (
              <button type="button" className="btn-ghost h-8" onClick={() => setRenaming(true)}>
                Rename
              </button>
            )}
            <button type="button" className="btn-ghost h-8" onClick={() => setSubs(subs ? null : { style: 'alpha', count: 4 })}>
              Split into parts
            </button>
            {beside && (
              <button type="button" className="btn-ghost h-8" onClick={merge} title="Make the two one question. Time, notes, marks and hints of both are kept.">
                Merge with {beside.label}
              </button>
            )}
            <button type="button" className="btn-ghost h-8 w-8 justify-center px-0" disabled={index === 0} onClick={() => questionActions.move(sheet.id, question.id, -1)} aria-label="Move up">
              <ArrowUp size={14} strokeWidth={1.75} />
            </button>
            <button type="button" className="btn-ghost h-8 w-8 justify-center px-0" disabled={index >= total - 1} onClick={() => questionActions.move(sheet.id, question.id, 1)} aria-label="Move down">
              <ArrowDown size={14} strokeWidth={1.75} />
            </button>
            <button type="button" className="btn-ghost ml-auto h-8 text-bad hover:text-bad" onClick={remove}>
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
                aria-label="Number of parts"
              />
              <button type="submit" className="btn-primary h-8">
                Add
              </button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
