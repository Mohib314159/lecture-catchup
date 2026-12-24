import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, MessageCircle, Pause, PenLine, Play, SkipForward, X } from 'lucide-react';
import { today as todayFn } from '@core';
import type { ProblemSheet, SheetQuestion } from '@core';
import { isFresh, openLapSec, runSummary } from '@core/questions';
import { useSessionBarSpace } from '../../components/session';
import { EmptyState } from '../../components/ui';
import { dialogOpen, isTypingTarget } from '../../lib/keys';
import { toast } from '../../lib/toast';
import { useRouteParam, useRouteQuery } from '../../router';
import { detectSheetQuestions, lapTimer, markSolutionsRevealed, parentNumber, setSubquestionTiming, subquestionTiming, useLapTimer, type DetectResult } from '../../state/questions';
import { openAssistant, setQuestionText } from '../../state/assistant';
import { leaveSheet, noteSheet } from '../../state/resume';
import { getSession, session } from '../../state/session';
import { leaveSheetScreen, sheetOrigin, useViewState } from '../../state/viewState';
import { useAppState } from '../../state/store';
import { LapCard } from './LapCard';
import { PdfPane } from './PdfPane';
import { QuestionDetail } from './QuestionDetail';
import { QuestionList, QuestionSetup } from './QuestionList';
import { SheetHeader } from './SheetHeader';
import { SheetSummary } from './SheetSummary';
import { SolutionsOffer } from './Solutions';
import { useAutoDetect, useElementWidth, useFillHeight, useSolutionMatch, useSplitter } from './hooks';
import { clock } from './labels';
import { TITLES } from '../../components/shell/nav';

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
          action={<BackButton className="btn-primary h-10" />}
        />
      </div>
    );
  }
  return <Workspace key={sheet.id} sheet={sheet} />;
}

/** Back to the screen the sheet was opened from, as it was left. */
function BackButton({ className = 'btn-ghost h-9' }: { className?: string }) {
  const route = sheetOrigin() as keyof typeof TITLES;
  const label = `Back to ${TITLES[route] ?? 'Today'}`;
  return (
    <button type="button" className={`shrink-0 ${className}`} onClick={leaveSheetScreen} title={`${label} (Alt+Left)`}>
      <ArrowLeft size={16} strokeWidth={1.75} />
      {label}
    </button>
  );
}

/** Open workspaces per sheet (StrictMode mounts twice; moving sheet to sheet overlaps). */
const mounted = new Map<string, number>();

function detectMessage(r: DetectResult): string {
  if (r.status === 'done') return `Found ${r.count} question${r.count === 1 ? '' : 's'}${r.kept ? `, kept ${r.kept} of yours` : ''}`;
  if (r.status === 'none-found') return 'No numbered questions found in this PDF';
  if (r.status === 'unavailable') return 'The PDF is not saved on this computer yet';
  if (r.status === 'no-pdf') return 'Link the sheet PDF first';
  return 'Nothing to change';
}

/** Pause/resume through the study session when it is on this sheet, so both stay in step. */
function pauseSheet(sheetId: string) {
  const s = getSession();
  if (s.phase === 'running' && s.current?.kind === 'sheet' && s.current.refId === sheetId) session.pause();
  else lapTimer.pause(sheetId, 'user');
}
function resumeSheet(sheetId: string) {
  const s = getSession();
  if ((s.phase === 'paused' || s.phase === 'break') && s.current?.kind === 'sheet' && s.current.refId === sheetId) session.resume();
  lapTimer.resume(sheetId);
}

