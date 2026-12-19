import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { today as todayFn } from '@core';
import type { ProblemSheet, SheetQuestion } from '@core';
import { QUESTION_STATUSES, neighbourId, summarize } from '@core/questions';
import TutorPanel from '../../components/tutor/TutorPanel';
import { EmptyState } from '../../components/ui';
import { dialogOpen, isTypingTarget } from '../../lib/keys';
import { toast } from '../../lib/toast';
import { navigate, useRouteParam } from '../../router';
import { questionActions, questionTimer, saveSelectedQuestion, useQuestionTimer } from '../../state/questions';
import { useAppState } from '../../state/store';
import { timer as globalTimer, useTimer } from '../../state/timer';
import { NextSteps } from './NextSteps';
import { PdfPane } from './PdfPane';
import { QuestionDetail } from './QuestionDetail';
import { QuestionList } from './QuestionList';
import { SheetHeader } from './SheetHeader';
import { TimerCard } from './TimerCard';
import { useElementWidth, useFillHeight, useSplitter, useTimerFeeds } from './hooks';
import { STATUS_SHORT, STATUS_TINT, clock } from './labels';

/** Below this width the PDF and the work panel become two tabs instead of two columns. */
const NARROW_PX = 880;

export default function SheetWorkspace() {
  const id = useRouteParam();
  const sheet = useAppState((s) => s.sheets.find((x) => x.id === id));
  if (!sheet) {
    return (
      <div className="mx-auto w-full max-w-[640px] px-6 py-16">
        <EmptyState
          title="That problem sheet does not exist"
          body="It may have been deleted, or the link is out of date."
          action={
            <button type="button" className="btn-primary" onClick={() => navigate('today')}>
              Back to Today
            </button>
          }
        />
      </div>
    );
  }
  return <Workspace key={sheet.id} sheet={sheet} />;
}

let mounted = 0;

