import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppState, Bookmark, BookmarkTag, Confusion, Note } from '@core';
import { today } from '@core';
import { BookOpen, Check, Flag, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import { MarkdownView } from './MarkdownView';
import { NoteEditor } from './NoteEditor';
import { ConfidencePick } from './QuickCapture';
import { TargetChip, jumpToLecture } from './targets';
import { useRelevantNotes } from './RelevantNotes';
import { useAppState } from '../../state/store';
import type { NotesRef } from '../../state/notesLinks';
import { clearDraft, createAutosave, draftKey, removeBookmark, removeConfusion, removeNote, resolveConfusion, scheduleReview, toggleWeak, unresolveConfusion, updateBookmark, updateConfusion, updateNote } from '../../state/notes';
import { formatClock, formatDate } from '../../lib/format';

export const TAGS: { value: BookmarkTag; label: string; tint: string }[] = [
  { value: 'definition', label: 'Definition', tint: 'rgb(var(--c-mod1))' },
  { value: 'theorem', label: 'Theorem', tint: 'rgb(var(--c-mod5))' },
  { value: 'proof', label: 'Proof', tint: 'rgb(var(--c-mod2))' },
  { value: 'example', label: 'Example', tint: 'rgb(var(--c-mod3))' },
  { value: 'difficult', label: 'Difficult', tint: 'rgb(var(--c-bad))' },
  { value: 'unclear', label: 'Unclear', tint: 'rgb(var(--c-warn))' },
  { value: 'other', label: 'Other', tint: 'rgb(var(--c-ink-3))' },
];
export const tagInfo = (t?: BookmarkTag) => TAGS.find((x) => x.value === t);

const iconBtn = 'inline-flex h-7 w-7 items-center justify-center rounded-sm text-ink-3 transition-colors hover:bg-raised hover:text-ink';

/* ------------------------------ bookmark ------------------------------ */

/** The notes for the lecture or sheet a row is about. Nothing when it is about something else, or there are none. */
function NotesButton({ about, className = '' }: { about: NotesRef; className?: string }) {
  const item = useAppState((s) => (about.kind === 'lecture' ? s.lectures.find((l) => l.id === about.id) : s.sheets.find((x) => x.id === about.id)));
  const notes = useRelevantNotes(about, item?.moduleId, item?.notesLink?.resourceId);
  if (!notes.available) return null;
  return (
    <>
      <button type="button" className={`${iconBtn} ${className}`} disabled={notes.busy} onClick={() => void notes.open()} aria-label="Open relevant notes" title="Open relevant notes">
        <BookOpen size={14} strokeWidth={1.75} />
      </button>
      {notes.modal}
    </>
  );
}

export function BookmarkRow({ b, confused }: { b: Bookmark; confused?: Confusion }) {
  const [label, setLabel] = useState(b.label ?? '');
  useEffect(() => setLabel(b.label ?? ''), [b.label]);
  const tag = tagInfo(b.tag);
  return (
    <li className="group flex items-center gap-3 px-4 py-2">
      <button
        type="button"
        onClick={() => jumpToLecture(b.lectureId, b.sec)}
        className="flex h-7 shrink-0 items-center rounded-sm border border-line bg-raised px-2 font-mono text-xs font-medium tabular-nums text-ink hover:border-accent"
        title="Opens the lecture and jumps to this timestamp where supported. Otherwise seek to it manually."
      >
        {formatClock(b.sec)}
      </button>
      <label className="relative shrink-0">
        <select
          aria-label="Bookmark tag"
          value={b.tag ?? ''}
          onChange={(e) => updateBookmark(b.id, { tag: (e.target.value || undefined) as BookmarkTag | undefined })}
          className="pill h-6 cursor-pointer appearance-none border-0 pr-2 outline-none"
          style={{ ['--tint' as string]: tag?.tint ?? 'rgb(var(--c-ink-3))' }}
        >
          <option value="">Untagged</option>
          {TAGS.map((t) => (
            <option key={t.value} value={t.value} className="bg-overlay text-ink">
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <input
        className="h-7 min-w-0 flex-1 rounded-sm bg-transparent px-1.5 text-sm text-ink outline-none placeholder:text-ink-4 hover:bg-raised focus:bg-raised"
        value={label}
        placeholder="Add a label"
        aria-label="Bookmark label"
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => label !== (b.label ?? '') && updateBookmark(b.id, { label: label.trim() || undefined })}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      {confused && (
        <span className="pill h-6 max-w-[320px] shrink" style={{ ['--tint' as string]: 'rgb(var(--c-warn))' }} title={confused.text || undefined}>
          <span className="truncate">{confused.resolved ? 'Was confused' : 'Confused'}{confused.text ? `: ${confused.text}` : ''}</span>
        </span>
      )}
      <span className="hidden shrink-0 text-2xs text-ink-4 lg:inline">{formatDate(b.createdAt)}</span>
      <NotesButton about={{ kind: 'lecture', id: b.lectureId }} />
      <button type="button" className={`${iconBtn} opacity-0 focus:opacity-100 group-hover:opacity-100`} onClick={() => removeBookmark(b.id)} aria-label="Delete bookmark" title="Delete">
        <Trash2 size={14} strokeWidth={1.75} />
      </button>
    </li>
  );
}

/* --------------------------- shared text editing --------------------------- */

/** Markdown body with an inline editor that autosaves (debounced) and keeps a localStorage draft. */
function EditableMarkdown({ text, onSave, dkey, editing, setEditing, placeholder }: { text: string; onSave: (t: string) => void; dkey: string; editing: boolean; setEditing: (b: boolean) => void; placeholder?: string }) {
  const [expanded, setExpanded] = useState(false);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const auto = useMemo(
    () =>
      createAutosave<string>((t) => {
        saveRef.current(t);
        clearDraft(dkey);
      }, 600),
    [dkey],
  );
  useEffect(() => () => auto.flush(), [auto]);
  if (editing) {
    return (
      <div>
        <NoteEditor value={text} draftKey={dkey} onChange={(t) => auto.push(t)} autoFocus defaultMode="split" rows={5} placeholder={placeholder} />
        <div className="mt-2 flex items-center gap-2">
          <button type="button" className="btn" onClick={() => { auto.flush(); setEditing(false); }}>
            <Check size={14} strokeWidth={1.75} /> Done
          </button>
          <span className="text-2xs text-ink-3">Saves as you type</span>
        </div>
      </div>
    );
  }
  const long = text.length > 420 || text.split('\n').length > 8;
  return (
    <div>
      <div className={!expanded && long ? 'max-h-40 overflow-hidden [mask-image:linear-gradient(#000_70%,transparent)]' : ''}>
        <MarkdownView source={text} empty="Empty. Click edit to write." />
      </div>
      {long && (
        <button type="button" className="mt-1 text-xs font-medium text-accent hover:underline" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

/* -------------------------------- notes -------------------------------- */

export function NoteRow({ n, state }: { n: Note; state: AppState }) {
  const [editing, setEditing] = useState(false);
  return (
    <li className="group px-4 py-3">
      <div className="mb-1.5 flex items-center gap-2">
        <TargetChip target={n.target} state={state} />
        {n.weak && <span className="pill h-5" style={{ ['--tint' as string]: 'rgb(var(--c-warn))' }}>Weak topic</span>}
        <span className="text-2xs text-ink-4">{formatDate(n.updatedAt)}</span>
        <span className="flex-1" />
        <button type="button" className={`${iconBtn} ${n.weak ? 'text-warn' : ''}`} onClick={() => toggleWeak(n.id)} aria-label={n.weak ? 'Unflag weak topic' : 'Flag as weak topic'} aria-pressed={!!n.weak} title={n.weak ? 'Weak topic: click to unflag' : 'Flag as weak topic'}>
          <Flag size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className={iconBtn} onClick={() => setEditing((v) => !v)} aria-label="Edit note" title="Edit">
          <Pencil size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className={iconBtn} onClick={() => removeNote(n.id)} aria-label="Delete note" title="Delete">
          <Trash2 size={14} strokeWidth={1.75} />
        </button>
      </div>
      <EditableMarkdown text={n.body} onSave={(body) => updateNote(n.id, { body })} dkey={draftKey(n.id)} editing={editing} setEditing={setEditing} />
    </li>
  );
}

/* ------------------------------ confusion ------------------------------ */

export function ConfusionRow({ c, state, mark }: { c: Confusion; state: AppState; mark?: Bookmark }) {
  const [editing, setEditing] = useState(false);
  const t0 = today();
  const due = !c.resolved && !!c.reviewOn && c.reviewOn <= t0;
  return (
    <li className="group px-4 py-3">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <TargetChip target={c.target} state={state} />
        {c.resolved ? (
          <span className="pill h-5" style={{ ['--tint' as string]: 'rgb(var(--c-good))' }}>Resolved{c.resolvedAt ? ` ${formatDate(c.resolvedAt)}` : ''}</span>
        ) : due ? (
          <span className="pill h-5" style={{ ['--tint' as string]: 'rgb(var(--c-warn))' }}>Review due</span>
        ) : null}
        {mark && (
          <span className="pill h-5 max-w-[280px]" style={{ ['--tint' as string]: tagInfo(mark.tag)?.tint ?? 'rgb(var(--c-ink-3))' }}>
            <span className="truncate">{['Bookmarked', tagInfo(mark.tag)?.label, mark.label].filter(Boolean).join(' · ')}</span>
          </span>
        )}
        <span className="text-2xs text-ink-4">Raised {formatDate(c.createdAt)}</span>
        <span className="flex-1" />
        {(c.target.kind === 'lecture' || c.target.kind === 'sheet') && <NotesButton about={{ kind: c.target.kind, id: c.target.id }} />}
        <button type="button" className={iconBtn} onClick={() => setEditing((v) => !v)} aria-label="Edit confusion" title="Edit">
          <Pencil size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className={iconBtn} onClick={() => removeConfusion(c.id)} aria-label="Delete confusion" title="Delete">
          <Trash2 size={14} strokeWidth={1.75} />
        </button>
      </div>
      <EditableMarkdown text={c.text} onSave={(text) => updateConfusion(c.id, { text })} dkey={draftKey(c.id)} editing={editing} setEditing={setEditing} />
      <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="label">Confidence</span>
          <ConfidencePick value={c.confidence} onChange={(v) => updateConfusion(c.id, { confidence: v })} />
        </div>
        {!c.resolved && (
          <div className="flex items-center gap-1.5">
            <span className="label">Review on</span>
            <input type="date" className="input h-7 w-36" value={c.reviewOn ?? ''} aria-label="Review date" onChange={(e) => scheduleReview(c.id, e.target.value || null)} />
            {c.reviewOn && (
              <button type="button" className={iconBtn} onClick={() => scheduleReview(c.id, null)} aria-label="Clear review date" title="Clear">
                <X size={13} strokeWidth={1.75} />
              </button>
            )}
          </div>
        )}
        <span className="flex-1" />
        {c.resolved ? (
          <button type="button" className="btn h-7" onClick={() => unresolveConfusion(c.id)}>
            <RotateCcw size={13} strokeWidth={1.75} /> Reopen
          </button>
        ) : (
          <button type="button" className="btn h-7" onClick={() => resolveConfusion(c.id)}>
            <Check size={13} strokeWidth={1.75} /> Mark resolved
          </button>
        )}
      </div>
    </li>
  );
}
