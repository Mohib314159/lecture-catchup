import { useEffect, useMemo, useState } from 'react';
import type { NoteTarget } from '@core';
import { today } from '@core';
import { Modal, Segmented } from '../ui';
import { NoteEditor } from './NoteEditor';
import { useQuickCapture } from './useQuickCapture';
import { parseClock } from './time';
import { useAppState } from '../../state/store';
import { addConfusion, addNote, clearDraft } from '../../state/notes';
import { currentRoute } from '../../router';
import { dialogOpen, isTypingTarget } from '../../lib/keys';
import { formatClock } from '../../lib/format';
import { toast } from '../../lib/toast';

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** Encodes a target as a <select> value. */
const enc = (t: NoteTarget) => (t.kind === 'general' ? 'general' : `${t.kind}:${t.id}`);

let lastPick: string | null = null;

/** Mount once in App. Shift+N opens a note, Shift+C opens a confusion; both are ignored while typing. */
export function QuickCapture() {
  const { open, kind, target, close, setKind, openCapture } = useQuickCapture();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !e.shiftKey) return;
      if (isTypingTarget(e.target) || dialogOpen()) return;
      const k = e.key;
      if (k === 'N') {
        e.preventDefault();
        openCapture('note');
      } else if (k === 'C') {
        e.preventDefault();
        openCapture('confusion');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openCapture]);

  return (
    <Modal open={open} onClose={close} title="Quick capture" width={600}>
      {open && <CaptureForm kind={kind} initial={target} onKind={setKind} onDone={close} />}
    </Modal>
  );
}

