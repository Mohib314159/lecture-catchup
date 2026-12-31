import { useMemo, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { weekday, type AppState, type EchoWatchRecord, type ISODate } from '@core';
import { dailySummary, summaryDue } from '@core/summary';
import { formatDate, formatLeft, formatMin, relativeDay } from '../../lib/format';
import { plural } from '../../share/words';
import { mutate } from '../../state/store';

const PLANNED_KEY = (d: ISODate) => `lc:planned:${d}`;
const DISMISSED_KEY = 'lc:summary-shown';

/** Remember what today's plan held, so tomorrow's summary can compare planned with done. */
export function rememberPlanned(date: ISODate, minutes: number) {
  try {
    if (minutes > 0) localStorage.setItem(PLANNED_KEY(date), String(Math.round(minutes)));
  } catch {
    /* storage full or blocked: the summary just leaves out "planned" */
  }
}

function plannedFor(date: ISODate): number | undefined {
  try {
    const v = Number(localStorage.getItem(PLANNED_KEY(date)));
    return Number.isFinite(v) && v > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

function locallyShown(): ISODate | undefined {
  try {
    return localStorage.getItem(DISMISSED_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Which day's summary is due, counting a dismissal kept only in this browser (sample data). */
export function dueSummaryDate(state: AppState, dayDone: boolean): ISODate | null {
  const local = locallyShown();
  const stored = state.summary?.lastShownFor;
  const last = local && (!stored || local > stored) ? local : stored;
  const view = last === stored ? state : { ...state, summary: { ...state.summary, lastShownFor: last } };
  return summaryDue(view, new Date(), { dayDone });
}

function dismiss(date: ISODate, isSample: boolean) {
  try {
    localStorage.setItem(DISMISSED_KEY, date);
  } catch {
    /* ignore */
  }
  // Sample data stays sample data: only a real state records the dismissal.
  if (!isSample) mutate((s) => ({ ...s, summary: { ...s.summary, lastShownFor: date } }));
}

function Fig({ value, label, sub }: { value: string | number; label: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <div className="num text-lg font-semibold text-ink">{value}</div>
      <div className="label mt-0.5 truncate">{label}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-ink-3">{sub}</div>}
    </div>
  );
}

/** End-of-day (or next-morning) summary of what really happened. Celebrates real work, never guilt. */
export function SummaryCard({ state, date, today, watch, onClose }: { state: AppState; date: ISODate; today: ISODate; watch?: Record<string, EchoWatchRecord>; onClose?: () => void }) {
  const s = useMemo(() => dailySummary(state, date, { watch, plannedMin: plannedFor(date) }), [state, date, watch]);
  const lectures = s.lectures.watched.length + s.lectures.marked.length;
  const lectureSub = [s.lectures.watched.length ? `${s.lectures.watched.length} watched` : '', s.lectures.marked.length ? `${s.lectures.marked.length} marked done` : '']
    .filter(Boolean)
    .join(' · ');
  const captures = s.captures.notes + s.captures.bookmarks + s.captures.confusions;
  const studySub = [
    s.videoMin ? `${formatMin(s.videoMin)} video` : '',
    s.plannedMin ? `${formatMin(s.plannedMin)} planned` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const when = relativeDay(date, today);

  const [open, setOpen] = useState(false);

  return (
    <section className="rounded-lg bg-raised/40 px-4 py-3" aria-label={`${when}'s summary`}>
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-ink-2">
          <span className="text-ink-3">{when === 'Today' ? 'Today so far' : `${when}, ${formatDate(date, 'short')}`} · </span>
          {s.headline}
        </p>
        {weekday(date) === 0 && (
          <a href="#/recap" className="btn-ghost h-8 shrink-0 px-2 text-xs">
            Your week
          </a>
        )}
        <button type="button" className="btn-ghost h-8 shrink-0 px-2 text-xs" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <ChevronRight size={14} strokeWidth={1.75} className={`transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
          Details
        </button>
        <button
          type="button"
          className="btn-ghost h-8 w-8 shrink-0 justify-center px-0"
          aria-label="Dismiss summary"
          onClick={() => {
            dismiss(date, !!state.isSample);
            onClose?.();
          }}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>

      {open && (
        <>
      {/* Only what happened: no rows of zeros. */}
      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 empty:hidden sm:grid-cols-4">
        {(s.studyMin > 0 || !!s.videoMin) && (lectures > 0 || s.questions.attempted > 0 || s.sheetsDone.length > 0 || !!s.plannedMin || !!s.videoMin) && <Fig value={formatMin(s.studyMin)} label="Study time" sub={studySub || undefined} />}
        {lectures > 0 && <Fig value={lectures} label={lectures === 1 ? 'Lecture' : 'Lectures'} sub={lectureSub} />}
        {s.questions.attempted > 0 && (
          <Fig
            value={s.questions.solved}
            label="Solved alone"
            sub={`${s.questions.attempted} attempted${s.questions.withHelp ? `, ${s.questions.withHelp} with help` : ''}`}
          />
        )}
        {s.sheetsDone.length > 0 && <Fig value={s.sheetsDone.length} label={s.sheetsDone.length === 1 ? 'Sheet done' : 'Sheets done'} />}
        {captures > 0 && <Fig value={captures} label={captures === 1 ? 'Note saved' : 'Notes saved'} sub={s.captures.bookmarks ? plural(s.captures.bookmarks, 'bookmark') : undefined} />}
      </div>

      <p className="mt-4 pb-1 text-sm text-ink-3">
        {s.remainingMin > 0 ? (
          <>
            <span className="num text-ink-2">{formatLeft(s.remainingMin)}</span> left
            {s.finishDate ? (
              <>
                , finishing <span className="text-ink-2">{formatDate(s.finishDate, 'short')}</span>
                {s.feasible ? '' : ` (target ${formatDate(s.targetDate, 'short')})`}
              </>
            ) : (
              ' (more than the plan can fit yet)'
            )}
            .
            {s.next && (
              <>
                {' '}
                {s.next.date === today ? 'Next' : relativeDay(s.next.date, today)}: <span className="text-ink-2">{s.next.title}</span>
                <span className="num"> ({formatMin(s.next.minutes)})</span>.
              </>
            )}
          </>
        ) : (
          'Everything is done.'
        )}
      </p>
        </>
      )}
    </section>
  );
}
