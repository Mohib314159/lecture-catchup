import { useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type { Module } from '@core';
import { actions, useAppState } from '../../state/store';
import { Segmented } from '../../components/ui';
import { formatMin } from '../../lib/format';
import { Checkbox, InlineNum, InlineText, SourceBadge } from './shared';

const PROGRESS = [0, 0.25, 0.5, 0.75, 1];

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
    <section className="card">
      <header className="flex items-center justify-between px-4 h-11 border-b border-line">
        <div className="text-sm text-ink">
          Problem sheets <span className="text-ink-3 num ml-1">{sheets.filter((s) => s.done).length}/{sheets.length}</span>
        </div>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]">
          <thead>
            <tr className="text-left">
              <th className="label font-medium pl-4 h-8 min-w-[220px]">Title</th>
              <th className="label font-medium w-28">Estimate</th>
              <th className="label font-medium w-24">After lecture</th>
              <th className="label font-medium w-36">Due</th>
              <th className="label font-medium">Progress</th>
              <th className="label font-medium w-20">Source</th>
              <th className="label font-medium w-10">Done</th>
              <th className="w-12 pr-3" />
            </tr>
          </thead>
          <tbody>
            {sheets.map((s) => (
              <tr key={s.id} className="group h-9 border-t border-line hover:bg-raised/60">
                <td className="pl-4 pr-2">
                  <InlineText value={s.title} onCommit={(v) => actions.updateSheet(s.id, { title: v })} className={s.done ? '!text-ink-3' : ''} />
                </td>
                <td>
                  <div className="flex items-center">
                    <InlineNum value={s.estMin} min={1} suffix="min" width="w-12" onCommit={(v) => actions.updateSheet(s.id, { estMin: v })} />
                  </div>
                  {s.actualMin ? <div className="text-2xs text-ink-3 num pl-1.5">{formatMin(s.actualMin)} logged</div> : null}
                </td>
                <td>
                  <select
                    className="bg-transparent border border-transparent hover:border-line rounded h-7 text-sm num text-ink-2 px-1"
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
                </td>
                <td>
                  <input
                    type="date"
                    className="bg-transparent border border-transparent hover:border-line rounded h-7 text-sm text-ink-2 px-1 num [color-scheme:dark]"
                    value={s.dueDate ?? ''}
                    onChange={(e) => actions.updateSheet(s.id, { dueDate: e.target.value || undefined })}
                  />
                </td>
                <td>
                  <Segmented
                    options={PROGRESS.map((p) => ({ value: String(p), label: `${p * 100}%` }))}
                    value={String(s.done ? 1 : PROGRESS.reduce((a, p) => (Math.abs(p - s.progress) < Math.abs(a - s.progress) ? p : a), 0))}
                    onChange={(v) => (v === '1' ? actions.setSheetDone(s.id, true) : actions.updateSheet(s.id, { progress: +v, done: false }))}
                  />
                </td>
                <td>
                  <SourceBadge source={s.source} />
                </td>
                <td>
                  <Checkbox checked={s.done} label={`${s.title} done`} onChange={() => actions.setSheetDone(s.id, !s.done)} />
                </td>
                <td className="pr-3">
                  <div className="flex items-center justify-end gap-1">
                    {s.url && (
                      <a href={s.url} target="_blank" rel="noreferrer" className="text-ink-3 hover:text-ink" aria-label="Open sheet">
                        <ExternalLink size={14} strokeWidth={1.75} />
                      </a>
                    )}
                    <button aria-label="Delete sheet" className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-ink-3 hover:text-bad" onClick={() => actions.removeSheet(s.id)}>
                      <X size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            <tr className="border-t border-line h-10">
              <td className="pl-4 pr-2">
                <input
                  className="input w-full"
                  placeholder="+ Add a sheet"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && add()}
                />
              </td>
              <td>
                <InlineNum value={est} min={1} suffix="min" width="w-12" onCommit={setEst} />
              </td>
              <td colSpan={6}>
                <button className="btn" onClick={add}>
                  Add
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="px-4 py-3 border-t border-line flex flex-wrap items-center gap-2 text-sm text-ink-2">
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