function CaptureForm({ kind, initial, onKind, onDone }: { kind: 'note' | 'confusion'; initial?: NoteTarget; onKind: (k: 'note' | 'confusion') => void; onDone: () => void }) {
  const modules = useAppState((s) => s.modules);
  const lectures = useAppState((s) => s.lectures);
  const sheets = useAppState((s) => s.sheets);

  // Context: on a sheet page, capture for that sheet and its selected question.
  const initialTarget = useMemo<NoteTarget>(() => {
    if (initial) return initial;
    if (currentRoute() === 'sheet') {
      const id = decodeURIComponent(location.hash.replace(/^#\/?/, '').split('?')[0].split('/').slice(1).join('/'));
      const sh = sheets.find((x) => x.id === id);
      if (sh) return { kind: 'sheet', id: sh.id, ...(sh.selectedQuestionId ? { questionId: sh.selectedQuestionId } : {}) };
    }
    return { kind: 'general' };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const contextual = initialTarget.kind !== 'general';

  const [pick, setPick] = useState(() => (contextual ? enc(initialTarget) : lastPick && exists(lastPick) ? lastPick : 'general'));
  function exists(v: string) {
    if (v === 'general') return true;
    const [k, id] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
    return (k === 'lecture' && lectures.some((l) => l.id === id)) || (k === 'sheet' && sheets.some((x) => x.id === id)) || (k === 'module' && modules.some((m) => m.id === id));
  }
  const [questionId, setQuestionId] = useState(initialTarget.kind === 'sheet' ? initialTarget.questionId ?? '' : '');
  const [text, setText] = useState('');
  const [weak, setWeak] = useState(false);
  const [conf, setConf] = useState<1 | 2 | 3 | 4 | 5 | undefined>(undefined);
  const [reviewOn, setReviewOn] = useState('');
  const kindOfPick = pick.slice(0, pick.indexOf(':'));
  const idOfPick = pick.slice(pick.indexOf(':') + 1);
  const lecture = kindOfPick === 'lecture' ? lectures.find((l) => l.id === idOfPick) : undefined;
  const sheet = kindOfPick === 'sheet' ? sheets.find((x) => x.id === idOfPick) : undefined;
  const [at, setAt] = useState(() => (lecture?.positionSec ? formatClock(lecture.positionSec) : ''));
  useEffect(() => {
    setAt(lecture?.positionSec ? formatClock(lecture.positionSec) : '');
    if (kindOfPick !== 'sheet') setQuestionId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick]);

  const buildTarget = (): NoteTarget => {
    if (pick === 'general') return { kind: 'general' };
    if (lecture) {
      const sec = parseClock(at);
      return { kind: 'lecture', id: lecture.id, ...(sec !== undefined ? { sec } : {}) };
    }
    if (sheet) return { kind: 'sheet', id: sheet.id, ...(questionId ? { questionId } : {}) };
    if (kindOfPick === 'module') return { kind: 'module', id: idOfPick };
    return { kind: 'general' };
  };

  const draft = `lc:draft:quick:${kind}:${pick}:${questionId}`;
  const canSave = text.trim().length > 0;
  const save = () => {
    if (!canSave) return;
    const t = buildTarget();
    if (kind === 'note') addNote({ target: t, body: text.trim(), weak });
    else addConfusion({ target: t, text: text.trim(), confidence: conf, reviewOn: reviewOn || undefined });
    clearDraft(draft);
    lastPick = pick;
    toast(kind === 'note' ? 'Note saved' : 'Confusion saved');
    onDone();
  };

  const t0 = today();
  return (
    <div className="space-y-3">
      <Segmented
        value={kind}
        onChange={(v) => onKind(v as 'note' | 'confusion')}
        options={[
          { value: 'note', label: 'Note' },
          { value: 'confusion', label: 'Confusion' },
        ]}
      />
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <label className="min-w-0">
          <span className="label mb-1 block">About</span>
          <select className="input w-full" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="general">General (no module)</option>
            {modules.map((m) => (
              <optgroup key={m.id} label={m.name}>
                <option value={`module:${m.id}`}>{m.name}, whole module</option>
                {lectures
                  .filter((l) => l.moduleId === m.id)
                  .sort((a, b) => a.index - b.index)
                  .map((l) => (
                    <option key={l.id} value={`lecture:${l.id}`}>
                      Lecture {l.index} {l.title && !/^lecture\s*\d+$/i.test(l.title) ? `· ${l.title}` : ''}
                    </option>
                  ))}
                {sheets
                  .filter((x) => x.moduleId === m.id)
                  .map((x) => (
                    <option key={x.id} value={`sheet:${x.id}`}>
                      {x.title}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        {lecture && (
          <label>
            <span className="label mb-1 block">At</span>
            <input className="input w-24 font-mono" value={at} onChange={(e) => setAt(e.target.value)} placeholder="12:34" aria-label="Lecture timestamp" />
          </label>
        )}
        {sheet && (sheet.questions?.length ?? 0) > 0 && (
          <label>
            <span className="label mb-1 block">Question</span>
            <select className="input w-28" value={questionId} onChange={(e) => setQuestionId(e.target.value)}>
              <option value="">Whole sheet</option>
              {sheet.questions!.map((q) => (
                <option key={q.id} value={q.id}>
                  Q{q.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {kind === 'note' ? (
        <>
          <NoteEditor value={text} onChange={setText} draftKey={draft} autoFocus rows={6} onSubmit={save} />
          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-2">
            <input type="checkbox" checked={weak} onChange={(e) => setWeak(e.target.checked)} className="accent-accent" />
            Flag as a weak topic
          </label>
        </>
      ) : (
        <>
          <label className="block">
            <span className="label mb-1 block">What is unclear, and why</span>
            <NoteEditor value={text} onChange={setText} draftKey={draft} autoFocus rows={4} onSubmit={save} placeholder="e.g. I can follow each step of the proof but do not see why the subgroup must be normal here." />
          </label>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
            <div>
              <span className="label mb-1 block">Confidence</span>
              <ConfidencePick value={conf} onChange={setConf} />
            </div>
            <div>
              <span className="label mb-1 block">Review on</span>
              <div className="flex items-center gap-1.5">
                <input type="date" className="input w-36" value={reviewOn} min={t0} onChange={(e) => setReviewOn(e.target.value)} aria-label="Review date" />
                <button type="button" className="chip" onClick={() => setReviewOn(addDays(t0, 1))}>Tomorrow</button>
                <button type="button" className="chip" onClick={() => setReviewOn(addDays(t0, 7))}>In a week</button>
              </div>
            </div>
          </div>
        </>
      )}
      <div className="flex items-center justify-between pt-1">
        <span className="text-2xs text-ink-3">
          <span className="kbd">Ctrl</span> <span className="kbd">Enter</span> saves
        </span>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost" onClick={onDone}>Cancel</button>
          <button type="button" className="btn-primary disabled:opacity-40" disabled={!canSave} onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}

export function ConfidencePick({ value, onChange }: { value?: number; onChange: (v: 1 | 2 | 3 | 4 | 5 | undefined) => void }) {
  return (
    <div className="inline-flex items-center gap-1" role="radiogroup" aria-label="Confidence from 1 (lost) to 5 (sure)">
      {([1, 2, 3, 4, 5] as const).map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          onClick={() => onChange(value === n ? undefined : n)}
          className={`h-7 w-7 rounded-sm border text-xs font-semibold transition-colors ${value === n ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-raised text-ink-2 hover:text-ink'}`}
        >
          {n}
        </button>
      ))}
      <span className="ml-1 text-2xs text-ink-3">1 lost, 5 sure</span>
    </div>
  );
}
