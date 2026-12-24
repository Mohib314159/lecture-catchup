/**
 * "Pick up where you left off": once per launch, the sheet, PDF or lecture you were last on (this
 * device), with one Resume button that opens exactly that. Rules are in state/resume.ts.
 */
import { useEffect, useMemo } from 'react';
import { ArrowRight, Play, X } from 'lucide-react';
import { ModuleDot } from '../../components/ui';
import { useLibrary } from '../../state/library';
import {
  agoLabel,
  closeResumeOffer,
  dismissResume,
  lecturePlace,
  resolveResume,
  resumeCardShown,
  targetHash,
  useResumeLaunch,
  type ResumeTarget,
} from '../../state/resume';
import { useAppState, useExtensionData } from '../../state/store';
import { openLecture, openSheet } from '../../state/workspace';

/**
 * Open a resume target. A lecture opens through the usual study window with its saved position
 * (the overlay resumes there; no extra seek). A sheet opens plainly: the lap engine restores the
 * question and its time, and the PDF reopens on sheet.lastPage.
 */
export function openResumeTarget(t: ResumeTarget) {
  closeResumeOffer();
  if (t.kind === 'lecture') openLecture(t.lectureId);
  else if (t.kind === 'sheet') openSheet(t.sheetId);
  else location.hash = targetHash(t)!;
}

/** This launch's offer, or null. `skip` leaves out a task the page already offers as the next thing. Showing it once uses it up. */
export function useResumeOffer(skip?: { kind: string; refId: string } | null) {
  const launch = useResumeLaunch();
  const sheets = useAppState((s) => s.sheets);
  const lectures = useAppState((s) => s.lectures);
  const ext = useExtensionData();
  const resources = useLibrary();
  const lecture = useMemo(() => lecturePlace(lectures, ext?.watch), [lectures, ext?.watch]);
  const card = useMemo(() => resolveResume({ launch, lecture, sheets, lectures, resources, now: Date.now() }), [launch, lecture, sheets, lectures, resources]);
  const t = card?.target;
  const same = !!t && !!skip && ((t.kind === 'lecture' && skip.kind === 'lecture' && t.lectureId === skip.refId) || (t.kind === 'sheet' && skip.kind === 'sheet' && t.sheetId === skip.refId));

  const visible = !!card && !same;
  useEffect(() => (visible ? resumeCardShown() : undefined), [visible]);
  return visible ? card : null;
}

export function ResumeCard({ className = '' }: { className?: string }) {
  const modules = useAppState((s) => s.modules);
  const card = useResumeOffer();
  if (!card) return null;

  const module = card.moduleId ? modules.find((m) => m.id === card.moduleId) : undefined;
  const isLecture = card.kind === 'lecture';
  return (
    <section aria-label="Pick up where you left off" className={`card flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:gap-6 ${className}`}>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2 text-sm text-ink-3">
          <span className="shrink-0">Pick up where you left off</span>
          {module && (
            <>
              <span aria-hidden>·</span>
              <ModuleDot color={module.color} />
              <span className="truncate">{module.name}</span>
            </>
          )}
          <span aria-hidden>·</span>
          <span className="shrink-0">{agoLabel(card.at, Date.now())}</span>
        </div>
        <div className="num mt-1 truncate text-[17px] font-medium leading-6 text-ink" title={card.title}>
          {card.title}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button type="button" className="btn-primary h-11 gap-2 rounded-lg px-5 text-base" onClick={() => openResumeTarget(card.target)}>
          {isLecture && <Play size={16} strokeWidth={2} className="fill-current" />}
          Resume
          {!isLecture && <ArrowRight size={16} strokeWidth={2} />}
        </button>
        <button
          type="button"
          className="btn-ghost h-11 w-11 justify-center px-0 text-ink-3"
          onClick={() => dismissResume(card.key)}
          aria-label="Dismiss"
          title="Not now"
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
    </section>
  );
}
