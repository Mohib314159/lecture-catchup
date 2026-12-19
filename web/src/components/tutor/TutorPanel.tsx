/**
 * Delayed ChatGPT help for one question. The user's own ChatGPT does the answering: this panel only
 * prepares a prompt, shows it, copies it and opens chatgpt.com. Nothing is sent automatically, no
 * account is touched and chat contents are never stored (only that a hint was requested, and when).
 */
import { useEffect, useMemo, useState } from 'react';
import { Check, ClipboardCopy, Lock, LockOpen } from 'lucide-react';
import { prefsOf, type ProblemSheet, type SheetQuestion } from '@core';
import { LEVEL_NAME, buildPrompt, nextUnlockInSec, unlockLevel, type HelpLevel, type UnlockLevel } from '@core/tutor';
import { mutate, useAppState } from '../../state/store';
import { openExternal } from '../../state/workspace';
import { formatClock } from '../../lib/format';
import { toast } from '../../lib/toast';

export interface TutorPanelProps {
  sheet: ProblemSheet;
  question: SheetQuestion;
  /** Active seconds on this question so far (pauses/idle excluded), drives unlocks. */
  activeSec: number;
  /** Text the user selected in the PDF, if any (the question statement). */
  selectedText?: string;
}

const CHATGPT_URL = 'https://chatgpt.com/';

function updateQuestion(sheetId: string, questionId: string, fn: (q: SheetQuestion) => SheetQuestion) {
  mutate((s) => ({
    ...s,
    sheets: s.sheets.map((sh) =>
      sh.id === sheetId && sh.questions ? { ...sh, questions: sh.questions.map((q) => (q.id === questionId ? fn(q) : q)) } : sh,
    ),
  }));
}

/** Append a hint request. Exported for tests. */
export function recordHint(sheetId: string, questionId: string, level: HelpLevel, at = new Date().toISOString()) {
  updateQuestion(sheetId, questionId, (q) => ({ ...q, hints: [...(q.hints ?? []), { level, at }], updatedAt: at }));
}

