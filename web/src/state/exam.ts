/**
 * Exam priorities for one module: past papers the student adds, read and matched to lectures on this device.
 * The files themselves are not kept, only each question's number, marks, opening words and lecture.
 */
import { hasChoice, lectureMatcher, lectureBaseMin, lectureRemainingMin, readPaper, transcriptKeyOf, type ExamPaper, type ExamPrep, type Grasp, type Lecture, type LectureText, type Module } from '@core';
import { actions, getState } from './store';
import { getResource } from './library';
import { idbTextStore } from './search';
import { savedTranscripts } from './transcripts';

export const prepOf = (moduleId: string, exams = getState().exams): ExamPrep => exams?.[moduleId] ?? { papers: [] };
const change = (moduleId: string, patch: Partial<ExamPrep>) => actions.setExamPrep(moduleId, { ...prepOf(moduleId), ...patch });

/** Enough of a question to match it again and to recognise it. */
const KEPT_TEXT = 1000;
/** Pages of lecture notes counted for one lecture when the next one's start isn't known. */
const NOTES_PAGES = 8;

/** What is saved about each lecture: its title, transcript, the student's notes and its pages of the lecture notes. */
export async function lectureTexts(moduleId: string): Promise<LectureText[]> {
  const state = getState();
  const lectures = state.lectures.filter((l) => l.moduleId === moduleId).sort((a, b) => a.index - b.index);
  const transcripts = await savedTranscripts();
  const pages = new Map<string, { page: number; text: string }[]>();
  for (const id of new Set(lectures.map((l) => l.notesLink?.resourceId))) {
    const hash = id && getResource(id)?.cached?.hash;
    const got = hash && (await idbTextStore.get(hash).catch(() => null));
    if (id && got) pages.set(id, got);
  }
  return lectures.map((l, i) => {
    const said = transcripts.get(transcriptKeyOf(l) ?? '')?.cues.map((c) => c.text) ?? [];
    const notes = (state.notes ?? []).filter((n) => n.target.kind === 'lecture' && n.target.id === l.id).map((n) => n.body);
    const link = l.notesLink;
    const next = lectures.slice(i + 1).find((x) => x.notesLink?.resourceId === link?.resourceId)?.notesLink?.page;
    const from = link?.page ?? 0;
    const written = link && from ? (pages.get(link.resourceId) ?? []).filter((p) => p.page >= from && p.page < (next && next > from ? next : from + NOTES_PAGES)).map((p) => p.text) : [];
    // "Lecture 7" says which one it is, not what it is about.
    return { id: l.id, title: /^\s*(?:lecture|week)?\s*\d*\s*$/i.test(l.title) ? '' : l.title, text: [...said, ...notes, ...written].join(' ') };
  });
}

export interface AddedPaper {
  name: string;
  /** 0 when no questions could be read. */
  questions: number;
  /** Pictures of pages: there is no text to read. */
  scan?: boolean;
}

/** Reads each PDF, one after the other. Adding a paper with the same name replaces it. */
export async function addPapers(moduleId: string, files: File[]): Promise<AddedPaper[]> {
  const { readPdfLines } = await import('../integrations/pdf/detect-questions');
  const match = lectureMatcher(await lectureTexts(moduleId));
  const added: AddedPaper[] = [];
  for (const file of files) {
    const name = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Past paper';
    const pages = await readPdfLines(file);
    const questions = readPaper(pages ?? []);
    // A scanner may stamp a line or two of its own on each page.
    const scan = !!pages && pages.flatMap((p) => p.lines).reduce((a, l) => a + l.text.trim().length, 0) < 40 * pages.length;
    added.push({ name, questions: questions.length, ...(scan && !questions.length ? { scan } : {}) });
    if (!questions.length) continue;
    const paper: ExamPaper = { id: `paper-${Date.now().toString(36)}-${added.length}`, name, questions: questions.map((q) => ({ ...q, text: q.text.slice(0, KEPT_TEXT), lectures: match(q.text) })), ...(hasChoice(pages ?? []) ? { choice: true } : {}) };
    const papers = prepOf(moduleId).papers.filter((p) => p.name !== name);
    change(moduleId, { papers: [...papers, paper].sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true })) });
  }
  return added;
}

/** After new transcripts, notes or titles. Lectures the student chose stay. */
export async function matchAgain(moduleId: string): Promise<void> {
  const match = lectureMatcher(await lectureTexts(moduleId));
  change(moduleId, { papers: prepOf(moduleId).papers.map((p) => ({ ...p, questions: p.questions.map((q) => (q.fixed ? q : { ...q, lectures: match(q.text) })) })) });
}

export function removePaper(moduleId: string, paperId: string): () => void {
  const before = prepOf(moduleId).papers;
  change(moduleId, { papers: before.filter((p) => p.id !== paperId) });
  return () => change(moduleId, { papers: before });
}

/** No lecture means the question is on none of them, so its marks count for nothing. */
export function chooseLecture(moduleId: string, paperId: string, label: string, lectureId: string | undefined): void {
  change(moduleId, {
    papers: prepOf(moduleId).papers.map((p) =>
      p.id !== paperId ? p : { ...p, questions: p.questions.map((q) => (q.label !== label ? q : { ...q, lectures: lectureId ? { [lectureId]: 1 } : {}, fixed: true })) },
    ),
  });
}

export const setHours = (moduleId: string, hours: number) => change(moduleId, { hours });
export const setGrasp = (moduleId: string, lectureId: string, grasp: Grasp) => change(moduleId, { grasp: { ...prepOf(moduleId).grasp, [lectureId]: grasp } });

export const DEFAULT_HOURS = 10;
/** Going over a watched lecture again, as a share of studying it the first time. An assumption, said on the page. */
const AGAIN = 1 / 3;
/** For a lecture whose length isn't known yet. */
const USUAL_MIN = 45;

export const graspOf = (prep: ExamPrep, l: Lecture): Grasp => prep.grasp?.[l.id] ?? (l.done ? 'shaky' : 'new');

export function studyMinutes(l: Lecture, m: Module, velocity = 1): number {
  const whole = lectureBaseMin(l, m) * velocity || USUAL_MIN;
  return Math.round(l.done ? whole * AGAIN : l.durationMin ? lectureRemainingMin(l, m, velocity) : USUAL_MIN);
}
