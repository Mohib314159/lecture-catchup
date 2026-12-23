/** Per-row "…" menu and the small edit dialogs behind it. */
import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { Lecture, ProblemSheet } from '@core';
import { actions, useAppState } from '../../state/store';
import { setLectureComplete } from '../../state/completion';
import { fetchTranscript, useSaveTranscripts } from '../../state/transcripts';
import { Modal } from '../../components/ui';
import { useRelevantNotes } from '../../components/notes/RelevantNotes';
import { Confirm } from './shared';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

/** Hidden until the row is hovered or focused (always visible on touch). Stops clicks reaching the row. */
export function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', off);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex h-9 w-9 items-center justify-center rounded-md text-ink-3 transition-opacity duration-150 hover:bg-raised hover:text-ink focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <MoreHorizontal size={18} strokeWidth={1.75} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-48 rounded-lg border border-line-strong bg-overlay p-1 shadow-pop">
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
              className={`flex h-9 w-full items-center rounded px-3 text-left text-sm hover:bg-raised ${it.danger ? 'text-bad' : 'text-ink-2 hover:text-ink'}`}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SheetRowMenu({ sheet: s }: { sheet: ProblemSheet }) {
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  return (
    <>
      <RowMenu
        label={`${s.title}: more actions`}
        items={[
          { label: 'Edit…', onSelect: () => setEdit(true) },
          { label: s.done ? 'Mark not done' : 'Mark done', onSelect: () => actions.setSheetDone(s.id, !s.done) },
          { label: 'Delete', danger: true, onSelect: () => setDel(true) },
        ]}
      />
      {edit && <EditSheetModal sheet={s} onClose={() => setEdit(false)} />}
      <Confirm open={del} title={`Delete ${s.title}?`} body="This can't be undone." confirmLabel="Delete" onConfirm={() => actions.removeSheet(s.id)} onClose={() => setDel(false)} />
    </>
  );
}

export function LectureRowMenu({ lecture: l, title }: { lecture: Lecture; title: string }) {
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const items: MenuItem[] = [{ label: l.done ? 'Mark not done' : 'Mark done', onSelect: () => setLectureComplete(l.id, !l.done) }];
  const notes = useRelevantNotes({ kind: 'lecture', id: l.id }, l.moduleId, l.notesLink?.resourceId);
  if (notes.hasLink) items.unshift({ label: 'Change notes', onSelect: notes.change });
  if (notes.available) items.unshift({ label: 'Open relevant notes', onSelect: () => void notes.open() });
  const saveTranscripts = useSaveTranscripts();
  if (saveTranscripts && l.url?.includes('/lesson/')) items.unshift({ label: 'Fetch transcript', onSelect: () => void fetchTranscript(l.id) });
  if (l.source === 'manual') items.unshift({ label: 'Edit duration…', onSelect: () => setEdit(true) });
  items.push({ label: 'Delete', danger: true, onSelect: () => setDel(true) });
  return (
    <>
      <RowMenu label={`${title}: more actions`} items={items} />
      {notes.modal}
      {edit && <EditLectureModal lecture={l} onClose={() => setEdit(false)} />}
      <Confirm open={del} title={`Delete ${title}?`} body="This removes it from your backlog. It can't be undone." confirmLabel="Delete" onConfirm={() => actions.removeLecture(l.id)} onClose={() => setDel(false)} />
    </>
  );
}

function EditSheetModal({ sheet: s, onClose }: { sheet: ProblemSheet; onClose: () => void }) {
  const lecCount = useAppState((st) => st.lectures.filter((l) => l.moduleId === s.moduleId).length);
  const [title, setTitle] = useState(s.title);
  const [est, setEst] = useState(String(s.estMin));
  const [due, setDue] = useState(s.dueDate ?? '');
  const [after, setAfter] = useState(s.afterLecture ? String(s.afterLecture) : '');
  const [pct, setPct] = useState(Math.round((s.done ? 1 : s.progress) * 100));

  const save = () => {
    actions.updateSheet(s.id, {
      title: title.trim() || s.title,
      estMin: Math.max(1, Math.round(+est) || s.estMin),
      dueDate: due || undefined,
      afterLecture: after ? +after : undefined,
    });
    if (pct !== Math.round((s.done ? 1 : s.progress) * 100)) {
      if (pct >= 100) actions.setSheetDone(s.id, true);
      else actions.updateSheet(s.id, { progress: pct / 100, done: false, ...(s.questions?.length ? { progressOverride: true } : {}) });
    }
    onClose();
  };

  return (
    <Modal open onClose={onClose} title="Edit sheet" width={440}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="block">
          <span className="label">Title</span>
          <input className="input mt-1 w-full" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Estimate (min)</span>
            <input className="input num mt-1 w-full" type="number" min={1} value={est} onChange={(e) => setEst(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">Due date</span>
            <input className="input num mt-1 w-full [color-scheme:dark]" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">After lecture</span>
            <select className="input num mt-1 w-full" value={after} onChange={(e) => setAfter(e.target.value)}>
              <option value="">Any</option>
              {Array.from({ length: lecCount }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  #{n}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Progress · {pct}%</span>
            <input className="mt-3 w-full" type="range" min={0} max={100} step={25} value={pct} onChange={(e) => setPct(+e.target.value)} aria-label="Progress" />
          </label>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EditLectureModal({ lecture: l, onClose }: { lecture: Lecture; onClose: () => void }) {
  const [title, setTitle] = useState(l.title);
  const [dur, setDur] = useState(String(l.durationMin));
  return (
    <Modal open onClose={onClose} title="Edit lecture" width={400}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          actions.updateLecture(l.id, { title: title.trim() || l.title, durationMin: Math.max(1, +dur || l.durationMin) });
          onClose();
        }}
      >
        <label className="block">
          <span className="label">Title</span>
          <input className="input mt-1 w-full" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block">
          <span className="label">Duration (min)</span>
          <input className="input num mt-1 w-full" type="number" min={1} value={dur} onChange={(e) => setDur(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