export default function TutorPanel({ sheet, question, activeSec, selectedText }: TutorPanelProps) {
  const prefs = useAppState((s) => s.prefs);
  const moduleName = useAppState((s) => s.modules.find((m) => m.id === sheet.moduleId)?.name);
  const tutor = prefsOf({ prefs }).tutor;

  const [statement, setStatement] = useState(selectedText ?? '');
  const [edited, setEdited] = useState(false);
  const [attempt, setAttempt] = useState('');
  const [confusion, setConfusion] = useState('');
  const [override, setOverride] = useState<UnlockLevel>(0);
  const [confirming, setConfirming] = useState(false);
  const [pick, setPick] = useState<HelpLevel | null>(null);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const [hintDraft, setHintDraft] = useState(question.savedHint ?? '');

  // A new question starts from a clean slate.
  useEffect(() => {
    setStatement(selectedText ?? '');
    setEdited(false);
    setAttempt('');
    setConfusion('');
    setOverride(0);
    setConfirming(false);
    setPick(null);
    setCopied(null);
    setHintDraft(question.savedHint ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question.id]);

  // Follow new PDF selections until the user edits the statement themselves.
  useEffect(() => {
    if (!edited && selectedText) setStatement(selectedText);
  }, [selectedText, edited]);

  const earned = unlockLevel(activeSec, tutor.unlockMin);
  const level = Math.max(earned, override) as UnlockLevel;
  const wait = nextUnlockInSec(activeSec, tutor.unlockMin);
  const active: HelpLevel | null = level === 0 ? null : ((pick && pick <= level ? pick : level) as HelpLevel);

  const prompt = useMemo(
    () =>
      active
        ? buildPrompt(active, {
            moduleName,
            sheetTitle: sheet.title,
            questionLabel: question.label,
            questionText: statement,
            attempt,
            confusion,
          })
        : '',
    [active, moduleName, sheet.title, question.label, statement, attempt, confusion],
  );

  if (!tutor.enabled) return null;

  const thresholdMin = tutor.unlockMin;
  const nextLevel = (level + 1) as HelpLevel;

  async function ask() {
    if (!active) return;
    let ok = true;
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      ok = false;
    }
    recordHint(sheet.id, question.id, active);
    setCopied(ok ? 'ok' : 'failed');
    if (!ok) toast('Could not copy automatically. Select the prompt below and copy it yourself.');
    openExternal(CHATGPT_URL, 'chatgpt');
  }

  const hints = question.hints ?? [];

  return (
    <section className="card space-y-3 p-4" aria-label="Ask ChatGPT">
      <div className="flex items-center gap-2">
        {level === 0 ? <Lock size={15} className="text-ink-3" /> : <LockOpen size={15} className="text-accent" />}
        <h3 className="font-display text-sm font-semibold text-ink">Help from ChatGPT</h3>
        <span className="ml-auto text-2xs text-ink-3">your own account, nothing sent for you</span>
      </div>

      {level === 0 ? (
        <div className="space-y-1.5">
          <p className="text-sm text-ink-2">
            Spend some time on this first. A small nudge unlocks after {thresholdMin[0]} minutes of active work on this question.
          </p>
          <div className="num text-sm text-ink" aria-live="off">
            Unlocks in {formatClock(wait ?? 0)}
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-raised">
            <div className="h-full bg-accent" style={{ width: `${Math.min(100, (activeSec / Math.max(1, thresholdMin[0] * 60)) * 100)}%` }} />
          </div>
          <p className="text-2xs text-ink-3">Paused and idle time does not count.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {([1, 2, 3] as HelpLevel[]).map((l) => {
            const open = l <= level;
            return (
              <button
                key={l}
                type="button"
                disabled={!open}
                onClick={() => setPick(l)}
                className={`chip ${active === l ? 'chip-on' : ''} ${open ? '' : 'opacity-45'}`}
                title={open ? undefined : `Unlocks after ${thresholdMin[l - 1]} minutes`}
              >
                {l}. {LEVEL_NAME[l]}
              </button>
            );
          })}
        </div>
      )}

      {level > 0 && level < 3 && wait != null && override <= earned && (
        <p className="num text-2xs text-ink-3">
          Next: {LEVEL_NAME[nextLevel]} in {formatClock(wait)}
        </p>
      )}

      {level < 3 && (
        <div>
          {confirming ? (
            <div className="rounded-md border border-line bg-raised/60 p-2.5 text-xs text-ink-2">
              <p>
                Unlock {LEVEL_NAME[nextLevel].toLowerCase()} now? The point is to try first, so only do this if you are really stuck.
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setOverride(nextLevel);
                    setPick(nextLevel);
                    setConfirming(false);
                  }}
                >
                  Unlock now
                </button>
                <button type="button" className="btn-ghost" onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn-ghost -ml-2 h-7 text-xs" onClick={() => setConfirming(true)}>
              Unlock now
            </button>
          )}
        </div>
      )}

      {active && (
        <>
          <label className="block">
            <span className="label">Question statement</span>
            <textarea
              value={statement}
              onChange={(e) => {
                setStatement(e.target.value);
                setEdited(true);
              }}
              rows={3}
              placeholder="Select the question in the PDF, or type or paste it"
              className="input mt-1 h-auto w-full resize-y py-1.5"
            />
          </label>
          <label className="block">
            <span className="label">Your attempt</span>
            <textarea
              value={attempt}
              onChange={(e) => setAttempt(e.target.value)}
              rows={4}
              placeholder="What you tried and where it stopped working"
              className="input mt-1 h-auto w-full resize-y py-1.5"
            />
          </label>
          <label className="block">
            <span className="label">What is confusing (optional)</span>
            <input value={confusion} onChange={(e) => setConfusion(e.target.value)} className="input mt-1 w-full" />
          </label>

          <div>
            <div className="label mb-1">Exactly what will be copied</div>
            <pre
              tabIndex={0}
              aria-label="Prompt preview"
              className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-raised/60 p-2.5 font-mono text-2xs leading-relaxed text-ink-2"
            >
              {prompt}
            </pre>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary" onClick={ask} disabled={!statement.trim()}>
              <ClipboardCopy size={14} strokeWidth={2} />
              Copy and open ChatGPT
            </button>
            {!statement.trim() && <span className="text-2xs text-ink-3">Add the question statement first.</span>}
          </div>
          {copied === 'ok' && (
            <p className="flex items-center gap-1.5 text-xs text-good" role="status">
              <Check size={13} /> Prompt copied, paste it into ChatGPT and send it yourself.
            </p>
          )}
          {copied === 'failed' && (
            <p className="text-xs text-warn" role="status">
              Copy was blocked by the browser. Select the prompt above, copy it, then paste it into ChatGPT.
            </p>
          )}
        </>
      )}

      {hints.length > 0 && (
        <p className="text-2xs text-ink-3">
          Asked {hints.length} {hints.length === 1 ? 'time' : 'times'} (latest level {hints[hints.length - 1].level}). Chat contents are not stored.
        </p>
      )}

      <div>
        <label className="label" htmlFor={`hint-${question.id}`}>
          Save a hint
        </label>
        <textarea
          id={`hint-${question.id}`}
          value={hintDraft}
          onChange={(e) => setHintDraft(e.target.value)}
          rows={2}
          placeholder="Paste or write the part of the hint worth keeping"
          className="input mt-1 h-auto w-full resize-y py-1.5"
        />
        <div className="mt-1.5 flex gap-2">
          <button
            type="button"
            className="btn"
            disabled={hintDraft.trim() === (question.savedHint ?? '')}
            onClick={() => {
              const v = hintDraft.trim();
              updateQuestion(sheet.id, question.id, (q) => ({ ...q, savedHint: v || undefined, updatedAt: new Date().toISOString() }));
              toast(v ? 'Hint saved to this question' : 'Saved hint removed');
            }}
          >
            Save
          </button>
        </div>
      </div>
    </section>
  );
}
