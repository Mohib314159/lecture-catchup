/**
 * Optional fallback controls for when automatic discovery missed something. Lives inside the
 * Module settings disclosure, never in the ordinary flow.
 */
import { useState } from 'react';
import { actions, useAppState } from '../../state/store';
import { InlineNum } from './shared';

export default function ManualTools({ moduleId }: { moduleId: string }) {
  const have = useAppState((s) => s.lectures.filter((l) => l.moduleId === moduleId).length);
  const sheetCount = useAppState((s) => s.sheets.filter((x) => x.moduleId === moduleId).length);
  const [n, setN] = useState(1);
  const [dur, setDur] = useState(60);
  const [title, setTitle] = useState('');
  const [est, setEst] = useState(90);

  const addSheet = () => {
    actions.addSheet({ moduleId, title: title.trim() || `Sheet ${sheetCount + 1}`, estMin: est });
    setTitle('');
  };

  return (
    <div className="space-y-3 text-sm text-ink-2">
      <p className="text-xs text-ink-3">For anything Catch-up did not find by itself. {have} {have === 1 ? 'lecture' : 'lectures'} here now.</p>
      <div className="flex flex-wrap items-center gap-2">
        <span>Add</span>
        <input className="input w-20 num" type="number" min={1} value={n} onChange={(e) => setN(Math.max(1, Math.floor(+e.target.value || 1)))} aria-label="Number of lectures to add" />
        <span>lectures of</span>
        <InlineNum value={dur} min={1} suffix="min" width="w-12" onCommit={setDur} />
        <button className="btn" onClick={() => actions.addLectures(moduleId, n, dur)}>
          Add lectures
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input min-w-[180px] flex-1"
          placeholder="Sheet title"
          aria-label="New sheet title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addSheet()}
        />
        <InlineNum value={est} min={1} suffix="min" width="w-12" onCommit={setEst} />
        <button className="btn" onClick={addSheet}>
          Add sheet
        </button>
      </div>
    </div>
  );
}
