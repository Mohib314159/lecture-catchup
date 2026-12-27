/**
 * The small bar beside selected text: Copy and Ask ChatGPT. Ctrl+C is left alone (the margin times
 * cannot be selected, so it gives the words only); this Copy follows the "Times" switch.
 */
import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Copy } from 'lucide-react';
import { passageOf, transcriptText, type Paragraph, type PassagePart } from '@core';
import { copyTranscript, useTranscriptTimes } from '../../state/transcripts';

interface Picked {
  parts: PassagePart[];
  top: number;
  left: number;
}

/** Characters of `p` before a point of the selection. */
function offsetIn(p: Element, node: Node, offset: number): number {
  const r = document.createRange();
  r.selectNodeContents(p);
  r.setEnd(node, offset);
  return r.toString().length;
}

/** Which parts of which paragraphs are selected. */
export function selectedParts(container: Element, selection: Selection | null): PassagePart[] {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return [];
  const range = selection.getRangeAt(0);
  const out: PassagePart[] = [];
  for (const p of container.querySelectorAll('[data-p]')) {
    if (!range.intersectsNode(p)) continue;
    const from = p.contains(range.startContainer) ? offsetIn(p, range.startContainer, range.startOffset) : 0;
    const to = p.contains(range.endContainer) ? offsetIn(p, range.endContainer, range.endOffset) : (p.textContent?.length ?? 0);
    if (to > from) out.push({ paragraph: Number(p.getAttribute('data-p')), from, to });
  }
  return out;
}

const WIDTH = 240;

function place(range: Range): { top: number; left: number } {
  const rects = range.getClientRects?.() ?? [];
  const last = rects[rects.length - 1] ?? { bottom: 0, right: 0, top: 0 };
  const below = last.bottom + 8;
  const top = below + 44 > window.innerHeight ? Math.max(8, window.innerHeight - 52) : Math.max(8, below);
  return { top, left: Math.max(8, Math.min(last.right - WIDTH / 2, window.innerWidth - WIDTH - 8)) };
}

export default function SelectionBar({ container, paras, ask }: { container: RefObject<HTMLElement>; paras: Paragraph[]; ask?: (lines: { start: number; text: string }[]) => void }) {
  const times = useTranscriptTimes();
  const [picked, setPicked] = useState<Picked>();

  useEffect(() => {
    let dragging = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const sel = window.getSelection();
        const parts = !dragging && container.current ? selectedParts(container.current, sel) : [];
        setPicked(parts.length ? { parts, ...place(sel!.getRangeAt(0)) } : undefined);
      }, 60);
    };
    const down = (e: Event) => {
      if (container.current?.contains(e.target as Node)) dragging = true;
    };
    const up = () => {
      dragging = false;
      read();
    };
    document.addEventListener('selectionchange', read);
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', up);
    window.addEventListener('scroll', read, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', read);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerup', up);
      window.removeEventListener('scroll', read, true);
    };
  }, [container]);

  if (!picked) return null;
  const lines = () => passageOf(paras, picked.parts);
  return createPortal(
    <div
      role="toolbar"
      aria-label="Selected text"
      // Pressing a button must not drop the selection first.
      onMouseDown={(e) => e.preventDefault()}
      className="fixed z-30 flex gap-1 rounded-lg border border-line bg-overlay p-1 shadow-pop"
      style={{ top: picked.top, left: picked.left }}
    >
      <button type="button" className="btn-ghost" onClick={() => void copyTranscript(transcriptText(lines(), times))}>
        <Copy size={16} strokeWidth={1.75} /> Copy
      </button>
      {ask && (
        <button type="button" className="btn-ghost" onClick={() => ask(lines())}>
          Ask ChatGPT
        </button>
      )}
    </div>,
    document.body,
  );
}
