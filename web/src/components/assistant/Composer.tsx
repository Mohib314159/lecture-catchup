import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, Check, FileText, ImageIcon, Paperclip, Square, X } from 'lucide-react';
import type { LibraryItem } from '@core';
import {
  actionLabel,
  actionPlaceholder,
  actionUnlockLevel,
  actionUnlocked,
  nextUnlockInSec,
  normalizeUnlockMin,
  unlockLevel,
  type AssistantAction,
  type AssistantMode,
} from '@core/tutor';
import { preparePrompt, type SendInput, type SendScope } from '../../state/assistant/controller';
import { renderPagePng } from '../../state/assistant/page-image';
import type { AttachmentRef, Thread } from '../../state/assistant/types';
import { getAssistantSettings, type AssistantSettings } from '../../state/assistant/settings';
import { formatClock } from '../../lib/format';
import { dropPassage, type SharedPassage } from '../../state/assistant/panel';
import { sizeWords } from '../../state/transcripts';
import { saveBlob } from '../../state/backup';

const PREMADE: AssistantAction[] = ['hint', 'check', 'concept', 'proof'];

/** Drafts per thread, so switching questions keeps what you were typing. */
const drafts = new Map<string, string>();

export interface ComposerProps {
  scope: SendScope & { activeSec: number; sheetPdf?: LibraryItem; notes: LibraryItem[] };
  thread: Thread | undefined;
  mode: AssistantMode;
  settings: AssistantSettings;
  unlockMin: readonly number[];
  busy: boolean;
  streaming: boolean;
  /** An action picked elsewhere (empty state, another screen). */
  pick?: { action: AssistantAction; seq: number; includePage?: boolean };
  /** Transcript waiting to be shared. */
  passage?: SharedPassage;
  onSend: (input: SendInput) => void;
  onStop: () => void;
}

function toRef(r: LibraryItem, kind: AttachmentRef['kind']): AttachmentRef {
  return { resourceId: r.id, name: r.fileName || r.title, kind, size: r.cached?.size };
}