function Workspace({ sheet }: { sheet: ProblemSheet }) {
  const module = useAppState((s) => s.modules.find((m) => m.id === sheet.moduleId));
  const snap = useQuestionTimer();
  const global = useTimer();
  const globalRef = useRef(global);
  globalRef.current = global;

  const qs = sheet.questions ?? [];
  const [selLocal, setSelLocal] = useState(sheet.selectedQuestionId);
  useEffect(() => setSelLocal(sheet.selectedQuestionId), [sheet.selectedQuestionId]);
  const selectedId = qs.some((q) => q.id === selLocal) ? selLocal : qs[0]?.id;
  const selected = qs.find((q) => q.id === selectedId);
  const selIndex = qs.findIndex((q) => q.id === selectedId);

  const select = useCallback(
    (qid: string) => {
      setSelLocal(qid);
      saveSelectedQuestion(sheet.id, qid);
    },
    [sheet.id],
  );

  /* ---- timer lifecycle ---- */
  useTimerFeeds();
  useEffect(() => {
    mounted++;
    questionTimer.restore();
    const s = questionTimer.snapshot();
    if (s.running && s.sheetId !== sheet.id) questionTimer.pause();
    return () => {
      mounted--;
      // StrictMode remounts immediately; only pause when the workspace is really gone.
      setTimeout(() => {
        if (mounted === 0 && questionTimer.snapshot().running) {
          questionTimer.pause();
          toast('Question timer paused');
        }
      }, 0);
    };
  }, [sheet.id]);

  const runningHere = snap.running && snap.sheetId === sheet.id;
  const runningId = runningHere ? snap.questionId : null;
  const liveSec = useCallback((q: SheetQuestion) => (q.activeSec || 0) + (runningHere && snap.questionId === q.id ? snap.pendingSec : 0), [runningHere, snap.questionId, snap.pendingSec]);
  const totalSec = qs.reduce((a, q) => a + liveSec(q), 0);

  // A running question timer for a question that was deleted elsewhere.
  useEffect(() => {
    if (runningHere && !qs.some((q) => q.id === snap.questionId)) questionTimer.abandon();
  }, [runningHere, qs, snap.questionId]);

  // The focus timer and the question timer never run for the same sheet at once.
  useEffect(() => {
    if (global.running && global.task?.kind === 'sheet' && global.task.refId === sheet.id && runningHere) {
      globalTimer.discard();
      toast('Focus timer merged into the question timer');
    }
  }, [global.running, global.task, runningHere, sheet.id]);

  const start = useCallback(
    (q: SheetQuestion) => {
      const g = globalRef.current;
      let carry = 0;
      if (g.running && g.task) {
        if (g.task.kind === 'sheet' && g.task.refId === sheet.id) {
          carry = g.elapsedSec;
          globalTimer.discard();
          toast(`Carried ${clock(carry)} from the focus timer into question ${q.label}`);
        } else {
          const mins = globalTimer.stop();
          toast(`Stopped the focus timer on ${g.task.title}${mins ? ` (${mins} min logged)` : ''}`);
        }
      }
      questionTimer.start(sheet.id, q.id, carry);
      if (q.status === 'not-started') questionActions.setStatus(sheet.id, q.id, 'attempting');
    },
    [sheet.id],
  );

  const toggle = useCallback(() => {
    if (!selected) return;
    if (questionTimer.isRunningOn(sheet.id, selected.id)) questionTimer.pause();
    else start(selected);
  }, [selected, sheet.id, start]);

  /* ---- keyboard ---- */
  const [fullscreen, setFullscreen] = useState(false);
  const keyState = useRef({ qs, selectedId, toggle, select, sheetId: sheet.id, fullscreen });
  keyState.current = { qs, selectedId, toggle, select, sheetId: sheet.id, fullscreen };
  useEffect(() => {
    let swallowSpaceUp = false;
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = keyState.current;
      if (e.key === 'Escape' && k.fullscreen && !dialogOpen() && !isTypingTarget(e.target)) {
        setFullscreen(false);
        return;
      }
      if (isTypingTarget(e.target) || dialogOpen()) return;
      if (k.qs.length === 0 || !k.selectedId) return;
      const key = e.key;
      let handled = true;
      if (key === 'j' || key === 'J') k.select(neighbourId(k.qs, k.selectedId, 1) ?? k.selectedId);
      else if (key === 'k' || key === 'K') k.select(neighbourId(k.qs, k.selectedId, -1) ?? k.selectedId);
      else if (/^[1-7]$/.test(key) && !e.shiftKey) questionActions.setStatus(k.sheetId, k.selectedId, QUESTION_STATUSES[Number(key) - 1]);
      else if (key === ' ') {
        if (!e.repeat) k.toggle();
        swallowSpaceUp = true;
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ' && swallowSpaceUp) {
        swallowSpaceUp = false;
        e.preventDefault(); // stops a focused button from also "clicking"
      }
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
    };
  }, []);

  /* ---- layout ---- */
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(rootRef);
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const narrow = width > 0 && width < NARROW_PX;
  const { frac, handleProps } = useSplitter(width);
  const [tab, setTab] = useState<'pdf' | 'work'>('work');

  /* ---- selected PDF text, remembered per question while the page is open ---- */
  const [texts, setTexts] = useState<Record<string, string>>({});
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const onSelectText = useCallback((t: string) => {
    const qid = selectedRef.current;
    if (qid && t.trim()) setTexts((m) => ({ ...m, [qid]: t.trim() }));
  }, []);

  const today = todayFn();
  const summary = useMemo(() => summarize(qs), [qs]);
  const selSec = selected ? liveSec(selected) : 0;
  const globalHere = global.running && global.task?.kind === 'sheet' && global.task.refId === sheet.id && !runningHere;
  const noticeHere = snap.notice && snap.notice.sheetId === sheet.id ? snap.notice : null;
  const noticeQ = noticeHere ? qs.find((q) => q.id === noticeHere.questionId)?.label : undefined;

  const pdf = (
    <PdfPane sheet={sheet} onSelectText={onSelectText} fullscreen={fullscreen} onToggleFullscreen={() => setFullscreen((v) => !v)} />
  );

  const panel = (
    <div className="h-full space-y-6 overflow-y-auto px-5 py-5">
      <SheetHeader sheet={sheet} module={module} today={today} onSelect={select} />

      <TimerCard
        sheet={sheet}
        question={selected}
        running={!!selected && runningId === selected.id}
        questionSec={selSec}
        totalSec={totalSec}
        notice={noticeHere}
        noticeLabel={noticeQ ? `Question ${noticeQ}` : undefined}
        onToggle={toggle}
      />
      {globalHere && (
        <p className="-mt-3 text-xs text-ink-3">
          The focus timer is running for this sheet ({clock(global.elapsedSec)}). Starting a question carries that time over.
        </p>
      )}

      <QuestionList sheet={sheet} selectedId={selectedId} runningId={runningId} liveSec={liveSec} onSelect={select} />

      {selected && <QuestionDetail key={selected.id} sheet={sheet} question={selected} index={selIndex} total={qs.length} />}

      <NextSteps sheet={sheet} questionId={selectedId} onSelect={select} />

      {selected && (
        <div className="empty:hidden">
          <TutorPanel sheet={sheet} question={selected} activeSec={selSec} selectedText={texts[selected.id]} />
        </div>
      )}

      {qs.length > 0 && summary.total > 0 && (
        <p className="pb-2 text-2xs text-ink-4">
          Progress counts solved, solved with help and needs revision. Skipped questions are left out. Stuck and attempting stay open.
        </p>
      )}
    </div>
  );

  const fillH = useFillHeight(rootRef, isMobile ? 64 : 0);
  const heightStyle = { height: fillH ?? 'calc(100dvh - 3.5rem)' };

  if (fullscreen) {
    return (
      <div ref={rootRef} style={heightStyle}>
        <div className="fixed inset-0 z-40 flex flex-col gap-2 bg-canvas p-3">
          <div className="card min-h-0 flex-1 overflow-hidden">{pdf}</div>
          <FullscreenBar
            sheet={sheet}
            question={selected}
            seconds={selSec}
            running={!!selected && runningId === selected.id}
            onToggle={toggle}
            onPrev={() => selectedId && select(neighbourId(qs, selectedId, -1) ?? selectedId)}
            onNext={() => selectedId && select(neighbourId(qs, selectedId, 1) ?? selectedId)}
            onExit={() => setFullscreen(false)}
          />
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} style={heightStyle} className="p-3 md:p-4">
      {narrow ? (
        <div className="flex h-full flex-col gap-3">
          <div role="tablist" className="flex shrink-0 gap-1 self-start rounded-md bg-raised/70 p-0.5">
            {(['work', 'pdf'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`h-7 rounded-sm px-3 text-sm font-medium transition-colors ${tab === t ? 'bg-overlay text-ink' : 'text-ink-3 hover:text-ink-2'}`}
              >
                {t === 'work' ? 'Questions' : 'PDF'}
              </button>
            ))}
          </div>
          <div className="card min-h-0 flex-1 overflow-hidden">{tab === 'pdf' ? pdf : panel}</div>
        </div>
      ) : (
        <div className="flex h-full min-w-0">
          <div className="card min-w-0 overflow-hidden" style={{ width: `${frac * 100}%` }}>
            {pdf}
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize PDF and questions"
            aria-valuenow={Math.round(frac * 100)}
            tabIndex={0}
            className="group flex w-3 shrink-0 cursor-col-resize touch-none items-center justify-center"
            {...handleProps}
          >
            <span className="h-10 w-[3px] rounded-full bg-ink-4 transition-colors group-hover:bg-accent group-focus-visible:bg-accent" />
          </div>
          <div className="card min-w-[340px] flex-1 overflow-hidden">{panel}</div>
        </div>
      )}
    </div>
  );
}