function Workspace({ sheet }: { sheet: ProblemSheet }) {
  const module = useAppState((s) => s.modules.find((m) => m.id === sheet.moduleId));
  const snap = useLapTimer();
  const run = snap.sheets[sheet.id];
  const running = snap.running?.sheetId === sheet.id ? snap.running : null;
  const qs = sheet.questions ?? [];
  const current = qs.find((q) => q.id === run?.questionId);
  const currentIndex = qs.findIndex((q) => q.id === current?.id);
  const liveSec = useCallback((q: SheetQuestion) => (q.activeSec || 0) + (running?.questionId === q.id ? running.segSec : 0), [running]);
  const lapSec = current ? openLapSec(current) + (running?.questionId === current.id ? running.segSec : 0) : 0;
  const totalSec = qs.reduce((a, q) => a + liveSec(q), 0);
  const done = qs.length > 0 && !current;

  /* ---- detection, then the lap timer starts on its own ---- */
  const detect = useAutoDetect(sheet);
  const hasFresh = qs.some((q) => isFresh(q.status));
  const needsStart = qs.length > 0 && !current && hasFresh;
  // Leaving the workspace pauses (StrictMode remounts immediately, so wait a tick).
  useEffect(() => {
    const id = sheet.id;
    mounted.set(id, (mounted.get(id) ?? 0) + 1);
    return () => {
      mounted.set(id, (mounted.get(id) ?? 1) - 1);
      setTimeout(() => {
        if (!mounted.get(id)) lapTimer.leave(id);
      }, 0);
    };
  }, [sheet.id]);

  /* ---- this device's last place (Today offers it after a restart); the lap engine keeps the time ---- */
  const settled = qs.length === 0 || !!run;
  useEffect(() => {
    if (settled) noteSheet(sheet.id, { questionId: current?.id, finished: done });
  }, [sheet.id, settled, current?.id, done]);
  useEffect(() => {
    const id = sheet.id;
    return () => leaveSheet(id);
  }, [sheet.id]);

  /* ---- PDF: jump to the question's page when the question changes ---- */
  const [jump, setJump] = useState<{ page: number; seq: number }>();
  const lastPageQ = useRef<{ id?: string; page?: number }>({ id: current?.id, page: current?.page });
  useEffect(() => {
    const prev = lastPageQ.current;
    lastPageQ.current = { id: current?.id, page: current?.page };
    if (!current?.page || prev.id === current.id || prev.id === undefined) return;
    if (prev.page !== current.page) setJump((j) => ({ page: current.page!, seq: (j?.seq ?? 0) + 1 }));
  }, [current?.id, current?.page]);

  const revisit = useCallback(
    (qid: string) => {
      lapTimer.revisit(sheet.id, qid);
      const q = (sheet.questions ?? []).find((x) => x.id === qid);
      if (q?.page) setJump((j) => ({ page: q.page!, seq: (j?.seq ?? 0) + 1 }));
    },
    [sheet.id, sheet.questions],
  );

  /* ---- start on its own; ?q=<questionId> (from Revisit) starts that question instead ---- */
  const wanted = useRouteQuery().get('q');
  useEffect(() => {
    if (detect.pending) return;
    const q = wanted ? (sheet.questions ?? []).find((x) => x.id === wanted) : undefined;
    if (wanted && location.hash.startsWith('#/sheet/')) history.replaceState(history.state, '', `#/sheet/${encodeURIComponent(sheet.id)}`); // used once
    if (q && q.status !== 'solved' && q.status !== 'solved-with-help') revisit(q.id);
    else lapTimer.open(sheet.id);
  }, [detect.pending, needsStart, sheet.id, wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- solutions ---- */
  const match = useSolutionMatch(sheet);
  const [pdfView, setPdfView] = useViewState<'sheet' | 'solutions'>(`sheet.view:${sheet.id}`, 'sheet');
  const revealed = !!sheet.solutionRevealedAt && !!match.item;
  const [tab, setTab] = useViewState<'pdf' | 'work'>(`sheet.tab:${sheet.id}`, 'work');
  // The question the solutions are positioned at. They never move on their own.
  const [solutionAt, setSolutionAt] = useViewState<string | null>(`sheet.solq:${sheet.id}`, null);
  const questionNumber = current ? parentNumber(current) : undefined;
  const reveal = () => {
    markSolutionsRevealed(sheet.id);
    setSolutionAt(questionNumber ?? null);
    setPdfView('solutions');
    setTab('pdf');
  };
  const summary = runSummary(qs);
  const solutionsOffer =
    match.item && !revealed ? <SolutionsOffer sheet={sheet} match={match} mode="offer" onReveal={reveal} /> : null;

  /* ---- keyboard ---- */
  const [fullscreen, setFullscreen] = useState(false);
  const keyState = useRef({ sheetId: sheet.id, current, running: !!running, fullscreen, rateQ: run?.lastPress?.questionId, rateAt: run?.lastPress?.at });
  keyState.current = { sheetId: sheet.id, current, running: !!running, fullscreen, rateQ: run?.lastPress?.questionId, rateAt: run?.lastPress?.at };
  useEffect(() => {
    let swallowSpaceUp = false;
    const down = (e: KeyboardEvent) => {
      const k = keyState.current;
      if (e.key === 'Escape' && k.fullscreen && !dialogOpen() && !isTypingTarget(e.target)) {
        setFullscreen(false);
        return;
      }
      if (isTypingTarget(e.target) || dialogOpen()) return;
      // The browser's own back, handled here so a sheet opened directly also lands on Today.
      if (e.altKey) {
        if (e.key === 'ArrowLeft' && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) leaveSheetScreen();
        }
        return;
      }
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === 'z' && !e.shiftKey) {
        if (lapTimer.undo(k.sheetId)) e.preventDefault();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.repeat) {
        if (e.key === ' ' && k.current) e.preventDefault();
        return;
      }
      let handled = true;
      if (key === 'u') lapTimer.undo(k.sheetId);
      else if (!k.current) handled = false;
      else if (key === 's') lapTimer.press(k.sheetId, 'solved');
      else if (key === 'a') lapTimer.press(k.sheetId, 'attempted');
      else if (key === 'k') lapTimer.press(k.sheetId, 'skipped');
      else if (e.key === ' ') {
        if (k.running) pauseSheet(k.sheetId);
        else resumeSheet(k.sheetId);
        swallowSpaceUp = true;
      } else if (/^[1-5]$/.test(e.key) && k.rateQ && k.rateAt && Date.now() - k.rateAt < 20_000) {
        lapTimer.rate(k.sheetId, k.rateQ, Number(e.key) as 1 | 2 | 3 | 4 | 5);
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

  /* ---- selected PDF text goes to the assistant as the current question's statement ---- */
  const currentRef = useRef(current?.id);
  currentRef.current = current?.id;
  const onSelectText = useCallback((t: string) => {
    const qid = currentRef.current;
    if (qid && t.trim()) setQuestionText(qid, t.trim());
  }, []);

  const today = todayFn();
  const [subq, setSubq] = useState(subquestionTiming);
  const detectAgain = (force = true) =>
    void detectSheetQuestions(sheet.id, { force }).then((r) => toast(detectMessage(r)));

  const pdf = (
    <PdfPane
      sheet={sheet}
      onSelectText={onSelectText}
      fullscreen={fullscreen}
      onToggleFullscreen={() => setFullscreen((v) => !v)}
      goTo={jump}
      solution={
        revealed && match.item
          ? { resourceId: match.item.id, title: match.item.title, at: solutionAt ?? undefined, current: questionNumber, onAt: setSolutionAt }
          : undefined
      }
      view={revealed ? pdfView : 'sheet'}
      onView={setPdfView}
    />
  );

  const panel = (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[620px] space-y-6 px-6 py-6">
        <SheetHeader sheet={sheet} module={module} today={today} liveSec={totalSec} />

        {detect.stale && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-2" role="status">
            <span>This sheet changed on Moodle.</span>
            <button type="button" className="btn h-9" onClick={() => detectAgain(true)}>
              Update the question list
            </button>
          </div>
        )}

        {qs.length === 0 ? (
          <QuestionSetup sheet={sheet} detecting={detect.working} last={detect.last} onDetect={() => detectAgain(true)} />
        ) : current ? (
          <LapCard
            sheet={sheet}
            run={run}
            question={current}
            running={!!running}
            lapSec={lapSec}
            onPause={() => pauseSheet(sheet.id)}
            onResume={() => resumeSheet(sheet.id)}
            solutionsOffer={solutionsOffer}
          />
        ) : (
          <SheetSummary
            sheet={sheet}
            onRevisit={revisit}
            solutions={
              revealed ? null : (
                <SolutionsOffer sheet={sheet} match={match} mode={summary.allAttempted ? 'offer' : 'quiet'} onReveal={reveal} />
              )
            }
          />
        )}

        {qs.length > 0 && <QuestionList sheet={sheet} currentId={current?.id} running={!!running} liveSec={liveSec} onRevisit={revisit} />}

        {current && <QuestionDetail key={current.id} sheet={sheet} question={current} index={currentIndex} total={qs.length} totalSec={liveSec(current)} />}

        {current && (
          <button type="button" className="btn-ghost -ml-2.5 h-9 text-ink-3" onClick={() => openAssistant({ action: 'hint', questionId: current.id })} title="Open the assistant with a hint for this question">
            <MessageCircle size={16} strokeWidth={1.75} />
            Ask ChatGPT
          </button>
        )}

        {qs.length > 0 && (
          <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/70 pt-4 text-sm text-ink-3 empty:hidden">
            {!done && !revealed && summary.allAttempted && run?.lastPress?.outcome !== 'attempted' && solutionsOffer}
            {!done && !revealed && !summary.allAttempted && run?.lastPress?.outcome !== 'attempted' && match.item && <SolutionsOffer sheet={sheet} match={match} mode="quiet" onReveal={reveal} />}
            {revealed && (
              <button type="button" className="min-h-9 hover:text-ink-2" onClick={() => (setPdfView('solutions'), setTab('pdf'))}>
                Solutions are open in the PDF pane
              </button>
            )}
            {sheet.resourceId && (
              <button type="button" className="min-h-9 hover:text-ink-2" onClick={() => detectAgain(true)} title="Read the questions from the PDF again. Questions you have worked on are kept.">
                Detect questions again
              </button>
            )}
            {sheet.questionsDetectedFrom && sheet.questionsDetectedFrom.count > 0 && (
              <label className="flex min-h-9 cursor-pointer items-center gap-2 hover:text-ink-2">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={subq}
                  onChange={(e) => {
                    setSubq(e.target.checked);
                    void setSubquestionTiming(sheet.id, e.target.checked).then((r) => toast(detectMessage(r)));
                  }}
                />
                Time subquestions separately
              </label>
            )}
          </footer>
        )}
      </div>
    </div>
  );

  const barSpace = useSessionBarSpace();
  const fillH = useFillHeight(rootRef, (isMobile ? 64 : 0) + barSpace);
  const heightStyle = { height: fillH ?? 'calc(100dvh - var(--lc-head, 3.5rem))' };

  if (fullscreen) {
    return (
      <div ref={rootRef} style={heightStyle}>
        <div className="fixed inset-0 z-40 flex flex-col gap-2 bg-canvas p-3">
          <div className="card min-h-0 flex-1 overflow-hidden">{pdf}</div>
          <FullscreenBar sheet={sheet} question={current} seconds={lapSec} running={!!running} onExit={() => setFullscreen(false)} />
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} style={heightStyle} className="flex flex-col gap-2 p-3 md:px-4 md:pb-4 md:pt-2">
      <div className="flex shrink-0 items-center">
        <BackButton className="btn-ghost -ml-2 h-9" />
      </div>
      <div className="min-h-0 flex-1">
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
                className={`h-9 rounded-sm px-4 text-sm font-medium transition-colors ${tab === t ? 'bg-overlay text-ink' : 'text-ink-3 hover:text-ink-2'}`}
              >
                {t === 'work' ? (current ? `${current.label} · ${clock(lapSec)}` : 'Questions') : 'PDF'}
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
          <div className="card min-w-[360px] flex-1 overflow-hidden">{panel}</div>
        </div>
      )}
      </div>
    </div>
  );
}

/** Full-screen PDF: the lap controls stay one press away. */
function FullscreenBar(props: { sheet: ProblemSheet; question?: SheetQuestion; seconds: number; running: boolean; onExit: () => void }) {
  const q = props.question;
  const id = props.sheet.id;
  return (
    <div className="card flex h-14 shrink-0 items-center gap-3 px-3">
      <BackButton className="btn-ghost h-10" />
      <span className="hidden min-w-0 truncate text-sm text-ink-3 xl:inline">{props.sheet.title}</span>
      <div className="mx-auto flex items-center gap-2">
        {q ? (
          <>
            <span className="num text-[15px] font-semibold text-ink">{q.label}</span>
            <span className={`num w-20 text-center font-display text-2xl font-bold ${props.running ? 'text-ink' : 'text-ink-3'}`}>{clock(props.seconds)}</span>
            <button type="button" className="btn h-10" onClick={() => (props.running ? pauseSheet(id) : resumeSheet(id))} aria-label={props.running ? 'Pause' : 'Resume'}>
              {props.running ? <Pause size={16} strokeWidth={2} /> : <Play size={16} strokeWidth={2} fill="currentColor" />}
            </button>
            <button type="button" className="btn h-10" onClick={() => lapTimer.press(id, 'solved')} title="Solved (S)">
              <Check size={16} strokeWidth={2.25} className="text-good" />
              Solved
            </button>
            <button type="button" className="btn h-10" onClick={() => lapTimer.press(id, 'attempted')} title="Attempted (A)">
              <PenLine size={16} strokeWidth={2.25} className="text-warn" />
              Attempted
            </button>
            <button type="button" className="btn h-10" onClick={() => lapTimer.press(id, 'skipped')} title="Skip (K)">
              <SkipForward size={16} strokeWidth={2.25} />
              Skip
            </button>
          </>
        ) : (
          <span className="text-sm text-ink-3">{(props.sheet.questions ?? []).length ? 'All questions done' : 'No questions yet'}</span>
        )}
      </div>
      <button type="button" className="btn h-10" onClick={props.onExit}>
        <X size={14} strokeWidth={2} />
        Exit <span className="kbd">Esc</span>
      </button>
    </div>
  );
}
