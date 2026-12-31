/**
 * Typing in a module's lectures and other work. With no site connected this is the only way in, so it sits where the
 * lists are empty and not only under Module settings.
 */
import { useState } from 'react';
import { STORE_EDITION, type Module } from '@core';
import { actions } from '../../state/store';

/** Nothing else will fill this module in: it was typed in, or its recordings are not linked. */
export const byHand = (m: Pick<Module, 'echoSectionId' | 'moodleCourseId'>, store = STORE_EDITION): boolean =>
  !m.echoSectionId && (store || m.moodleCourseId === undefined);

export const MAX_LECTURES = 300;
/** What was typed as a whole number from 0 to `max`; anything else counts as nothing. */
export const typed = (v: string, max: number): number => Math.min(max, Math.max(0, Math.floor(Number(v)) || 0));

export function AddLectures({ moduleId, label, autoFocus, onAdded }: { moduleId: string; label?: string; autoFocus?: boolean; onAdded?: () => void }) {
  const [n, setN] = useState('');
  const [min, setMin] = useState('60');
  const count = typed(n, MAX_LECTURES);
  const each = typed(min, 600);
  return (
    <form
      className="flex flex-wrap items-center gap-2 text-sm text-ink-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!count || !each) return;
        actions.addLectures(moduleId, count, each);
        setN('');
        onAdded?.();
      }}
    >
      <input className="input num w-20" type="number" min={1} max={MAX_LECTURES} autoFocus={autoFocus} placeholder="20" value={n} onChange={(e) => setN(e.target.value)} aria-label={label ? `Lectures in ${label}` : 'How many lectures'} />
      <span>lectures of</span>
      <input className="input num w-20" type="number" min={1} max={600} value={min} onChange={(e) => setMin(e.target.value)} aria-label={label ? `Minutes each in ${label}` : 'Minutes each'} />
      <span>min</span>
      <button type="submit" className="btn" disabled={!count || !each}>
        Add lectures
      </button>
    </form>
  );
}

export function AddOther({ moduleId, autoFocus, onAdded }: { moduleId: string; autoFocus?: boolean; onAdded?: () => void }) {
  const [title, setTitle] = useState('');
  const [min, setMin] = useState('90');
  const [due, setDue] = useState('');
  const each = typed(min, 6000);
  return (
    <form
      className="flex flex-wrap items-center gap-2 text-sm text-ink-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim() || !each) return;
        actions.addSheet({ moduleId, title: title.trim(), estMin: each, ...(due ? { dueDate: due } : {}) });
        setTitle('');
        setDue('');
        onAdded?.();
      }}
    >
      <input className="input min-w-[180px] flex-1" autoFocus={autoFocus} placeholder="Essay, reading or worksheet" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="What it is" />
      <span className="flex items-center gap-2">
        <input className="input num w-20" type="number" min={1} max={6000} value={min} onChange={(e) => setMin(e.target.value)} aria-label="About how many minutes" />
        min
      </span>
      <label className="flex items-center gap-2">
        Due
        <input className="input num" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date, if it has one" />
      </label>
      <button type="submit" className="btn" disabled={!title.trim() || !each}>
        Add it
      </button>
    </form>
  );
}
