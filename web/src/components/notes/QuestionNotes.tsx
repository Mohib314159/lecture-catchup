/** The way into the notes from a question: the places in them that are about it when there are any, else the sheet's notes. */
import { BookOpen } from 'lucide-react';
import type { NotesPlace, ProblemSheet, SheetQuestion } from '@core';
import { openInLibrary, useLibrary } from '../../state/library';
import { useNotesPlaces } from '../../state/notesPlaces';
import { useRelevantNotes } from './RelevantNotes';
import './notes.css';

/** What the panel and the full-size bar both need: the places, and the plain "Open relevant notes" with its dialogs. */
export function useQuestionNotes(sheet: ProblemSheet, question: SheetQuestion | undefined) {
  const own = question?.notesLink?.resourceId;
  const library = useLibrary();
  const link = own ? question!.notesLink : sheet.notesLink;
  const notes = useRelevantNotes({ kind: 'sheet', id: sheet.id, ...(own ? { questionId: question!.id } : {}) }, sheet.moduleId, link?.resourceId);
  const places = useNotesPlaces(sheet, question);
  return { ...notes, own: !!own, places, file: link && library.find((r) => r.id === link.resourceId), page: link?.page };
}

export const openPlace = (p: Pick<NotesPlace, 'resourceId' | 'page'>) => openInLibrary(p.resourceId, p.page);

export function QuestionNotes({ sheet, question }: { sheet: ProblemSheet; question?: SheetQuestion }) {
  const notes = useQuestionNotes(sheet, question);
  if (!notes.available) return <>{notes.modal}</>;
  const [best, ...rest] = notes.places;
  const title = best?.title ?? notes.file?.title;
  const page = best?.page ?? notes.page;
  return (
    <section className="qn" aria-label="Notes" data-may={!!(question && sheet.resourceId) || undefined}>
      <button type="button" className="qn-go" disabled={notes.busy} onClick={() => (best ? openPlace(best) : void notes.open())} title={title && `${title}${page ? `, page ${page}` : ''}${best ? `. Mentions ${best.words.join(', ')}` : ''}`}>
        <BookOpen size={20} strokeWidth={1.75} aria-hidden />
        <span className="qn-text">
          <span className="qn-name">
            <b>{notes.busy ? 'Finding notes…' : 'Open relevant notes'}</b>
            {page && <span>page {page}</span>}
          </span>
          <span className="qn-file">{title ?? 'Finds the notes for this sheet'}</span>
          {best && (
            <span className="qn-words">
              Mentions {best.words.map((w, i) => (
                <span key={w}>
                  {i > 0 && ', '}
                  {w}
                </span>
              ))}
            </span>
          )}
        </span>
      </button>
      <div className="qn-more">
        {best && (
          <span>
            {rest.length > 0 && <span className="qn-also">Also</span>}
            {rest.map((p) => (
              <button key={`${p.resourceId}:${p.page}`} type="button" className="qn-place" onClick={() => openPlace(p)} title={`${p.title}, page ${p.page}. Mentions ${p.words.join(', ')}`}>
                page {p.page}
                {p.resourceId !== best.resourceId && ` of ${p.title}`}
              </button>
            ))}
            <button type="button" disabled={notes.busy} onClick={() => void notes.open()} title="Open the notes that go with the whole sheet">
              Sheet's notes
            </button>
          </span>
        )}
        <button type="button" className="qn-change" onClick={notes.change}>
          {notes.hasLink ? 'Change notes' : 'Choose notes'}
        </button>
      </div>
      {notes.modal}
    </section>
  );
}
