import type { AppState, NoteTarget } from '@core';
import { ArrowUpRight, BookOpen, FileText, Layers, Play } from 'lucide-react';
import { formatClock } from '../../lib/format';
import { mutate } from '../../state/store';
import { openLecture, openSheet } from '../../state/workspace';
import { navigate } from '../../router';

/** Set the lecture's resume position to `sec`, then open it: the overlay resumes from positionSec where supported. */
export function jumpToLecture(lectureId: string, sec?: number) {
  if (sec !== undefined) {
    mutate((s) => ({ ...s, lectures: s.lectures.map((l) => (l.id === lectureId ? { ...l, positionSec: Math.max(0, Math.floor(sec)) } : l)) }));
  }
  if (sec === undefined) openLecture(lectureId);
  else openLecture(lectureId, Math.max(0, Math.floor(sec)));
}

export function jumpToTarget(t: NoteTarget) {
  switch (t.kind) {
    case 'lecture':
      jumpToLecture(t.id, t.sec);
      break;
    case 'sheet':
      if (t.questionId || t.page) {
        mutate((s) => ({
          ...s,
          sheets: s.sheets.map((x) => (x.id === t.id ? { ...x, ...(t.questionId ? { selectedQuestionId: t.questionId } : {}), ...(t.page ? { lastPage: t.page } : {}) } : x)),
        }));
      }
      openSheet(t.id);
      break;
    case 'resource':
      navigate('library', t.id, t.page ? { page: String(t.page) } : undefined);
      break;
    case 'module':
      navigate('backlog', t.id);
      break;
    default:
      break;
  }
}

type Lite = Pick<AppState, 'modules' | 'lectures' | 'sheets'>;

/** Short human label: 'Lecture 3', 'Sheet 2 · Q1b', 'PDF p.4', 'General'. */
export function targetLabel(s: Lite, t: NoteTarget): string {
  switch (t.kind) {
    case 'lecture': {
      const l = s.lectures.find((x) => x.id === t.id);
      return l ? `L${l.index} ${l.title.replace(/^lecture\s*\d+\s*[:\-–]?\s*/i, '') || l.title}`.trim() : 'Lecture';
    }
    case 'sheet': {
      const sh = s.sheets.find((x) => x.id === t.id);
      const q = t.questionId ? sh?.questions?.find((x) => x.id === t.questionId)?.label : undefined;
      return `${sh?.title ?? 'Sheet'}${q ? ` · Q${q}` : ''}`;
    }
    case 'resource':
      return 'PDF';
    case 'module':
      return s.modules.find((m) => m.id === t.id)?.name ?? 'Module';
    default:
      return 'General';
  }
}

/** The clickable chip for a target; null when there is nowhere to go. */
export function TargetChip({ target, state, className = '' }: { target: NoteTarget; state: Lite; className?: string }) {
  if (target.kind === 'general') return null;
  let text = '';
  let icon = <ArrowUpRight size={12} strokeWidth={1.75} />;
  if (target.kind === 'lecture') {
    text = target.sec !== undefined ? `Lecture at ${formatClock(target.sec)}` : 'Lecture';
    icon = <Play size={11} strokeWidth={2} />;
  } else if (target.kind === 'sheet') {
    const sh = state.sheets.find((x) => x.id === target.id);
    const q = target.questionId ? sh?.questions?.find((x) => x.id === target.questionId)?.label : undefined;
    text = q ? `Question ${q}` : target.page ? `Sheet p.${target.page}` : 'Sheet';
    icon = <Layers size={12} strokeWidth={1.75} />;
  } else if (target.kind === 'resource') {
    text = target.page ? `PDF page ${target.page}` : 'PDF';
    icon = <FileText size={12} strokeWidth={1.75} />;
  } else {
    text = 'Module';
    icon = <BookOpen size={12} strokeWidth={1.75} />;
  }
  return (
    <button
      type="button"
      className={`inline-flex h-6 items-center gap-1 rounded-sm border border-line bg-raised px-2 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink ${className}`}
      onClick={() => jumpToTarget(target)}
      title={target.kind === 'lecture' ? 'Opens the lecture; jumps to this timestamp where supported' : undefined}
    >
      {icon}
      {text}
    </button>
  );
}

