/**
 * What the assistant can see right now: the sheet workspace's selected question (from the store:
 * ProblemSheet.selectedQuestionId / questions[]), its module, the question text, active seconds on it
 * (stored total + the running timer's pending seconds), and which files COULD be attached. Nothing
 * here attaches or sends anything.
 */
import { useMemo } from 'react';
import { displayLectureTitle, studyLevelOf, type LibraryItem, type Module, type ProblemSheet, type SheetQuestion } from '@core';
import { useRoute, useRouteParam } from '../../router';
import { useAppState } from '../store';
import { useLibrary, useResourceForSheet } from '../library';
// The lap timer's live seconds and current question. Single coupling point to the workspace's timer.
import { useLapTimer } from '../questions';
import { useAssistantPanel, useQuestionTextOverride } from './panel';
import { GENERAL_THREAD, questionThreadKey, sheetThreadKey, type ThreadKey } from './types';

export interface AssistantScope {
  threadKey: ThreadKey;
  title: string;
  sheet?: ProblemSheet;
  question?: SheetQuestion;
  moduleName?: string;
  /** Set on a lecture's transcript page. */
  lectureTitle?: string;
  lectureId?: string;
  /** "second-year mathematics", read from module codes; undefined when they don't say. */
  studyLevel?: string;
  /** Question statement: PDF selection pushed by the workspace, else the detected text. */
  questionText?: string;
  /** Active seconds on the question so far (drives the timed help gate). */
  activeSec: number;
  /** The sheet's PDF, when linked (attachable only when downloaded). */
  sheetPdf?: LibraryItem;
  /** Notes/slides/handouts of the same module that are downloaded. */
  notes: LibraryItem[];
}

const NOTE_KINDS = new Set(['notes', 'slides', 'handout']);

/** Detected text lives on the question when the detector provided it (not part of the shared type). */
export function detectedText(q: SheetQuestion | undefined): string | undefined {
  const t = (q as (SheetQuestion & { text?: unknown }) | undefined)?.text;
  return typeof t === 'string' && t.trim() ? t.trim() : undefined;
}

/** Pure: thread key and title for a sheet/question. */
export function scopeKey(sheet: ProblemSheet | undefined, question: SheetQuestion | undefined): { key: ThreadKey; title: string } {
  if (sheet && question) return { key: questionThreadKey(sheet.id, question.id), title: `Q${question.label} · ${sheet.title}` };
  if (sheet) return { key: sheetThreadKey(sheet.id), title: sheet.title };
  return { key: GENERAL_THREAD, title: 'General' };
}

/** The module's own code, else one written in its name ("MA270 Analysis 3"). */
const codeOf = (m: Module) => m.code || /\b[A-Z]{2}\d[0-9A-Z]{2}\b/.exec(m.name)?.[0];

/** Pure: what is being studied. This module's code decides; without one, what most of the student's modules share. */
export function studyLevelFor(modules: readonly Module[], moduleId?: string): string | undefined {
  const own = modules.find((m) => m.id === moduleId);
  return (own && studyLevelOf([codeOf(own)])) || studyLevelOf(modules.filter((m) => !m.archived).map(codeOf));
}

export function useAssistantScope(): AssistantScope {
  const route = useRoute();
  const param = useRouteParam();
  const sheetId = route === 'sheet' ? param : undefined;
  const sheet = useAppState((s) => (sheetId ? s.sheets.find((x) => x.id === sheetId) : undefined));
  const lecture = useAppState((s) => (route === 'transcript' ? s.lectures.find((x) => x.id === param) : undefined));
  const moduleId = sheet?.moduleId ?? lecture?.moduleId;
  const module = useAppState((s) => s.modules.find((m) => m.id === moduleId));
  const moduleName = module?.name;
  const lectureTitle = lecture && module ? displayLectureTitle(lecture, module) : undefined;
  const studyLevel = useAppState((s) => studyLevelFor(s.modules, moduleId));
  const lap = useLapTimer();
  const asked = useAssistantPanel().questionId;
  const selectedId = sheet
    ? sheet.questions?.some((q) => q.id === asked)
      ? asked
      : (sheet.selectedQuestionId ?? lap.sheets[sheet.id]?.questionId)
    : undefined;
  const question = sheet?.questions?.find((q) => q.id === selectedId);
  const pushed = useQuestionTextOverride(question?.id);
  const sheetPdf = useResourceForSheet(sheet?.id);
  const library = useLibrary();

  const run = lap.running;
  const live = question && run && run.sheetId === sheet?.id && run.questionId === question.id ? run.segSec : 0;
  const activeSec = (question?.activeSec ?? 0) + live;

  const notes = useMemo(
    () => (sheet ? library.filter((r) => r.moduleId === sheet.moduleId && NOTE_KINDS.has(r.kind) && !!r.cached && !r.removed) : []),
    [library, sheet],
  );
  const { key, title } = lecture ? { key: `lecture:${lecture.id}`, title: lectureTitle ?? lecture.title } : scopeKey(sheet, question);
  return {
    threadKey: key,
    title,
    sheet,
    question,
    moduleName,
    lectureTitle,
    lectureId: lecture?.id,
    studyLevel,
    questionText: pushed || detectedText(question),
    activeSec,
    sheetPdf,
    notes,
  };
}