function FullscreenBar(props: {
  sheet: ProblemSheet;
  question?: SheetQuestion;
  seconds: number;
  running: boolean;
  onToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
}) {
  const q = props.question;
  return (
    <div className="card flex h-12 shrink-0 items-center gap-3 px-3">
      <span className="min-w-0 truncate text-sm text-ink-2">{props.sheet.title}</span>
      <div className="mx-auto flex items-center gap-2">
        <button type="button" className="btn-ghost h-8 w-8 justify-center px-0" onClick={props.onPrev} aria-label="Previous question">
          <ChevronLeft size={16} />
        </button>
        {q ? (
          <>
            <span className="num text-sm font-semibold text-ink">Q{q.label}</span>
            <span className="pill" style={{ ['--tint' as string]: STATUS_TINT[q.status] }}>
              {STATUS_SHORT[q.status]}
            </span>
          </>
        ) : (
          <span className="text-sm text-ink-3">No questions yet</span>
        )}
        <button type="button" className="btn-ghost h-8 w-8 justify-center px-0" onClick={props.onNext} aria-label="Next question">
          <ChevronRight size={16} />
        </button>
        <span className="num w-16 text-center font-display text-lg font-bold text-ink">{clock(props.seconds)}</span>
        <button type="button" className={props.running ? 'btn' : 'btn-primary'} onClick={props.onToggle} disabled={!q}>
          {props.running ? <Pause size={14} strokeWidth={2} /> : <Play size={14} strokeWidth={2} fill="currentColor" />}
          {props.running ? 'Pause' : 'Start'}
        </button>
      </div>
      <button type="button" className="btn" onClick={props.onExit}>
        <X size={14} strokeWidth={2} />
        Exit <span className="kbd">Esc</span>
      </button>
    </div>
  );
}
