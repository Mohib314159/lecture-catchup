import { useRef } from 'react';
import { CheckCheck, ExternalLink, X } from 'lucide-react';
import type { Module } from '@core';
import { actions, useAppState } from '../../state/store';
import { ProgressBar } from '../../components/ui';
import { Checkbox, InlineNum, InlineText, SourceBadge } from './shared';

export default function LecturesTable({ module: m }: { module: Module }) {
  const all = useAppState((s) => s.lectures);
  const rows = all.filter((l) => l.moduleId === m.id).sort((a, b) => a.index - b.index);
  const lastClicked = useRef<number | null>(null);

  const toggle = (idx: number, e: React.MouseEvent) => {
    const l = rows[idx];
    if (e.shiftKey) {
      // Shift-click ticks everything up to this row.
      actions.setLecturesDoneUpTo(m.id, l.index);
      return;
    }
    lastClicked.current = idx;
    actions.setLectureDone(l.id, !l.done);
  };

  return (
    <section className="card">
      <header className="flex items-center justify-between px-4 h-11 border-b border-line">
        <div className="text-sm text-ink">
          Lectures <span className="text-ink-3 num ml-1">{rows.filter((l) => l.done).length}/{rows.length}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-ink-3 hidden sm:inline">Shift-click a box to tick all up to it</span>
          {(
            <button className="btn-ghost" onClick={() => actions.addLectures(m.id, 1, rows[rows.length - 1]?.durationMin ?? 60)}>
              + Lecture
            </button>
          )}
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-sm text-ink-3">No lectures yet. Use quick setup above, or link an Echo360 course below.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="text-left text-ink-3">
                <th className="label font-medium pl-4 w-10 h-8">#</th>
                <th className="label font-medium">Title</th>
                <th className="label font-medium w-24">Minutes</th>
                <th className="label font-medium w-28">Watched</th>
                <th className="label font-medium w-20">Source</th>
                <th className="label font-medium w-10">Done</th>
                <th className="w-16 pr-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((l, i) => (
                <tr key={l.id} className="group h-9 border-t border-line hover:bg-raised/60">
                  <td className="pl-4 text-ink-3 num">{l.index}</td>
                  <td className={l.done ? 'text-ink-3' : ''}>
                    <InlineText value={l.title} onCommit={(v) => actions.updateLecture(l.id, { title: v })} className={l.done ? '!text-ink-3' : ''} />
                  </td>
                  <td>
                    <InlineNum value={l.durationMin} min={1} onCommit={(v) => actions.updateLecture(l.id, { durationMin: v })} />
                  </td>
                  <td>
                    {l.watchedFraction > 0 && !l.done ? (
                      <div className="flex items-center gap-2">
                        <ProgressBar value={l.watchedFraction} color={m.color} height={3} className="w-14" />
                        <span className="text-xs text-ink-3 num">{Math.round(l.watchedFraction * 100)}%</span>
                      </div>
                    ) : (
                      <span className="text-xs text-ink-4">{l.done ? '100%' : '–'}</span>
                    )}
                  </td>
                  <td>
                    <SourceBadge source={l.source} />
                  </td>
                  <td>
                    <Checkbox checked={l.done} label={`Lecture ${l.index} done`} onChange={(e) => toggle(i, e)} />
                  </td>
                  <td className="pr-3">
                    <div className="flex items-center justify-end gap-1">
                      {l.url && (
                        <a href={l.url} target="_blank" rel="noreferrer" className="text-ink-3 hover:text-ink" aria-label="Open recording">
                          <ExternalLink size={14} strokeWidth={1.75} />
                        </a>
                      )}
                      {!l.done && (
                        <button
                          title="Mark all up to here done"
                          aria-label="Mark all up to here done"
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-ink-3 hover:text-ink"
                          onClick={() => actions.setLecturesDoneUpTo(m.id, l.index)}
                        >
                          <CheckCheck size={14} strokeWidth={1.75} />
                        </button>
                      )}
                      <button
                        aria-label="Delete lecture"
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-ink-3 hover:text-bad"
                        onClick={() => actions.removeLecture(l.id)}
                      >
                        <X size={14} strokeWidth={1.75} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
