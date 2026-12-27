/**
 * ChatGPT help. Pure functions: when each help level unlocks, and the exact prompt text the user
 * hands to their own ChatGPT. Nothing here sends anything anywhere.
 *
 * Two prompt families:
 *  - buildPrompt(level, ctx): the original three-level copy prompt (kept for existing callers).
 *  - The assistant panel prompts (systemInstructions / actionRequest / buildHandoffPrompt): premade
 *    actions, hint-only mode by default for problem solving, and a full solution only when the user
 *    explicitly picks the 'solution' action.
 */

export type HelpLevel = 1 | 2 | 3;
export type UnlockLevel = 0 | 1 | 2 | 3;
export type UnlockMin = [number, number, number];

export const DEFAULT_UNLOCK_MIN: UnlockMin = [10, 20, 40];

/** Warwick department letters whose subject is unambiguous. Anything else is left out of the prompt. */
const SUBJECTS: Record<string, string> = {
  MA: 'mathematics', ST: 'statistics', CS: 'computer science', PX: 'physics', CH: 'chemistry', LF: 'life sciences', ES: 'engineering',
  PS: 'psychology', EC: 'economics', IB: 'business', LA: 'law', PH: 'philosophy', PO: 'politics', SO: 'sociology', HI: 'history', EN: 'English literature',
};
const YEARS = ['', 'first-year', 'second-year', 'third-year', 'fourth-year'];

/** What a module code says: 'MA270' is second-year mathematics. Undefined when it says nothing certain. */
export function studyOfCode(code: string | undefined): { subject: string; level: string } | undefined {
  const m = /^([A-Z]{2})(\d)[0-9A-Z]{2}$/.exec((code ?? '').trim().toUpperCase());
  const subject = m && SUBJECTS[m[1]];
  return subject ? { subject, level: YEARS[Number(m[2])] ?? '' } : undefined;
}

/**
 * What the student is studying, for the opening line of a prompt: the module's own code when there is one,
 * else what most of their modules share, else nothing. Never a guess from a name.
 */
export function studyLevelOf(codes: readonly (string | undefined)[]): string | undefined {
  const known = codes.map(studyOfCode).filter((x): x is NonNullable<typeof x> => !!x);
  const most = (xs: string[]) => {
    const n = new Map<string, number>();
    for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
    const [top] = [...n].sort((a, b) => b[1] - a[1]);
    return top && top[1] * 2 > xs.length ? top[0] : undefined;
  };
  const subject = most(known.map((k) => k.subject));
  if (!subject || known.length * 2 <= codes.length) return undefined;
  const level = most(known.filter((k) => k.subject === subject).map((k) => k.level));
  return [level, subject].filter(Boolean).join(' ');
}

/**
 * Which words fit: 'maths' for the subjects where proofs are the work, 'other' for every other known subject,
 * 'any' when the codes don't say (words that suit anyone).
 */
export type StudyKind = 'maths' | 'other' | 'any';
export function studyKind(studyLevel: string | undefined): StudyKind {
  const s = studyLevel?.trim();
  if (!s) return 'any';
  return /\b(mathematics|statistics|computer science|physics|engineering)$/.test(s) ? 'maths' : 'other';
}

/** "a university student of second-year mathematics", or just "a university student" when that is all we know. */
function student(studyLevel: string | undefined): string {
  const s = studyLevel?.trim();
  return s ? `a university student of ${s}` : 'a university student';
}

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
  const where = [ctx.moduleName && `Module: ${ctx.moduleName}`, ctx.sheetTitle && `Problem sheet: ${ctx.sheetTitle}`, ctx.questionLabel && `Question: ${ctx.questionLabel}`]
    .filter(Boolean)
    .join('\n');
  const attempt = field(ctx.attempt);
  const confusion = field(ctx.confusion);

  const lines: string[] = [];
  lines.push(`I am ${student(ctx.studyLevel)}, working on an exercise myself. I want to be helped without being told more than I ask for.`);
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

/* ------------------------------------------------------------------ */
/* Assistant panel prompts                                             */
/* ------------------------------------------------------------------ */

/** What the user asked for. 'solution' is the ONLY action that may produce a full solution. */
export type AssistantAction = 'chat' | 'hint' | 'check' | 'concept' | 'proof' | 'solution';
/** Hint-only: next small step or a guiding question, never the decisive idea. Normal: ordinary tutoring chat. */
export type AssistantMode = 'hint-only' | 'normal';

export const ACTION_LABEL: Record<AssistantAction, string> = {
  chat: 'Chat',
  hint: 'Hint only',
  check: 'Check my reasoning',
  concept: 'Explain a concept',
  proof: 'Explain a proof',
  solution: 'Full solution',
};

