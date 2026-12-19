import { useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { ProblemSheet, SheetQuestion } from '@core';
import { formatMin } from '../../lib/format';
import { questionActions, questionTimer, type TimerNotice } from '../../state/questions';
import { clock } from './labels';

interface Props {
  sheet: ProblemSheet;
  question?: SheetQuestion;
  running: boolean;
  /** Live seconds on the selected question. */
  questionSec: number;
  /** Live total across questions. */
  totalSec: number;
  notice: TimerNotice | null;
  noticeLabel?: string;
  onToggle: () => void;
}

export function TimerCard({ sheet, question, running, questionSec, totalSec, notice, noticeLabel, onToggle }: Props) {
  const [fixing, setFixing] = useState(false);
  const [mins, setMins] = useState('');

  const applyFix = () => {
    if (!question) return;
    const m = Number(mins);
    if (Number.isFinite(m) && m >= 0) questionActions.fixTime(sheet.id, question.id, Math.round(m * 60));
    setFixing(false);
  };

  const msg = notice
    ? notice.kind === 'idle'
      ? `Paused after no activity. ${Math.round(notice.sec / 60)} min were left out.`
      : notice.kind === 'hidden'
        ? `Paused because this tab was in the background. ${Math.round(notice.sec / 60)} min were left out.`
        : notice.kind === 'sleep'
          ? 'The computer was asleep, so that gap was not counted.'
          : 'The page was closed for a while, so that gap was not counted.'
    : null;

  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="label">{question ? `Question ${question.label}` : 'Timer'}</div>
          <div className={`num font-display text-3xl font-bold leading-none ${running ? 'text-ink' : 'text-ink-2'}`} aria-live="off">
            {clock(questionSec)}
          </div>
        </div>
        <button
          type="button"
          onClick={onToggle}
          disabled={!question}
          className={running ? 'btn h-10 px-4' : 'btn-primary h-10 px-4'}
          title="Space"
        >
          {running ? <Pause size={15} strokeWidth={2} /> : <Play size={15} strokeWidth={2} fill="currentColor" />}
          {running ? 'Pause' : questionSec > 0 ? 'Resume' : 'Start'}
          <span className="kbd ml-1">Space</span>
        </button>
      </div>

      <div className="mt-3 flex items-center justify-between text-xs text-ink-3">
        <span className="num">Sheet total {clock(totalSec)}</span>
        {question && !fixing && (
          <button
            type="button"
            className="text-ink-3 underline-offset-2 hover:text-ink hover:underline"
            onClick={() => {
              setMins(String(Math.round(questionSec / 60)));
              setFixing(true);
            }}
          >
            Fix time
          </button>
        )}
      </div>

      {fixing && question && (
        <form
          className="mt-2 flex flex-wrap items-center gap-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            applyFix();
          }}
        >
          <span className="text-ink-2">Question {question.label} took</span>
          <input
            autoFocus
            type="number"
            min={0}
            className="input num w-16"
            value={mins}
            onChange={(e) => setMins(e.target.value)}
            aria-label="Minutes spent"
          />
          <span className="text-ink-2">min</span>
          <button type="submit" className="btn-primary h-7">
            Save
          </button>
          <button type="button" className="btn-ghost h-7" onClick={() => setFixing(false)}>
            Cancel
          </button>
        </form>
      )}

      {sheet.estMin > 0 && (
        <div className="mt-1 text-xs text-ink-3">
          Estimate {formatMin(sheet.estMin)} · logged {formatMin(sheet.actualMin ?? 0)}
        </div>
      )}

      {notice && msg && (
        <div className="mt-3 rounded-md bg-warn/10 px-3 py-2 text-sm text-ink-2" role="status">
          <div>
            {noticeLabel ? `${noticeLabel}: ` : ''}
            {msg}
          </div>
          <div className="mt-2 flex gap-2">
            {notice.keepable && (
              <button type="button" className="btn h-7" onClick={() => questionTimer.keepNotice()}>
                Keep the {Math.max(1, Math.round(notice.sec / 60))} min
              </button>
            )}
            <button type="button" className="btn-ghost h-7" onClick={() => questionTimer.dismissNotice()}>
              {notice.keepable ? 'Discard' : 'Dismiss'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
