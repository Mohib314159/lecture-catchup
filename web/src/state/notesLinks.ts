/**
 * The lecture notes relevant to a lecture or problem sheet. A stored link wins (a manual one is never
 * replaced); otherwise core's matcher runs, and only a confident answer is remembered. Never opens anything.
 */
import { matchNotes, teachingWeek, type NotesLink, type NotesMatch, type NotesResource, type NotesTarget } from '@core';
import { isDownloadable, isPdfMime } from '@core/library';
import { detectQuestionsForResource } from '../integrations/pdf/detect-questions';
import { readOutline } from '../integrations/pdf/outline';
import { getLibrary, getResource, type LibraryItem } from './library';
import { actions, getState } from './store';

export interface NotesRef {
  kind: 'lecture' | 'sheet';
  id: string;
  /** A sheet's question: its own link wins; without one the sheet's notes are used. */
  questionId?: string;
}

const questionOf = (ref: NotesRef) =>
  ref.questionId ? getState().sheets.find((x) => x.id === ref.id)?.questions?.find((q) => q.id === ref.questionId) : undefined;

/** Whole-module candidates whose headings are read per request. */
const MAX_OUTLINES = 4;

const openable = (r: LibraryItem) =>
  (!r.mimeType || isPdfMime(r.mimeType)) && (!!r.cached || r.id.startsWith('local:') || isDownloadable(r));
const isNotes = (r: LibraryItem) => r.kind === 'notes' || r.kind === 'slides';

/** Every PDF of the module the user may pick by hand (notes first; never solutions). */
export function notesChoices(moduleId: string, library: LibraryItem[] = getLibrary()): LibraryItem[] {
  return library
    .filter((r) => r.moduleId === moduleId && r.kind !== 'solutions' && !r.removed && openable(r))
    .sort((a, b) => Number(isNotes(b)) - Number(isNotes(a)));
}

export function hasNotes(moduleId: string, library: LibraryItem[]): boolean {
  return library.some((r) => r.moduleId === moduleId && isNotes(r) && !r.removed && openable(r));
}

function itemOf(ref: NotesRef) {
  const s = getState();
  return ref.kind === 'lecture' ? s.lectures.find((l) => l.id === ref.id) : s.sheets.find((x) => x.id === ref.id);
}

export function setNotesLink(ref: NotesRef, link: { resourceId: string; page?: number; source?: NotesLink['source'] } | null): void {
  const notesLink: NotesLink | undefined = link
    ? { resourceId: link.resourceId, ...(link.page ? { page: link.page } : {}), source: link.source ?? 'manual', at: new Date().toISOString() }
    : undefined;
  if (ref.kind === 'lecture') actions.updateLecture(ref.id, { notesLink });
  else if (ref.questionId) {
    const questions = getState().sheets.find((x) => x.id === ref.id)?.questions;
    actions.updateSheet(ref.id, { questions: questions?.map((q) => (q.id === ref.questionId ? { ...q, notesLink, updatedAt: new Date().toISOString() } : q)) });
  } else actions.updateSheet(ref.id, { notesLink });
}

async function targetOf(ref: NotesRef): Promise<NotesTarget | undefined> {
  const s = getState();
  const item = itemOf(ref);
  if (!item) return undefined;
  const m = s.modules.find((x) => x.id === item.moduleId);
  const base = { kind: ref.kind, moduleId: item.moduleId, title: item.title, ignore: `${m?.name ?? ''} ${m?.code ?? ''}` };
  if ('index' in item) {
    const dates = s.lectures.filter((l) => l.moduleId === item.moduleId).map((l) => l.recordedAt);
    return { ...base, index: item.index, recordedAt: item.recordedAt, week: teachingWeek(item.recordedAt, dates) };
  }
  const questions = item.resourceId ? await detectQuestionsForResource(item.resourceId) : null;
  return {
    ...base,
    week: getResource(item.resourceId)?.week,
    questionText: questions?.map((q) => q.text ?? '').join(' '),
  };
}

export interface RelevantNotes {
  /** Where to go without asking: the stored link, or a confident match. */
  link?: { resourceId: string; page?: number };
  match: NotesMatch;
}

export async function relevantNotes(ref: NotesRef): Promise<RelevantNotes> {
  const empty: NotesMatch = { confidence: 'none', candidates: [], reason: 'Nothing to match' };
  const own = questionOf(ref)?.notesLink;
  if (own && getResource(own.resourceId)) {
    return { link: own, match: { confidence: 'high', best: own, candidates: [], reason: 'Saved link' } };
  }
  // Nothing of its own: the sheet's, found and remembered for the sheet as always.
  if (ref.questionId) return relevantNotes({ kind: ref.kind, id: ref.id });
  const stored = itemOf(ref)?.notesLink;
  if (stored && getResource(stored.resourceId)) {
    return { link: stored, match: { confidence: 'high', best: stored, candidates: [], reason: 'Saved link' } };
  }
  const target = await targetOf(ref);
  if (!target) return { match: empty };
  const notes = getLibrary().filter((r) => r.moduleId === target.moduleId && isNotes(r) && !r.removed && openable(r));
  const resources: NotesResource[] = notes.map((r) => ({ id: r.id, moduleId: r.moduleId, title: r.title, fileName: r.fileName, week: r.week }));
  let match = matchNotes(target, resources);
  if (match.confidence !== 'high') {
    // Headings only help (and only cost time) when numbers did not settle it.
    const cached = resources.filter((r) => notes.find((n) => n.id === r.id)?.cached).slice(0, MAX_OUTLINES);
    for (const r of cached) r.outline = (await readOutline(r.id)) ?? undefined;
    if (cached.length) match = matchNotes(target, resources);
  }
  if (match.confidence !== 'high' || !match.best) return { match };
  // The user may have chosen by hand while the PDFs were being read.
  const now = itemOf(ref)?.notesLink;
  // A manual link whose file is missing right now is kept too: it may come back.
  if (now?.source === 'manual') return { link: getResource(now.resourceId) ? now : match.best, match };
  setNotesLink(ref, { ...match.best, source: 'auto' });
  return { link: match.best, match };
}
