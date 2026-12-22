/** "Open relevant notes": opens on request only, and asks when it is not sure. */
import { useEffect, useRef, useState } from 'react';
import { Modal } from '../ui';
import { openInLibrary, useLibrary } from '../../state/library';
import { hasNotes, notesChoices, relevantNotes, setNotesLink, type NotesRef } from '../../state/notesLinks';
import type { NotesCandidate } from '@core';

interface Picker {
  candidates: NotesCandidate[];
  reason?: string;
  all: boolean;
}

export function useRelevantNotes(ref: NotesRef, moduleId: string | undefined, linkedId: string | undefined) {
  const library = useLibrary();
  const [picker, setPicker] = useState<Picker | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const hasLink = !!linkedId && library.some((r) => r.id === linkedId);
  const available = !!moduleId && (hasLink || hasNotes(moduleId, library));

  const open = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { link, match } = await relevantNotes(ref);
      if (!alive.current) return;
      if (link) openInLibrary(link.resourceId, link.page);
      else setPicker({ candidates: match.candidates, reason: match.reason, all: !match.candidates.length });
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const change = () => setPicker({ candidates: [], all: true });

  const choose = (resourceId: string, page?: number) => {
    setPicker(null);
    setNotesLink(ref, { resourceId, page, source: 'manual' });
    openInLibrary(resourceId, page);
  };

  const rows: NotesCandidate[] = !picker
    ? []
    : picker.all
      ? notesChoices(moduleId ?? '', library).map((r) => ({ resourceId: r.id, title: r.title }))
      : picker.candidates;

  const modal = picker && (
    // Clicks inside the dialog must not reach the row that rendered it.
    <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}>
      <Modal open onClose={() => setPicker(null)} title={picker.all ? 'Choose notes' : 'Which notes?'} width={440}>
        {!picker.all && picker.reason && <p className="mb-2 text-sm text-ink-3">{picker.reason}</p>}
        {rows.length === 0 && <p className="text-sm text-ink-3">No PDFs for this module yet.</p>}
        <ul className="-mx-2">
          {rows.map((c) => (
            <li key={`${c.resourceId}:${c.page ?? ''}`}>
              <button type="button" className="flex w-full items-baseline gap-3 rounded-md px-2 py-2 text-left hover:bg-raised" onClick={() => choose(c.resourceId, c.page)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{c.heading ?? c.title}</span>
                  {c.heading && <span className="block truncate text-xs text-ink-3">{c.title}</span>}
                </span>
                {c.page && <span className="num shrink-0 text-xs text-ink-3">p. {c.page}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center justify-between gap-3 text-sm">
          {!picker.all && (
            <button type="button" className="text-accent hover:underline" onClick={() => setPicker({ ...picker, all: true })}>
              Choose another PDF…
            </button>
          )}
          {hasLink && (
            <button
              type="button"
              className="ml-auto text-ink-3 hover:text-ink"
              onClick={() => {
                setNotesLink(ref, null);
                setPicker(null);
              }}
            >
              Remove saved link
            </button>
          )}
        </div>
      </Modal>
    </div>
  );

  return { available, hasLink, busy, open, change, modal };
}
