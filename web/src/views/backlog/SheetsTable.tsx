import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { Module, ProblemSheet } from '@core';
import { actions, useAppState } from '../../state/store';
import { openSheet } from '../../state/workspace';
import { formatDate, formatMin } from '../../lib/format';
import { toast } from '../../lib/toast';
import { AddOther, byHand } from './AddWork';
import { Checkbox, keepPlace } from './shared';
import { SheetRowMenu } from './RowActions';

function subtitle(s: ProblemSheet): string {
  const parts: string[] = [];
  if (s.dueDate) parts.push(`Due ${formatDate(s.dueDate, 'short')}`);
  parts.push(formatMin(s.estMin));
  const pct = Math.round((s.done ? 1 : s.progress) * 100);
  if (pct > 0 && !s.done) parts.push(`${pct}% done`);
  return parts.join(' · ');
}

export default function SheetsTable({ module: m }: { module: Module }) {
  const sheets = useAppState((s) => s.sheets).filter((x) => x.moduleId === m.id);
  const [adding, setAdding] = useState(false);
  // Nothing else can fill this in for a module that was typed in, and not every subject has problem sheets.
  const own = byHand(m) && m.moodleCourseId === undefined;
  if (sheets.length === 0 && !own) return null;
  const todo = sheets.filter((s) => !s.done);
  const done = sheets.filter((s) => s.done);

  const toggle = (s: ProblemSheet) => {
    keepPlace(document.activeElement);
    actions.setSheetDone(s.id, !s.done);
    toast(`${s.title} ${s.done ? 'is back on the list' : 'done'}`, {
      label: 'Undo',
      run: () => actions.updateSheet(s.id, { done: s.done, doneAt: s.doneAt, progress: s.progress }),
    });
  };

  const row = (s: ProblemSheet) => (
    <li
      key={s.id}
      onClick={() => openSheet(s.id)}
      className="group relative flex min-h-[64px] cursor-pointer items-center gap-3 border-t border-line/70 px-3 py-2 transition-colors duration-150 hover:bg-raised/60 sm:px-4"
    >
      <div onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={s.done} label={`${s.title} done`} onChange={() => toggle(s)} />
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          openSheet(s.id);
        }}
        className="min-w-0 flex-1 rounded text-left"
        aria-label={`Open ${s.title}`}
      >
        <span className={`block truncate text-[15px] ${s.done ? 'text-ink-3' : 'text-ink'}`}>{s.title}</span>
        <span className="num mt-0.5 block truncate text-xs text-ink-3">{subtitle(s)}</span>
      </button>
      <SheetRowMenu sheet={s} onToggle={() => toggle(s)} />
    </li>
  );

  return (
    <section className="card">
      <header className="flex items-center gap-3 px-3 py-3 sm:px-4">
        <h2 className="text-sm font-medium text-ink !font-sans">
          {own ? 'Sheets, essays and reading' : 'Problem sheets'}
          {sheets.length > 0 && <span className="num ml-2 text-ink-3">{done.length}/{sheets.length}</span>}
        </h2>
        {own && (
          <button type="button" className="btn-ghost ml-auto" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
            <Plus size={14} strokeWidth={1.75} /> Add one
          </button>
        )}
      </header>
      {own && adding && (
        <div className="border-t border-line/70 px-3 py-3 sm:px-4">
          <AddOther moduleId={m.id} autoFocus onAdded={() => setAdding(false)} />
        </div>
      )}
      {sheets.length > 0 && (
        <ul>
          {todo.map(row)}
          {done.map(row)}
        </ul>
      )}
    </section>
  );
}
