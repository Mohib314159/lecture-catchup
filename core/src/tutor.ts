/**
 * Delayed ChatGPT help. Pure functions: when each help level unlocks, and the exact prompt text
 * the user can copy into their own ChatGPT. Nothing here sends anything anywhere.
 */

export type HelpLevel = 1 | 2 | 3;
export type UnlockLevel = 0 | 1 | 2 | 3;
export type UnlockMin = [number, number, number];

export const DEFAULT_UNLOCK_MIN: UnlockMin = [10, 20, 40];
export const STUDY_LEVEL = 'second-year undergraduate mathematics at Warwick';

/** Make the thresholds finite, non-negative and non-decreasing. */
export function normalizeUnlockMin(m: readonly number[] | undefined): UnlockMin {
  const out: number[] = [];
  let prev = 0;
  for (let i = 0; i < 3; i++) {
    const v = Number(m?.[i]);
    const x = Number.isFinite(v) && v >= 0 ? v : DEFAULT_UNLOCK_MIN[i];
    prev = Math.max(prev, x);
    out.push(prev);
  }
  return out as UnlockMin;
}

/** Highest help level reached after `activeSec` of active work (pauses and idle time excluded by the caller). */
export function unlockLevel(activeSec: number, unlockMin: readonly number[] | undefined): UnlockLevel {
  const sec = Number.isFinite(activeSec) ? Math.max(0, activeSec) : 0;
  const m = normalizeUnlockMin(unlockMin);
  let level: UnlockLevel = 0;
  for (let i = 0; i < 3; i++) if (sec >= m[i] * 60) level = (i + 1) as UnlockLevel;
  return level;
}

/** Seconds of active work until the next level unlocks, or null when everything is unlocked. */
export function nextUnlockInSec(activeSec: number, unlockMin: readonly number[] | undefined): number | null {
  const sec = Number.isFinite(activeSec) ? Math.max(0, activeSec) : 0;
  const level = unlockLevel(sec, unlockMin);
  if (level >= 3) return null;
  return Math.max(0, Math.ceil(normalizeUnlockMin(unlockMin)[level as 0 | 1 | 2] * 60 - sec));
}

export interface PromptContext {
  moduleName?: string;
  sheetTitle?: string;
  questionLabel?: string;
  /** The question statement: only what the user selected or typed. */
  questionText: string;
  /** The user's own written attempt. */
  attempt: string;
  /** What the user finds confusing, if they wrote it. */
  confusion?: string;
  studyLevel?: string;
}

const MAX_FIELD = 4000;

function field(s: string | undefined): string {
  const t = (s ?? '').trim();
  return t.length > MAX_FIELD ? `${t.slice(0, MAX_FIELD)} [...]` : t;
}

export const LEVEL_NAME: Record<HelpLevel, string> = { 1: 'Small nudge', 2: 'Specific hint', 3: 'Full solution' };

/**
 * Build the prompt for a help level. Level 1: one tiny nudge. Level 2: a more specific hint.
 * Level 3: a complete worked solution (the user is explicitly asking for it).
 * Only the fields in `ctx` are included, so notes, PDFs and transcripts are never added implicitly.
 */
export function buildPrompt(level: HelpLevel, ctx: PromptContext): string {
  const study = ctx.studyLevel?.trim() || STUDY_LEVEL;
  const where = [ctx.moduleName && `Module: ${ctx.moduleName}`, ctx.sheetTitle && `Problem sheet: ${ctx.sheetTitle}`, ctx.questionLabel && `Question: ${ctx.questionLabel}`]
    .filter(Boolean)
    .join('\n');
  const attempt = field(ctx.attempt);
  const confusion = field(ctx.confusion);

  const lines: string[] = [];
  lines.push(`I am a student of ${study}, working on an exercise myself. I want to be helped without being told more than I ask for.`);
  if (where) lines.push('', where);
  lines.push('', 'The question:', '"""', field(ctx.questionText) || '(I have not pasted the statement.)', '"""');
  lines.push('', 'What I have tried so far:', '"""', attempt || '(Nothing written down yet.)', '"""');
  if (confusion) lines.push('', 'What I find confusing:', '"""', confusion, '"""');

  lines.push('', 'How to reply:');
  if (level === 1) {
    lines.push(
      '- This is my first request. Give me ONE small nudge: a question to ask myself or one idea worth looking at.',
      '- Do not give a method, intermediate results, the answer or a worked solution.',
      '- If I wrote an attempt, first say briefly whether it looks on track, and point at where it goes wrong without correcting it.',
      '- Keep it to a few sentences, then stop. I will ask for more if I need it.',
    );
  } else if (level === 2) {
    lines.push(
      '- I have already thought about this for a while and had a first nudge. Give me a more specific hint: name the technique, theorem or the key step to aim for, and how it connects to what I tried.',
      '- Do not write out the full argument, do not finish the calculation and do not give the final answer.',
      '- If I wrote an attempt, check it: say what is correct, and show me where the first real error or gap is.',
      '- Then stop. I will ask for more if I need it.',
    );
  } else {
    lines.push(
      '- I have worked on this for a long time and I am explicitly asking for a complete worked solution now.',
      '- Start with one or two sentences on the key idea, then give every step with its justification.',
      '- Compare it with my attempt, if I wrote one, and tell me exactly where mine differs or went wrong.',
      '- Finish with what I should take away so I can do a similar problem alone.',
    );
  }
  lines.push('- Reveal no more than I asked for in this message. Use LaTeX for mathematics.');
  return lines.join('\n');
}
