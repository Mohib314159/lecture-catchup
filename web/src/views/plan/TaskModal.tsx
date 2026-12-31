/** Details for one planned block, with Mark done and Open recording. */
import { openTask } from '../../state/workspace';
import { Check, ExternalLink, RotateCcw } from 'lucide-react';
import { lectureProgress, type AppState, type ISODate, type PlanTask } from '@core';
import { Modal, ModuleDot, ProgressBar } from '../../components/ui';
import { hue } from '../../components/ui/hue';
import { formatDate, formatMin, pct, relativeDay } from '../../lib/format';
import { isProblemSheet } from '../../lib/sheetWord';
import { Pill } from './controls';
import { partLabel } from './Board';
import type { PartInfo } from './simulate';

interface Props {
  task: PlanTask | null;
  part?: PartInfo;
  state: AppState;
  today: ISODate;
  /** Already finished today. */
  done?: boolean;
  onClose: () => void;
  onDone: (t: PlanTask, whole: boolean) => void;
  onUndo: (t: PlanTask) => void;
}

export function TaskModal({ task, part, state, today, done, onClose, onDone, onUndo }: Props) {
  if (!task) return <Modal open={false} onClose={onClose}>{null}</Modal>;
  const module = state.modules.find((m) => m.id === task.moduleId);
  const lecture = task.kind === 'lecture' ? state.lectures.find((l) => l.id === task.refId) : undefined;
  const sheet = task.kind === 'sheet' ? state.sheets.find((x) => x.id === task.refId) : undefined;
  const pl = partLabel(task, part);
  const progress = lecture ? lectureProgress(lecture) : sheet ? sheet.progress : 0;
  const url = task.url ?? lecture?.url ?? sheet?.url;
  const dateRel = relativeDay(task.date, today);
  const kindLabel = task.kind === 'lecture' ? 'Lecture' : isProblemSheet(task.title, state.modules.find((x) => x.id === task.moduleId)) ? 'Problem sheet' : 'Essay or other work';

  const rows: [string, string][] = [
    ['Planned', `${dateRel === formatDate(task.date, 'short') ? dateRel : `${dateRel}, ${formatDate(task.date, 'short')}`}`],
    ['This block', `${formatMin(task.minutes)}${pl ? ` · ${pl}` : ''}`],
  ];
  if (lecture && module) {
    rows.push(['Recording', `${formatMin(lecture.durationMin)} at 1× · watching at ${module.playbackSpeed}×`]);
  }
  if (sheet) {
    rows.push(['Estimate', formatMin(sheet.estMin)]);
    if (sheet.dueDate) rows.push(['Due', formatDate(sheet.dueDate, 'short')]);
    if (sheet.afterLecture) rows.push(['Needs', `Lectures up to ${sheet.afterLecture}`]);
  }

  return (
    <Modal open onClose={onClose} title={kindLabel} width={440}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="mt-1 h-9 w-[3px] shrink-0 rounded-full" style={{ backgroundColor: hue(module?.color) }} />
        <div className="min-w-0 flex-1">
          <div className="text-lg font-semibold text-ink">{task.title}</div>
          <div className="mt-0.5 flex items-center gap-2 text-sm text-ink-3">
            {module && <ModuleDot color={module.color} />}
            <span className="truncate">{module?.name ?? 'Unknown module'}</span>
            {task.late && !done && <Pill tone="bad">Late</Pill>}
            {done && <span className="shrink-0 text-ink-2">Done today</span>}
          </div>
        </div>
      </div>

      <dl className="mt-5 divide-y divide-line rounded-md border border-line">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 px-3 py-2">
            <dt className="text-sm text-ink-3">{k}</dt>
            <dd className="num text-right text-sm text-ink">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4">
        <div className="flex justify-between text-xs text-ink-3">
          <span>{task.kind === 'lecture' ? 'Watched' : 'Progress'}</span>
          <span className="num">{pct(progress)}</span>
        </div>
        <ProgressBar className="mt-1.5" value={progress} color={module?.color} height={4} label="Progress" />
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
        {task.isPartial && !done && (
          <button type="button" className="btn-ghost" onClick={() => onDone(task, false)}>
            Mark this part done
          </button>
        )}
        {task.kind === 'sheet' ? (
          <button type="button" className="btn" onClick={() => openTask(task)}>
            <ExternalLink size={14} strokeWidth={1.75} />
            Open sheet
          </button>
        ) : url ? (
          <button type="button" className="btn" onClick={() => openTask(task)}>
            <ExternalLink size={14} strokeWidth={1.75} />
            Open recording
          </button>
        ) : (
          <button type="button" className="btn" disabled title="No link saved for this item" style={{ opacity: 0.5, cursor: 'not-allowed' }}>
            <ExternalLink size={14} strokeWidth={1.75} />
            Open recording
          </button>
        )}
        {done ? (
          <button type="button" className="btn" onClick={() => onUndo(task)} autoFocus>
            <RotateCcw size={14} strokeWidth={1.75} />
            Mark not done
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={() => onDone(task, true)} autoFocus>
            <Check size={14} strokeWidth={2} />
            Mark done
          </button>
        )}
      </div>
    </Modal>
  );
}
