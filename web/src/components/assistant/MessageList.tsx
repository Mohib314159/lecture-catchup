import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Check, Copy, CornerDownLeft, Download, ExternalLink, FileText } from 'lucide-react';
import { actionLabel } from '@core/tutor';
import { renderAssistantMarkdown } from './markdown';
import { attachmentUrl, copyText, openChatWindow, saveAttachment } from '../../state/assistant/handoff';
import { describeError, type ProviderErrorCode } from '../../state/assistant/provider';
import { getAssistantSettings } from '../../state/assistant/settings';
import type { AttachmentRef, ChatMessage, Thread } from '../../state/assistant/types';
import { toast } from '../../lib/toast';

export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderAssistantMarkdown(text), [text]);
  // html is sanitized by DOMPurify in renderAssistantMarkdown
  return <div className="lc-md lc-assistant-md" dangerouslySetInnerHTML={{ __html: html }} />;
}

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost h-8 px-2 text-xs"
      onClick={async () => {
        const ok = await copyText(text);
        setDone(ok);
        if (!ok) toast('Copy was blocked. Select the text and copy it yourself.');
        else setTimeout(() => setDone(false), 1600);
      }}
    >
      {done ? <Check size={15} /> : <Copy size={15} />}
      {done ? 'Copied' : label}
    </button>
  );
}