/** Placeholder text for the composer when an action is picked. */
export const ACTION_PLACEHOLDER: Record<AssistantAction, string> = {
  chat: 'Ask anything',
  hint: 'Where are you stuck? (optional)',
  check: 'Paste or type your reasoning',
  concept: 'Which concept? e.g. uniform continuity',
  proof: 'Which proof? Paste it or name the theorem',
  solution: 'Your attempt, to compare against (optional)',
};

/** The label for an action in this subject. Without a subject it names both, so a proof is never missing. */
export function actionLabel(action: AssistantAction, studyLevel?: string): string {
  if (action !== 'proof') return ACTION_LABEL[action];
  const kind = studyKind(studyLevel);
  return kind === 'maths' ? ACTION_LABEL.proof : kind === 'other' ? 'Explain an argument' : 'Explain a proof or argument';
}

export function actionPlaceholder(action: AssistantAction, studyLevel?: string): string {
  if (studyKind(studyLevel) !== 'maths') {
    if (action === 'concept') return 'Which concept or term?';
    if (action === 'proof') return `Which ${studyKind(studyLevel) === 'other' ? 'argument' : 'proof or argument'}? Paste it or name it`;
  }
  return ACTION_PLACEHOLDER[action];
}

/**
 * Help level (see unlockLevel) an action needs before it is offered without "Ask anyway".
 * Hints and checks are question-solving help (level 1); a full solution needs level 3.
 * Explaining a concept or a proof and free chat are never gated.
 */
export function actionUnlockLevel(action: AssistantAction): UnlockLevel {
  if (action === 'hint' || action === 'check') return 1;
  if (action === 'solution') return 3;
  return 0;
}

/** True when the action is available at this unlock level without a manual override. */
export function actionUnlocked(action: AssistantAction, level: UnlockLevel): boolean {
  return level >= actionUnlockLevel(action);
}

/** Problem-solving contexts (a question is selected) default to hint-only; everything else to normal. */
export function defaultMode(hasQuestion: boolean): AssistantMode {
  return hasQuestion ? 'hint-only' : 'normal';
}

/** The mode a message is sent in: a full solution is always explicit and normal; otherwise the chosen mode. */
export function effectiveMode(action: AssistantAction, chosen: AssistantMode): AssistantMode {
  return action === 'solution' ? 'normal' : chosen;
}

