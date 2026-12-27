/**
 * Where the module's own notes talk about the question on screen. Worked out once per sheet, for all its questions
 * together, a moment after the sheet has opened and away from the main thread; kept in memory only and never saved.
 * Uses the page text Search has already read. Nothing is downloaded and nothing opens by itself.
 */
import { useEffect, useMemo, useState } from 'react';
import type { NotesPlace, PageLines, ProblemSheet, SheetQuestion } from '@core';
import { placesForSheet, type NotesPage, type SheetPlacesRequest } from '@core/notes-places';
import { readPdfLines } from '../integrations/pdf/detect-questions';
import { getResourceBlob, useLibrary, type LibraryItem } from './library';
import { idbTextStore } from './search';
import { getState } from './store';

/** The sheet itself comes first. */
const SETTLE_MS = 900;
/** Notes whose text Search hasn't read yet are looked for again, this often and this many times. */
const AGAIN_MS = 6_000;
const MAX_TRIES = 20;

type Answer = Record<string, NotesPlace[]>;
type SavedText = NonNullable<Awaited<ReturnType<typeof idbTextStore.get>>>;
const NONE: NotesPlace[] = [];
/** The last few sheets opened, by everything the answer depends on. */
const answers = new Map<string, Answer>();
const KEEP = 12;

function ask(req: SheetPlacesRequest): Promise<Answer> {
  if (typeof Worker === 'undefined') return Promise.resolve(placesForSheet(req));
  return new Promise((ok, fail) => {
    const w = new Worker(new URL('./notesPlaces.worker.ts', import.meta.url), { type: 'module' });
    const done = (then: () => void) => {
      w.terminate();
      then();
    };
    w.onmessage = (e: MessageEvent<Answer>) => done(() => ok(e.data));
    w.onerror = () => done(() => fail(new Error('notes worker failed')));
    w.postMessage(req);
  });
}

/** The module's notes that are saved on this device: never solutions, never the sheet itself, one of each file. */
function savedNotes(sheet: ProblemSheet, library: LibraryItem[]): LibraryItem[] {
  const chosen = new Set(getState().sheets.map((s) => s.solutionResourceId));
  // Copies of a solutions file or of the sheet are left out too, whatever they are filed as.
  const seen = new Set(library.filter((r) => r.kind === 'solutions' || chosen.has(r.id) || r.id === sheet.resourceId).map((r) => r.cached?.hash));
  return library.filter((r) => {
    if (r.moduleId !== sheet.moduleId || (r.kind !== 'notes' && r.kind !== 'slides') || r.removed || !r.cached?.hash || seen.has(r.cached.hash)) return false;
    seen.add(r.cached.hash);
    return true;
  });
}

async function linesOf(resourceId: string): Promise<PageLines[] | null> {
  const blob = await getResourceBlob(resourceId).catch(() => null);
  return blob && readPdfLines(blob);
}

/** Up to three places for this question, the best first; none while it is being worked out or when nothing really matches. */
export function useNotesPlaces(sheet: ProblemSheet, question: SheetQuestion | undefined): NotesPlace[] {
  const library = useLibrary();
  const notes = useMemo(() => savedNotes(sheet, library), [library, sheet.moduleId, sheet.resourceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels = sheet.questions?.map((q) => q.label).join('\n') ?? '';
  // Chosen by hand: that place, or places in that file.
  const picked = sheet.notesLink?.source === 'manual' && library.some((r) => r.id === sheet.notesLink!.resourceId) ? sheet.notesLink : undefined;
  const own = question?.notesLink && library.some((r) => r.id === question.notesLink!.resourceId);
  const key =
    sheet.resourceId && labels && notes.length && !picked?.page
      ? JSON.stringify([library.find((r) => r.id === sheet.resourceId)?.cached?.hash ?? sheet.resourceId, labels, picked?.resourceId ?? '', notes.map((r) => [r.id, r.title, r.cached!.hash])])
      : '';
  const [, arrived] = useState(0);

  useEffect(() => {
    if (!key || answers.has(key)) return;
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    let lines: PageLines[] | null = null;
    const texts: (SavedText | null)[] = notes.map(() => null);
    let had = -1;
    const run = async (tries: number) => {
      lines ??= await linesOf(sheet.resourceId!);
      if (!live || !lines) return;
      await Promise.all(notes.map(async (r, i) => (texts[i] ??= await idbTextStore.get(r.cached!.hash).catch(() => null))));
      const read = texts.filter(Boolean).length;
      if (live && read > had) {
        had = read;
        const pages: NotesPage[] = notes.flatMap((r, i) => (texts[i] ?? []).map((p) => ({ resourceId: r.id, title: r.title, page: p.page, text: p.text })));
        const answer = await ask({ sheet: lines, labels: labels.split('\n'), notes: pages, only: picked?.resourceId });
        if (!live) return;
        answers.set(key, answer);
        if (answers.size > KEEP) answers.delete(answers.keys().next().value!);
        arrived((n) => n + 1);
      }
      if (live && read < notes.length && tries < MAX_TRIES) t = setTimeout(() => void run(tries + 1).catch(() => undefined), AGAIN_MS);
    };
    t = setTimeout(() => void run(1).catch(() => undefined), SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return (!own && question && answers.get(key)?.[question.label]) || NONE;
}