const kb = (n?: number) => (n ? (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');

export function Composer({ scope, thread, mode, settings, unlockMin, busy, streaming, pick, passage, onSend, onStop }: ComposerProps) {
  const key = scope.threadKey;
  const [text, setText] = useState(() => drafts.get(key) ?? '');
  const [action, setAction] = useState<AssistantAction>('chat');
  const [confirmSolution, setConfirmSolution] = useState(false);
  const [includeQuestion, setIncludeQuestion] = useState(true);
  const [attachSheet, setAttachSheet] = useState(false);
  // The question's page as an image: on when the panel was opened from a Hint button or the device setting says so.
  const [includePage, setIncludePage] = useState(settings.alwaysIncludePage);
  const [noteIds, setNoteIds] = useState<string[]>([]);
  const [notesOpen, setNotesOpen] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [preview, setPreview] = useState(false);
  const [, force] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null);
  const [part, setPart] = useState(0);
  useEffect(() => setPart(0), [passage]);
  const shared = passage?.parts[Math.min(part, passage.parts.length - 1)];

  // A different conversation: its own draft, nothing attached, nothing pre-ticked.
  useEffect(() => {
    setText(drafts.get(key) ?? '');
    setAction('chat');
    setConfirmSolution(false);
    setIncludeQuestion(true);
    setAttachSheet(false);
    setIncludePage(getAssistantSettings().alwaysIncludePage);
    setNoteIds([]);
    setFresh(false);
    setPreview(false);
  }, [key]);

  useEffect(() => {
    if (!pick) return;
    if (pick.action === 'solution') choose('solution');
    else setAction(pick.action);
    if (pick.includePage) setIncludePage(true);
    ta.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.seq]);

  const hasQuestion = !!scope.question && includeQuestion;
  const mins = normalizeUnlockMin(unlockMin);
  // Optional and never blocking: only a quiet suggested wait when the device setting is on.
  const suggest = settings.suggestWait && hasQuestion;
  const level = suggest ? unlockLevel(scope.activeSec, mins) : 3;
  const need = actionUnlockLevel(action);
  const early = suggest && !actionUnlocked(action, level);
  const waitSec = early ? Math.max(0, Math.ceil(mins[need - 1] * 60 - scope.activeSec)) : 0;

  const pageNo = scope.question?.page;
  const pageAvailable = hasQuestion && !!pageNo && !!scope.sheetPdf?.cached;
  const pageImage = includePage && pageAvailable && scope.sheetPdf ? { resourceId: scope.sheetPdf.id, page: pageNo as number } : undefined;

  // Draw the picture before the button is pressed. Drawn on the press, it can take seconds on a slow laptop, and
  // the browser refuses the copy if another window takes focus meanwhile. It stays in this tab's memory.
  const imageId = pageImage?.resourceId;
  const imagePage = pageImage?.page;
  useEffect(() => {
    if (!imageId || !imagePage) return;
    const t = setTimeout(() => void renderPagePng(imageId, imagePage).catch(() => undefined), 250);
    return () => clearTimeout(t);
  }, [imageId, imagePage]);

  const attachments: AttachmentRef[] = useMemo(() => {
    const out: AttachmentRef[] = [];
    if (attachSheet && scope.sheetPdf?.cached) out.push(toRef(scope.sheetPdf, 'sheet'));
    for (const id of noteIds) {
      const r = scope.notes.find((n) => n.id === id);
      if (r) out.push(toRef(r, 'notes'));
    }
    return out;
  }, [attachSheet, noteIds, scope.sheetPdf, scope.notes]);

  const priorHint = thread?.messages.some((m) => m.role === 'user' && m.action === 'hint') ?? false;
  const hintDepth: 1 | 2 = action === 'hint' && priorHint ? 2 : 1;

  const input: SendInput = {
    scope,
    includeQuestion: hasQuestion,
    action,
    mode,
    text,
    attachments,
    fresh,
    target: settings.target,
    hintDepth,
    pageImage,
    passage: shared && passage!.parts.length > 1 ? `(Part ${Math.min(part, passage!.parts.length - 1) + 1} of ${passage!.parts.length})\n${shared}` : shared,
  };
  const prepared = preview ? preparePrompt(input, thread) : null;
  // With nothing typed there has to be something to ask about: a question, a file, or reasoning to paste next.
  const about = hasQuestion || attachments.length > 0 || action === 'check';
  const canSend = !busy && (text.trim().length > 0 || !!shared || (action !== 'chat' && about)) && (action !== 'solution' || confirmSolution);

  function choose(a: AssistantAction) {
    if (a === 'solution') {
      setConfirmSolution(false);
      setAction('solution');
      return;
    }
    setAction((cur) => (cur === a ? 'chat' : a));
  }

  function send() {
    if (!canSend) return;
    onSend(input);
    // A long transcript goes part by part; the chip stays on the next one.
    if (passage && part < passage.parts.length - 1) setPart(part + 1);
    else if (passage) dropPassage();
    drafts.delete(key);
    setText('');
    setAction('chat');
    setConfirmSolution(false);
    setAttachSheet(false);
    setIncludePage(getAssistantSettings().alwaysIncludePage);
    setNoteIds([]);
    setFresh(false);
    setPreview(false);
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  const sendLabel = settings.target === 'desktop' ? 'Copy for the ChatGPT app' : 'Copy & open ChatGPT';

  return (
    <div className="space-y-3 border-t border-line px-5 pb-5 pt-4">
      {/* premade actions */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="What kind of help">
        {PREMADE.map((a) => {
          const on = action === a;
          return (
            <button
              key={a}
              type="button"
              onClick={() => choose(a)}
              aria-pressed={on}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-[13px] font-medium transition-colors ${
                on ? 'border-accent bg-accent text-accent-ink' : 'border-line text-ink-2 hover:border-line-strong hover:text-ink'
              }`}
            >
              {actionLabel(a, scope.studyLevel)}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => choose('solution')}
          aria-pressed={action === 'solution'}
          className={`h-9 px-2 text-[13px] ${action === 'solution' ? 'font-semibold text-ink underline underline-offset-4' : 'text-ink-3 hover:text-ink-2'}`}
        >
          Full solution…
        </button>
      </div>

      {action === 'solution' && !confirmSolution && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-raised/50 px-3 py-2 text-sm text-ink-2">
          <span className="min-w-0 flex-1">Show a complete worked solution{scope.question ? ` for Q${scope.question.label}` : ''}? Hint-only is off for this one message.</span>
          <button type="button" className="btn h-8 text-xs" onClick={() => setConfirmSolution(true)}>
            Show full solution
          </button>
          <button type="button" className="btn-ghost h-8 text-xs" onClick={() => setAction('chat')}>
            Cancel
          </button>
        </div>
      )}

      {early && (
        <p className="text-2xs text-ink-3">
          Suggested wait: {mins[need - 1]} min on this question, <span className="num">{formatClock(waitSec)}</span> to go. You can ask now.
        </p>
      )}

      {/* context and approved files */}
      <div className="flex flex-wrap items-center gap-1.5">
        {scope.question &&
          (includeQuestion ? (
            <span className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-md bg-raised px-2.5 text-[13px] text-ink" title={scope.questionText || undefined}>
              <span className="font-semibold">Q{scope.question.label}</span>
              {scope.questionText && <span className="max-w-[180px] truncate text-ink-3">{scope.questionText}</span>}
              <button type="button" aria-label="Leave the question out" className="-mr-1 rounded p-0.5 text-ink-3 hover:text-ink" onClick={() => setIncludeQuestion(false)}>
                <X size={13} />
              </button>
            </span>
          ) : (
            <button type="button" className="h-8 rounded-md border border-dashed border-line px-2.5 text-[13px] text-ink-3 hover:text-ink-2" onClick={() => setIncludeQuestion(true)}>
              + Q{scope.question.label}
            </button>
          ))}
        {scope.sheetPdf && (
          <button
            type="button"
            disabled={!scope.sheetPdf.cached}
            aria-pressed={attachSheet}
            onClick={() => setAttachSheet((v) => !v)}
            title={scope.sheetPdf.cached ? 'Offer this file to ChatGPT with this message' : 'Download the sheet in the Library first'}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors disabled:opacity-45 ${
              attachSheet ? 'border-accent text-ink' : 'border-line text-ink-3 hover:text-ink-2'
            }`}
          >
            {attachSheet ? <Check size={13} className="text-accent" /> : <Paperclip size={13} />}
            Sheet PDF
          </button>
        )}
        {pageAvailable && (
          <button
            type="button"
            aria-pressed={includePage}
            onClick={() => setIncludePage((v) => !v)}
            title={`Copies page ${pageNo} of the sheet as an image with the prompt, only when you press the send button`}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors ${
              includePage ? 'border-accent text-ink' : 'border-line text-ink-3 hover:text-ink-2'
            }`}
          >
            {includePage ? <Check size={13} className="text-accent" /> : <ImageIcon size={13} />}
            Include the question's page as an image
          </button>
        )}
        {scope.notes.length > 0 && (
          <div className="relative">
            <button
              type="button"
              aria-expanded={notesOpen}
              onClick={() => setNotesOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] ${noteIds.length ? 'border-accent text-ink' : 'border-line text-ink-3 hover:text-ink-2'}`}
            >
              <FileText size={13} />
              {noteIds.length ? `${noteIds.length} note${noteIds.length > 1 ? 's' : ''}` : 'Notes…'}
            </button>
            {notesOpen && (
              <div className="absolute bottom-10 left-0 z-10 max-h-64 w-72 overflow-auto rounded-lg border border-line bg-overlay p-1.5 shadow-pop">
                {scope.notes.map((n) => {
                  const on = noteIds.includes(n.id);
                  return (
                    <label key={n.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-ink-2 hover:bg-raised">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-accent"
                        checked={on}
                        onChange={() => setNoteIds((ids) => (on ? ids.filter((x) => x !== n.id) : [...ids, n.id]))}
                      />
                      <span className="min-w-0 flex-1 truncate">{n.title}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {passage && shared && (
        <div className="space-y-1.5 rounded-md border border-line bg-raised/50 px-3 py-2">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 text-[13px] leading-5 text-ink">
              <span className="font-semibold">{passage.label}</span>
              <span className="num text-ink-3">
                {' '}
                · {sizeWords(shared)}
                {passage.parts.length > 1 && ` · part ${part + 1} of ${passage.parts.length}`}
              </span>
              <span className="block truncate text-ink-3">{shared.slice(0, 160)}</span>
            </p>
            <button type="button" aria-label="Leave the transcript out" className="rounded p-0.5 text-ink-3 hover:text-ink" onClick={dropPassage}>
              <X size={13} />
            </button>
          </div>
          {passage.parts.length > 1 && (
            <>
              <p className="text-2xs leading-4 text-ink-3">Too long to paste in one go. Send it one part at a time, or download it and attach the file in ChatGPT.</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <select className="input h-8 text-xs" aria-label="Which part to send" value={part} onChange={(e) => setPart(Number(e.target.value))}>
                  {passage.parts.map((_, i) => (
                    <option key={i} value={i}>
                      Part {i + 1} of {passage.parts.length}
                    </option>
                  ))}
                </select>
                {passage.file && (
                  <button type="button" className="btn h-8 text-xs" onClick={() => saveBlob(passage.file!.name, passage.file!.text, 'text/plain')}>
                    Download the file
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <textarea
        ref={ta}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          drafts.set(key, e.target.value);
        }}
        onKeyDown={onKey}
        rows={3}
        placeholder={actionPlaceholder(action, scope.studyLevel)}
        aria-label="Message"
        className="block max-h-56 min-h-[84px] w-full resize-y rounded-lg border border-line bg-raised px-3.5 py-3 text-[15px] leading-6 text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
      />

      {pageImage && <p className="text-2xs text-ink-3">Page {pageImage.page} is copied as an image with the prompt when you press {sendLabel}.</p>}

      {attachments.length > 0 && (
        <p className="text-2xs text-ink-3">
          Offered with this message: {attachments.map((a) => `${a.name}${a.size ? ` (${kb(a.size)})` : ''}`).join(', ')}. You add {attachments.length > 1 ? 'them' : 'it'} in ChatGPT yourself.
        </p>
      )}

      <div className="flex items-center gap-3">
        <button type="button" className="btn-ghost -ml-2.5 h-10 text-ink-3" aria-expanded={preview} onClick={() => setPreview((v) => !v)}>
          {preview ? 'Hide preview' : 'Preview'}
        </button>
        {(thread?.messages.length ?? 0) > 0 && (
          <label className="flex cursor-pointer items-center gap-1.5 text-2xs text-ink-3">
            <input type="checkbox" className="h-3.5 w-3.5 accent-accent" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />
            New ChatGPT chat
          </label>
        )}
        <div className="ml-auto">
          {busy && streaming ? (
            <button type="button" className="btn h-10" onClick={onStop}>
              <Square size={14} /> Stop
            </button>
          ) : (
            <button type="button" className="btn-primary h-10 whitespace-nowrap" disabled={!canSend} onClick={send}>
              {sendLabel}
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>

      {prepared && (
        <div className="space-y-1.5">
          <div className="label">Exactly what will be {settings.target === 'window' || settings.target === 'desktop' ? 'copied' : 'sent'}</div>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-raised/50 p-3 font-mono text-2xs leading-relaxed text-ink-2">
            {prepared.handoffText}
          </pre>
          {attachments.length > 0 && <p className="text-2xs text-ink-3">Files offered: {attachments.map((a) => a.name).join(', ')}</p>}
        </div>
      )}
    </div>
  );
}