function AttachmentRow({ a }: { a: AttachmentRef }) {
  const [drag, setDrag] = useState<{ url: string; name: string; type: string } | null>(null);
  useEffect(() => {
    let alive = true;
    let made: string | undefined;
    void attachmentUrl(a).then((d) => {
      if (!alive) {
        if (d) URL.revokeObjectURL(d.url);
        return;
      }
      made = d?.url;
      setDrag(d);
    });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [a]);
  const onDragStart = (e: DragEvent) => {
    if (!drag) return;
    // Chromium: dropping on the desktop or a folder saves the file.
    e.dataTransfer.setData('DownloadURL', `${drag.type}:${drag.name}:${drag.url}`);
    e.dataTransfer.effectAllowed = 'copy';
  };
  return (
    <div
      draggable={!!drag}
      onDragStart={onDragStart}
      className="flex items-center gap-2.5 rounded-md border border-line bg-raised/50 px-3 py-2"
      title={drag ? 'Drag out, or save it and drop it into ChatGPT' : 'The downloaded copy is missing'}
    >
      <FileText size={16} className="shrink-0 text-ink-3" />
      <span className="min-w-0 flex-1 truncate text-sm text-ink">{a.name}</span>
      <button
        type="button"
        className="btn-ghost h-8 px-2 text-xs"
        disabled={!drag}
        onClick={async () => {
          const ok = await saveAttachment(a);
          toast(ok ? 'Saved to Downloads. Drag it from the download bar into ChatGPT.' : 'The downloaded copy is missing. Download it again in the Library.');
        }}
      >
        <Download size={15} /> Save
      </button>
    </div>
  );
}

function HandoffCue({ m, last, onPaste }: { m: ChatMessage; last: boolean; onPaste: (text: string) => void }) {
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (pasting) ref.current?.focus();
  }, [pasting]);
  const desktop = m.via === 'desktop';
  const failed = m.status === 'error';
  const files = m.attachments ?? [];
  return (
    <div className="mt-2 space-y-2.5 rounded-lg border border-line bg-surface/70 p-3.5">
      <p className="text-sm text-ink-2">
        {failed ? (
          describeError((m.error as ProviderErrorCode) || 'window-failed').body
        ) : desktop ? (
          <>
            {m.copied ? 'Copied.' : 'Copy the prompt below.'} Press <span className="kbd">Alt</span> <span className="kbd">Space</span> for ChatGPT, then{' '}
            <span className="kbd">Ctrl</span> <span className="kbd">V</span>.
          </>
        ) : (
          <>
            {m.copied ? (m.withImage ? 'Copied with the page.' : 'Copied.') : 'Copying was blocked: use Copy prompt.'}{' '}
            {files.length ? 'Add the file in ChatGPT, then' : 'In ChatGPT,'} press <span className="kbd">Ctrl</span> <span className="kbd">V</span>
            {m.withImage ? (
              <>
                , then <span className="kbd">Enter</span>.
              </>
            ) : (
              ' and send.'
            )}
            {m.imageFallback && <span className="block text-2xs text-ink-3">The page could not be copied, so only the text was.</span>}
          </>
        )}
      </p>
      {files.length > 0 && (
        <div className="space-y-1.5">
          {files.map((a) => (
            <AttachmentRow key={a.resourceId} a={a} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {m.prompt && <CopyButton text={m.prompt} label="Copy prompt" />}
        {!desktop && (
          <button type="button" className="btn-ghost h-8 px-2 text-xs" onClick={() => void openChatWindow({ dock: getAssistantSettings().dock })}>
            <ExternalLink size={15} /> Show ChatGPT
          </button>
        )}
        {last && !pasting && (
          <button type="button" className="btn-ghost h-8 px-2 text-xs" onClick={() => setPasting(true)}>
            <CornerDownLeft size={15} /> Paste ChatGPT's reply
          </button>
        )}
      </div>
      {pasting && (
        <div className="space-y-2">
          <textarea
            ref={ref}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              const t = e.clipboardData.getData('text/plain');
              if (t.trim() && !draft.trim()) {
                e.preventDefault();
                onPaste(t);
                setPasting(false);
              }
            }}
            rows={3}
            placeholder="Copy the reply in ChatGPT, then press Ctrl+V here"
            className="input h-auto w-full resize-y py-2 text-sm"
          />
          <div className="flex gap-2">
            <button
              type="button"
              className="btn h-8 text-xs"
              disabled={!draft.trim()}
              onClick={() => {
                onPaste(draft);
                setDraft('');
                setPasting(false);
              }}
            >
              Keep reply
            </button>
            <button type="button" className="btn-ghost h-8 text-xs" onClick={() => setPasting(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {m.prompt && (
        <details className="group">
          <summary className="cursor-pointer select-none text-2xs text-ink-3 hover:text-ink-2">What was copied</summary>
          <pre className="mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-raised/50 p-2.5 font-mono text-2xs leading-relaxed text-ink-2">
            {m.prompt}
          </pre>
        </details>
      )}
    </div>
  );
}

function UserMessage({ m, last, studyLevel, onPaste }: { m: ChatMessage; last: boolean; studyLevel?: string; onPaste: (t: string) => void }) {
  const label = m.action && m.action !== 'chat' ? actionLabel(m.action, studyLevel) : null;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 text-2xs text-ink-3">
        <span className="font-medium text-ink-2">You</span>
        {label && <span className="rounded-sm bg-raised px-1.5 py-0.5 text-ink-2">{label}</span>}
        {m.mode === 'hint-only' && m.action !== 'solution' && <span>hint-only</span>}
      </div>
      {m.text ? <p className="whitespace-pre-wrap break-words text-[15px] leading-6 text-ink">{m.text}</p> : null}
      {(m.via === 'window' || m.via === 'desktop') && <HandoffCue m={m} last={last} onPaste={onPaste} />}
    </div>
  );
}

function AssistantMessage({ m }: { m: ChatMessage }) {
  const err = m.status === 'error' || m.status === 'cancelled' ? describeError((m.error as ProviderErrorCode) || 'unknown') : null;
  return (
    <div className="group space-y-1">
      <div className="flex items-center gap-2 text-2xs text-ink-3">
        <span className="font-medium text-ink-2">ChatGPT</span>
        {m.via === 'pasted' && <span>pasted</span>}
        {m.status === 'streaming' && <span className="animate-pulse">writing…</span>}
      </div>
      {m.text && <Markdown text={m.text} />}
      {err && (
        <div className="rounded-md border border-line bg-raised/50 p-3 text-sm">
          <div className="font-medium text-ink">{err.title}</div>
          <p className="mt-0.5 text-ink-2">{err.body}</p>
          {err.action && (
            <a href={err.action.href} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-block text-sm text-accent underline underline-offset-2">
              {err.action.label}
            </a>
          )}
        </div>
      )}
      {m.text && m.status !== 'streaming' && (
        <div className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <CopyButton text={m.text} />
        </div>
      )}
    </div>
  );
}

export function MessageList({ thread, studyLevel, onPaste }: { thread: Thread | undefined; studyLevel?: string; onPaste: (t: string) => void }) {
  const end = useRef<HTMLDivElement>(null);
  const msgs = thread?.messages ?? [];
  const lastText = msgs[msgs.length - 1]?.text.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [msgs.length, lastText]);
  const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
  return (
    <div className="space-y-6">
      {msgs.map((m) =>
        m.role === 'user' ? (
          <UserMessage key={m.id} m={m} last={m.id === lastUser?.id && msgs[msgs.length - 1]?.id === m.id} studyLevel={studyLevel} onPaste={onPaste} />
        ) : (
          <AssistantMessage key={m.id} m={m} />
        ),
      )}
      <div ref={end} />
    </div>
  );
}
