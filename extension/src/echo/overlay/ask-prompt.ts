/**
 * Words for "Ask ChatGPT about this frame": the preset questions, the text/plain prompt and the caption
 * printed under the frame in the copied PNG (so pasting only the image still carries the question). Pure.
 * Lesson context comes from Catch-up's own state; nothing that looks like a URL, an email address or a
 * student number is ever put into either.
 */
import { studyOfCode } from '../../../../core/src/tutor';
import type { OverlayContext } from './context';
import { fmtClock } from './format';

export type AskPreset = 'write' | 'slide' | 'step';

export interface PresetSpec {
  id: AskPreset;
  /** Chip text, and the caption's headline when there is no own question. */
  label: string;
  /** The instruction in the text/plain prompt. */
  ask: string;
  /** The same instruction, shorter, for the caption band. */
  hint: string;
}

export const ASK_PRESETS: readonly PresetSpec[] = [
  {
    id: 'write',
    label: 'What should I write down?',
    ask: 'Concisely tell me what to write in my notes from this slide: key definitions, statements and steps, LaTeX where needed, no padding.',
    hint: 'What to write in my notes: key definitions, statements and steps. LaTeX where needed, no padding.',
  },
  {
    id: 'slide',
    label: 'Explain this slide',
    ask: 'Explain this slide concisely: what it says and why it matters. LaTeX where needed, no padding.',
    hint: 'Explain this slide concisely: what it says and why it matters. LaTeX where needed.',
  },
  {
    id: 'step',
    label: 'Explain this step',
    ask: 'Explain the step being worked on here: what was done and why it is valid, including anything the lecturer skipped. LaTeX where needed, no padding.',
    hint: 'Explain this step: what was done and why it is valid. LaTeX where needed.',
  },
];

export const DEFAULT_PRESET: AskPreset = 'write';
export const QUESTION_MAX = 300;

export function presetOf(id: AskPreset): PresetSpec {
  return ASK_PRESETS.find((p) => p.id === id) ?? ASK_PRESETS[0];
}

/** Module and lecture names for the prompt, from the overlay's lesson context. */
export interface AskLesson {
  moduleName?: string;
  lectureTitle?: string;
}

export interface AskPromptInput extends AskLesson {
  preset: AskPreset;
  /** The student's own question (optional). */
  question?: string;
  /** Position of the frame in the recording. */
  atSec: number;
}

const FALLBACK_TITLE = 'Echo360 lecture'; // buildContext's title when it knows nothing

export function lessonFromContext(ctx: OverlayContext): AskLesson {
  const code = ctx.module?.code?.trim();
  const name = ctx.module?.name?.trim();
  const moduleName = code && name && !name.toUpperCase().startsWith(code.toUpperCase()) ? `${code} ${name}` : name || code;
  const lectureTitle = ctx.lecture?.title?.trim() || (!ctx.linked && ctx.title !== FALLBACK_TITLE ? ctx.title.trim() : undefined);
  return { ...(moduleName ? { moduleName } : {}), ...(lectureTitle ? { lectureTitle } : {}) };
}

/** Drop anything that looks like a URL, an email address or a student/staff number; collapse spaces. */
export function scrub(s: string | undefined, max = 160): string {
  if (!s) return '';
  return s
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/\S+@\S+\.\S+/g, ' ')
    .replace(/\b[a-z]?\d{7,}\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/[\s,;:(·|-]+$/, '')
    .replace(/^[\s,;:)·|-]+/, '')
    .slice(0, max)
    .trim();
}

export function cleanQuestion(q: string | undefined): string {
  return (q ?? '').replace(/\s+/g, ' ').trim().slice(0, QUESTION_MAX);
}

function lessonParts(i: AskPromptInput): string[] {
  return [scrub(i.moduleName, 80), scrub(i.lectureTitle, 120)].filter(Boolean);
}

/** "MA270 Real Analysis, Compactness, at 23:10". */
export function contextPhrase(i: AskPromptInput): string {
  return [...lessonParts(i), `at ${fmtClock(i.atSec)}`].join(', ');
}

/** "maths " for MA270, "psychology " for PS111, nothing when the module's code does not say. */
function subjectOf(i: AskLesson): string {
  const subject = studyOfCode(i.moduleName?.trim().split(/\s+/)[0])?.subject;
  return subject ? `${subject === 'mathematics' ? 'maths' : subject} ` : '';
}

/** The text/plain part of the clipboard: the whole prompt. */
export function buildAskPrompt(i: AskPromptInput): string {
  const q = cleanQuestion(i.question);
  const head = `The image is a frame from a university ${subjectOf(i)}lecture (${contextPhrase(i)}). ${presetOf(i.preset).ask}`;
  return q ? `${head}\n\nMy question: ${q}` : head;
}

/** The two caption lines under the frame: the question, then the lesson and the instruction. */
export function captionFor(i: AskPromptInput): { title: string; detail: string } {
  const p = presetOf(i.preset);
  const q = cleanQuestion(i.question);
  return {
    title: q || p.label,
    detail: [...lessonParts(i), fmtClock(i.atSec), p.hint].join(' · '),
  };
}