export interface AssistantContext {
  moduleName?: string;
  sheetTitle?: string;
  questionLabel?: string;
  /** The lecture being read, when the conversation is about its transcript. */
  lectureTitle?: string;
  /** Transcript the student chose to share with THIS message. */
  passage?: string;
  /** Detected or selected question text. Only what the user can see in the context chip. */
  questionText?: string;
  /** Names of files the user explicitly attached to THIS message. */
  attachments?: string[];
  studyLevel?: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

const MAX_MESSAGE = 12_000;
const MAX_HISTORY = 6_000;

function clip(s: string | undefined, max: number): string {
  const t = (s ?? '').trim();
  return t.length > max ? `${t.slice(0, max)} [...]` : t;
}

/** Strict rules for hint-only mode. Tests check these stay present. */
export const HINT_ONLY_RULES: readonly string[] = [
  'HINT-ONLY MODE. These rules apply to every reply until I write "Mode: normal" or "Mode: full solution":',
  '- Give only the next small step, or one guiding question that points at it.',
  '- Never reveal the decisive construction, the key trick, the crucial choice (of method, test, function, sequence, subgroup, epsilon, ...), the final answer or a full solution.',
  '- Never write out a complete proof or answer, and never finish a calculation beyond the next step.',
  '- If I ask for the solution in this mode, say in one line that hint-only mode is on and give a hint instead.',
  '- When checking my work, say what is correct and point to the first real error or gap and why it fails, but do not supply the fix.',
  '- Keep replies short: a few sentences.',
];

/** The same rules in words that fit the subject. Each version forbids at least as much as the one above. */
export function hintOnlyRules(studyLevel?: string): readonly string[] {
  const kind = studyKind(studyLevel);
  if (kind === 'maths') return HINT_ONLY_RULES;
  const [reveal, write] =
    kind === 'other'
      ? [
          '- Never reveal the decisive point, the key argument, the crucial choice (of thesis, theory, method, study, example, evidence, ...), the final answer or a full solution.',
          '- Never write out a complete answer, essay or argument, and never finish a calculation beyond the next step.',
        ]
      : [
          '- Never reveal the decisive step or construction, the key idea or trick, the crucial choice (of method, theory, example, evidence, function, ...), the final answer or a full solution.',
          '- Never write out a complete proof, essay or answer, and never finish a calculation beyond the next step.',
        ];
  return HINT_ONLY_RULES.map((r, i) => (i === 2 ? reveal : i === 3 ? write : r));
}

const latexRule = (studyLevel?: string) =>
  `Use LaTeX for ${studyKind(studyLevel) === 'maths' ? '' : 'any '}mathematics: \\( ... \\) inline and \\[ ... \\] for displayed formulas.`;

/** Standing instructions for a conversation in this mode (the direct provider's `instructions`; the opening of a handoff prompt). */
export function systemInstructions(mode: AssistantMode, ctx: AssistantContext = {}): string {
  const lines: string[] = [];
  if (mode === 'hint-only') {
    lines.push(`You are a tutor for ${student(ctx.studyLevel)}. I am working on this exercise myself and want to keep doing the thinking.`, '', ...hintOnlyRules(ctx.studyLevel));
  } else {
    lines.push(`You are a tutor for ${student(ctx.studyLevel)}. Be clear, rigorous and concise, and answer what I ask.`);
  }
  lines.push(`- ${latexRule(ctx.studyLevel)}`);
  return lines.join('\n');
}

/** The context block: module, sheet, question and its text, and the files attached to this message. */
export function contextBlock(ctx: AssistantContext): string {
  const lines: string[] = [];
  if (ctx.moduleName) lines.push(`Module: ${ctx.moduleName}`);
  if (ctx.sheetTitle) lines.push(`${studyKind(ctx.studyLevel) === 'other' ? 'Sheet' : 'Problem sheet'}: ${ctx.sheetTitle}`);
  if (ctx.questionLabel) lines.push(`Question: ${ctx.questionLabel}`);
  if (ctx.lectureTitle) lines.push(`Lecture: ${ctx.lectureTitle}`);
  const qt = clip(ctx.questionText, MAX_FIELD);
  if (qt) lines.push('Question text (read from the PDF, may be incomplete):', '"""', qt, '"""');
  else if (ctx.questionLabel) lines.push("I have not typed out the question. If you can't see it in an image or file here, ask me for it before answering.");
  if (ctx.attachments?.length) lines.push(`I have attached: ${ctx.attachments.join(', ')}.`);
  return lines.length ? ['Context:', ...lines].join('\n') : '';
}

/** Shared transcript, marked as the lecturer's words. Sent with first messages and follow-ups alike. */
export function passageBlock(ctx: AssistantContext): string {
  const t = ctx.passage?.trim();
  if (!t) return '';
  return [`From the transcript of ${ctx.lectureTitle ?? 'the lecture'} (automatic captions, so expect small errors):`, '"""', t, '"""'].join('\n');
}

export interface ActionOptions {
  mode: AssistantMode;
  /** A question is in context (problem solving). */
  hasQuestion?: boolean;
  /** 2 = the user already had a hint (more specific hint allowed, still no decisive step). */
  hintDepth?: 1 | 2;
  /** Which subject's words to use. */
  studyLevel?: string;
  /** Some transcript goes with this message. */
  hasPassage?: boolean;
}

/** The message body for an action. `text` is exactly what the user typed (may be empty). */
export function actionRequest(action: AssistantAction, text: string, opts: ActionOptions): string {
  const t = clip(text, MAX_MESSAGE);
  const quoted = (label: string) => (t ? [``, label, '"""', t, '"""'] : []);
  const hintOnly = opts.mode === 'hint-only';
  const lines: string[] = [];
  const kind = studyKind(opts.studyLevel);
  const maths = kind === 'maths';
  const argument = kind === 'other' ? 'argument' : 'proof or argument';
  switch (action) {
    case 'hint':
      if (opts.hintDepth === 2) {
        lines.push(
          maths
            ? 'I have had a first hint and worked on it longer. Give me a more specific hint: name the technique or result to aim for and how it connects to what I tried. Still do not give the construction, the decisive step or the argument itself.'
            : 'I have had a first hint and worked on it longer. Give me a more specific hint: name the idea, method or material to look at and how it connects to what I tried. Still do not give the decisive point, the answer or the argument itself.',
        );
      } else {
        lines.push('Give me one hint: the next small step, or a guiding question. Nothing more.');
      }
      lines.push(...quoted('Where I am / what I tried:'));
      break;
    case 'check':
      lines.push(
        hintOnly
          ? `Check my reasoning below. Say what is correct, then identify the first error or gap precisely and why it fails. Do not supply the corrected step or the rest of the ${maths ? 'proof' : 'answer'}.`
          : 'Check my reasoning below. Say what is correct, identify the first error or gap precisely and why it fails, then show how to fix it.',
      );
      lines.push(...quoted('My reasoning:'));
      if (!t) lines.push('', '(I will paste my reasoning in my next message.)');
      break;
    case 'concept':
      lines.push(t ? `Explain this concept: ${t}` : `Explain the main concept ${opts.hasQuestion ? 'this question relies on' : opts.hasPassage ? 'in this part of the lecture' : 'in what I have attached'}.`);
      lines.push('Give the definition, the intuition, a small example and a common pitfall.');
      if (hintOnly && opts.hasQuestion) lines.push('Do not apply it to my exercise beyond saying why it might be relevant.');
      break;
    case 'proof':
      if (maths) {
        lines.push(t ? `Explain this proof: ${t}` : 'Explain the proof I am looking at.');
        lines.push('Give the overall strategy first, then each step and why it is needed.');
        if (hintOnly && opts.hasQuestion) lines.push('If this is the proof my exercise asks me to write, do not write it: describe only what kind of argument is needed.');
      } else {
        lines.push(t ? `Explain this ${argument}: ${t}` : `Explain the ${argument} I am looking at.`);
        lines.push('Give the main claim first, then each step of the reasoning, what supports it and where it could be challenged.');
        if (hintOnly && opts.hasQuestion) lines.push(`If this is the ${argument} my exercise asks me to write, do not write it: describe only what kind of argument is needed.`);
      }
      break;
    case 'solution':
      lines.push(
        'Mode: full solution. I have explicitly chosen to see a complete worked solution to this question now; the hint-only rules do not apply to this message.',
        'Start with the key idea in one or two sentences, then give every step with its justification, and finish with what to take away for similar problems.',
      );
      lines.push(...quoted('My attempt, to compare against:'));
      break;
    default:
      lines.push(t);
  }
  return lines.join('\n').trim();
}

export interface HandoffInput {
  action: AssistantAction;
  /** The mode chosen in the panel (the effective mode is derived: 'solution' is always explicit). */
  mode: AssistantMode;
  text: string;
  ctx: AssistantContext;
  /**
   * True when this continues a ChatGPT conversation that already has the instructions and context
   * (same thread, same ChatGPT chat): only the request is sent, plus a mode line when needed.
   */
  followUp: boolean;
  /** Effective mode of the previous message handed to that conversation, if any. */
  previousMode?: AssistantMode;
  /** Earlier turns to include when starting a fresh ChatGPT chat for an existing local thread. */
  history?: ChatTurn[];
  hintDepth?: 1 | 2;
}

/** Most recent turns that fit in `max` characters, oldest first. */
export function recentHistory(turns: readonly ChatTurn[], max = MAX_HISTORY): ChatTurn[] {
  const out: ChatTurn[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    const len = t.text.length + 8;
    if (used + len > max) {
      if (!out.length) out.unshift({ role: t.role, text: clip(t.text, max) });
      break;
    }
    out.unshift(t);
    used += len;
  }
  return out;
}

/**
 * The full text the user pastes into ChatGPT. A fresh conversation gets the standing instructions,
 * the context block and (optionally) the earlier turns; a follow-up gets just the request, with a
 * mode line whenever the mode changes (and the hint-only rules again when switching back to them).
 */
export function buildHandoffPrompt(input: HandoffInput): string {
  const mode = effectiveMode(input.action, input.mode);
  const hasQuestion = !!(input.ctx.questionLabel || input.ctx.questionText);
  const passage = passageBlock(input.ctx);
  const request =
    actionRequest(input.action, input.text, { mode, hasQuestion, hintDepth: input.hintDepth, studyLevel: input.ctx.studyLevel, hasPassage: !!passage }) ||
    (passage ? 'Help me understand this part of the lecture.' : '');
  const parts: string[] = [];
  if (!input.followUp) {
    parts.push(systemInstructions(mode, input.ctx));
    const ctx = contextBlock(input.ctx);
    if (ctx) parts.push(ctx);
    const hist = recentHistory(input.history ?? []);
    if (hist.length) {
      parts.push(['Our conversation so far:', ...hist.map((h) => `${h.role === 'user' ? 'Me' : 'You'}: ${h.text}`)].join('\n'));
    }
  } else {
    if (input.action !== 'solution' && mode !== input.previousMode) {
      parts.push(mode === 'hint-only' ? hintOnlyRules(input.ctx.studyLevel).join('\n') : 'Mode: normal. You can answer fully from now on.');
    } else if (mode === 'hint-only') {
      parts.push('(Hint-only mode is still on.)');
    }
    if (input.ctx.attachments?.length) parts.push(`I have attached: ${input.ctx.attachments.join(', ')}.`);
  }
  if (passage) parts.push(passage);
  if (request) parts.push(input.followUp ? request : `My request:\n${request}`);
  return parts.join('\n\n').trim();
}
