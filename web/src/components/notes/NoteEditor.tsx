import { useEffect, useRef, useState } from 'react';
import { Segmented } from '../ui';
import { MarkdownView } from './MarkdownView';
import { clearDraft, loadDraft, saveDraft } from '../../state/notes';

type Mode = 'write' | 'split' | 'preview';

export interface NoteEditorProps {
  value: string;
  onChange: (text: string) => void;
  /** localStorage key: the text is kept here while typing and restored after a reload. Clear it with clearDraft() once saved. */
  draftKey?: string;
  placeholder?: string;
  autoFocus?: boolean;
  /** Ctrl/Cmd+Enter */
  onSubmit?: () => void;
  defaultMode?: Mode;
  rows?: number;
  className?: string;
}

export function NoteEditor({ value, onChange, draftKey, placeholder, autoFocus, onSubmit, defaultMode = 'write', rows = 6, className = '' }: NoteEditorProps) {
  const [text, setText] = useState(() => {
    const d = draftKey ? loadDraft(draftKey) : null;
    return d !== null && d !== value ? d : value;
  });
  const [restored, setRestored] = useState(() => {
    const d = draftKey ? loadDraft(draftKey) : null;
    return d !== null && d !== value;
  });
  const [mode, setMode] = useState<Mode>(defaultMode);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(text);
  const keyRef = useRef(draftKey);
  keyRef.current = draftKey;

  // A restored draft is reported upward once so the parent holds the same text.
  useEffect(() => {
    if (restored) onChange(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External resets (e.g. the parent cleared the field after saving).
  useEffect(() => {
    if (value !== latest.current && !restored) {
      latest.current = value;
      setText(value);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        if (keyRef.current) saveDraft(keyRef.current, latest.current);
      }
    },
    [],
  );

  const edit = (t: string) => {
    latest.current = t;
    setText(t);
    setRestored(false);
    onChange(t);
    if (draftKey) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        saveDraft(draftKey, t);
      }, 400);
    }
  };

  const area = (
    <textarea
      className="input h-auto w-full resize-y py-2 font-mono text-[13px] leading-5"
      style={{ minHeight: rows * 20 + 16 }}
      value={text}
      rows={rows}
      autoFocus={autoFocus}
      placeholder={placeholder ?? 'Markdown. Maths: $x^2$ inline, $$\\int_0^1 f$$ display.'}
      onChange={(e) => edit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onSubmit) {
          e.preventDefault();
          onSubmit();
        }
      }}
      aria-label="Note text"
    />
  );
  const preview = (
    <div className="min-h-[60px] rounded-md border border-line bg-surface/60 px-3 py-2" style={{ minHeight: rows * 20 + 16 }}>
      <MarkdownView source={text} empty="Nothing to preview yet." />
    </div>
  );

  return (
    <div className={className}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <Segmented
          size="sm"
          value={mode}
          onChange={(v) => setMode(v as Mode)}
          options={[
            { value: 'write', label: 'Write' },
            { value: 'split', label: 'Split' },
            { value: 'preview', label: 'Preview' },
          ]}
        />
        <span className="truncate text-2xs text-ink-3">{restored ? 'Restored an unsaved draft' : 'Markdown with $LaTeX$'}</span>
      </div>
      {mode === 'write' && area}
      {mode === 'preview' && preview}
      {mode === 'split' && (
        <div className="grid grid-cols-2 gap-2">
          {area}
          {preview}
        </div>
      )}
    </div>
  );
}

export { clearDraft };
