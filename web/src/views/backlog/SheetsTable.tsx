import { useState } from 'react';
import { FileText, Trash2 } from 'lucide-react';
import type { Module, ProblemSheet } from '@core';
import { actions, useAppState } from '../../state/store';
import { openSheet } from '../../state/workspace';
import { formatMin } from '../../lib/format';
import { Checkbox, IconButton, InlineNum, InlineText, SourceBadge } from './shared';

// Fixed control widths: the title takes whatever is left, so the columns line up row to row.
const W = { est: 'w-[72px]', after: 'w-[64px]', due: 'w-[116px]', prog: 'w-[116px]', act: 'w-[56px]' };

export default function SheetsTable({ module: m }: { module: Module }) {
  const sheets = useAppState((s) => s.sheets).filter((x) => x.moduleId === m.id);
  const lecCount = useAppState((s) => s.lectures.filter((l) => l.moduleId === m.id).length);
  const [title, setTitle] = useState('');
  const [est, setEst] = useState(90);
  const [every, setEvery] = useState(3);
  const [genEst, setGenEst] = useState(90);

  const add = () => {
    actions.addSheet({ moduleId: m.id, title: title.trim() || `Sheet ${sheets.length + 1}`, estMin: est });
    setTitle('');
  };
  const generate = () => {
    if (every < 1 || lecCount < 1) return;
    let n = sheets.length;
    for (let after = every; after <= lecCount; after += every) {
      n++;
      actions.addSheet({ moduleId: m.id, title: `Sheet ${n}`, estMin: genEst, afterLecture: after });
    }
  };
  const lectureOptions = Array.from({ length: lecCount }, (_, i) => i + 1);

  return (
    <section className="card lc-cq">
      <header className="flex items-center justify-between px-4 h-11">
        <h2 className="text-sm font-medium text-ink !font-sans">
          Problem sheets <span className="num ml-1 text-ink-3">{sheets.filter((s) => s.done).length}/{sheets.length}</span>
        </h2>
      </header>

      <div className="lc-hdr label items-center gap-2 border-t border-white/[0.06] px-3 py-1.5 sm:px-4" aria-hidden>
        <span className="min-w-[188px] flex-1 pl-9">Title</span>
        <span className={W.est}>Estimate</span>
        <span className={W.after}>After</span>
        <span className={W.due}>Due</span>
        <span className={W.prog}>Progress</span>
        <span className={W.act} />
      </div>

      <ul>
        {sheets.map((s) => (
          <SheetRow key={s.id} s={s} color={m.color} lectureOptions={lectureOptions} />
        ))}
        {sheets.length === 0 && <li className="border-t border-white/[0.06] px-4 py-5 text-sm text-ink-3">No sheets yet. Add one below, or generate a set.</li>}
        <li className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] px-3 py-2 sm:px-4">
          <input
            className="input min-w-[180px] flex-1"
            placeholder="Add a sheet"
            aria-label="New sheet title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
          />
          <InlineNum value={est} min={1} suffix="min" width="w-12" onCommit={setEst} />
          <button className="btn" onClick={add}>
            Add
          </button>
        </li>
      </ul>

      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] px-4 py-3 text-sm text-ink-2">
        <span>Add a sheet every</span>
        <input className="input w-14 text-center num" type="number" min={1} value={every} onChange={(e) => setEvery(Math.max(1, +e.target.value || 1))} aria-label="Every K lectures" />
        <span>lectures, est.</span>
        <input className="input w-16 text-center num" type="number" min={1} value={genEst} onChange={(e) => setGenEst(Math.max(1, +e.target.value || 1))} aria-label="Estimate minutes" />
        <span>min</span>
        <button className="btn ml-1" onClick={generate} disabled={lecCount < every}>
          Generate{lecCount >= every ? ` ${Math.floor(lecCount / every)}` : ''}
        </button>
      </div>
    </section>
  );
}

function SheetRow({ s, color, lectureOptions }: { s: ProblemSheet; color: string; lectureOptions: number[] }) {
  const pct = Math.round((s.done ? 1 : s.progress) * 100);
  const setProgress = (p: number) => {
    if (p >= 100) return actions.setSheetDone(s.id, true);
    // A hand-set progress on a sheet with tracked questions must win over the question-derived value.
    actions.updateSheet(s.id, { progress: p / 100, done: false, ...(s.questions?.length ? { progressOverride: true } : {}) });
  };
  return (
    <li className="group flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-white/[0.06] px-3 py-1.5 hover:bg-raised/60 sm:px-4">
      <div className="flex min-w-[200px] flex-1 items-center gap-1">
        <Checkbox checked={s.done} label={`${s.title} done`} onChange={() => actions.setSheetDone(s.id, !s.done)} />
        <div className="min-w-0 flex-1">
          <InlineText value={s.title} onCommit={(v) => actions.updateSheet(s.id, { title: v })} className={s.done ? '!text-ink-3' : ''} />
        </div>
        {s.source !== 'manual' && <SourceBadge source={s.source} />}
      </div>

      <div className={`${W.est} shrink-0`}>
        <InlineNum value={s.estMin} min={1} suffix="min" width="w-11" onCommit={(v) => actions.updateSheet(s.id, { estMin: v })} />
        {s.actualMin ? <div className="num pl-1.5 text-2xs text-ink-3">{formatMin(s.actualMin)} logged</div> : null}
      </div>
      <div className={`${W.after} shrink-0`}>
        <select
          className="h-8 w-full rounded border border-transparent bg-transparent px-1 text-sm text-ink-2 num hover:border-white/[0.06] focus:border-accent"
          aria-label={`${s.title}: after lecture`}
          title="Not scheduled before this lecture"
          value={s.afterLecture ?? ''}
          onChange={(e) => actions.updateSheet(s.id, { afterLecture: e.target.value ? +e.target.value : undefined })}
        >
          <option value="">Any</option>
          {lectureOptions.map((n) => (
            <option key={n} value={n}>
              #{n}
            </option>
          ))}
        </select>
      </div>
      <div className={`${W.due} shrink-0`}>
        <input
          type="date"
          aria-label={`${s.title}: due date`}
          className="h-8 w-full rounded border border-transparent bg-transparent px-1 text-sm text-ink-2 num hover:border-white/[0.06] focus:border-accent [color-scheme:dark]"
          value={s.dueDate ?? ''}
          onChange={(e) => actions.updateSheet(s.id, { dueDate: e.target.value || undefined })}
        />
      </div>
      <div className={`${W.prog} flex shrink-0 items-center gap-2`}>
        <input
          type="range"
          min={0}
          max={100}
          step={25}
          value={pct}
          onChange={(e) => setProgress(+e.target.value)}
          aria-label={`${s.title}: progress`}
          aria-valuetext={`${pct} percent`}
          className="h-8 w-[68px] min-w-0 cursor-pointer"
          style={{ accentColor: color }}
        />
        <span className="num w-9 text-right text-sm text-ink-2">{pct}%</span>
      </div>
      <div className={`${W.act} flex shrink-0 items-center justify-end`}>
        <IconButton label={`Open ${s.title}`} onClick={() => openSheet(s.id)}>
          <FileText size={14} strokeWidth={1.75} />
        </IconButton>
        <IconButton label={`Delete ${s.title}`} danger onClick={() => actions.removeSheet(s.id)}>
          <Trash2 size={14} strokeWidth={1.75} />
        </IconButton>
      </div>
    </li>
  );
}
